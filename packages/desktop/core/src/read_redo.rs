//! Windows-native, on-demand Redo inventory transport.
//! The caller owns and verifies the packaged JVM assets and the app-data
//! parent. This module never accepts a renderer path, URL, command or class.
//! Job containment is lifetime protection, not an OS security sandbox.
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::os::windows::{fs::MetadataExt, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{atomic::{AtomicBool, Ordering}, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;
use crate::read_engines::project_redo_inventory;
use crate::read_runtime::{ReadJob, private_storage::CurrentUser};

const NO_WINDOW: u32 = 0x08000000;
const REPARSE_POINT: u32 = 0x400;
const OUTPUT_LIMIT: usize = 8 * 1024 * 1024 + 1;
const JAR_LIMIT: usize = 128;
const CANCELLED: &str = "Redo inventory was cancelled.";
const TIMEOUT: &str = "Redo inventory timed out.";
const FAILED: &str = "Could not read the Redo JVM inventory.";
const INVALID_RUNTIME: &str = "The packaged Redo JVM runtime is incomplete or invalid.";
const OVERSIZE: &str = "Redo inventory exceeds the response limit.";

fn plain(path: &Path, directory: bool) -> Result<(), &'static str> {
    let metadata = fs::symlink_metadata(path).map_err(|_| INVALID_RUNTIME)?;
    if metadata.file_attributes() & REPARSE_POINT != 0
        || if directory { !metadata.is_dir() } else { !metadata.is_file() } {
        return Err(INVALID_RUNTIME);
    }
    Ok(())
}

fn inventory_classpath(runtime: &Path) -> Result<std::ffi::OsString, &'static str> {
    plain(runtime, true)?;
    let gate = runtime.join("tsugi-redo-gate.jar");
    plain(&gate, false)?;
    let jars = runtime.join("jars");
    plain(&jars, true)?;
    let mut dependencies = Vec::new();
    for entry in fs::read_dir(&jars).map_err(|_| INVALID_RUNTIME)? {
        let path = entry.map_err(|_| INVALID_RUNTIME)?.path();
        if path.extension().and_then(|s| s.to_str()) != Some("jar")
            || dependencies.len() >= JAR_LIMIT {
            return Err(INVALID_RUNTIME);
        }
        plain(&path, false)?;
        dependencies.push(path);
    }
    let probe = jars.join("tsugi-redo-inventory.jar");
    if !dependencies.contains(&probe) { return Err(INVALID_RUNTIME); }
    dependencies.sort();
    // The gate is always first. Avoid wildcard classpaths and shell parsing.
    std::env::join_paths(std::iter::once(gate).chain(dependencies))
        .map_err(|_| INVALID_RUNTIME)
}

struct Storage {
    temp: PathBuf,
    _lock: fs::File,
}

impl Storage {
    fn open(data: &Path) -> Result<Self, &'static str> {
        let user = CurrentUser::get()?;
        user.create_root(data)?;
        user.verify(data, true)?;
        let lock_path = data.join(".tsugi-redo.lock");
        let lock = match fs::OpenOptions::new().read(true).write(true).create_new(true).open(&lock_path) {
            Ok(lock) => lock,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                user.verify(&lock_path, false)?;
                fs::OpenOptions::new().read(true).write(true).open(&lock_path)
                    .map_err(|_| "Could not open Redo storage lock.")?
            }
            Err(_) => return Err("Could not create Redo storage lock."),
        };
        user.verify(&lock_path, false)?;
        lock.try_lock().map_err(|_| "Redo storage is already in use.")?;
        let temp = data.join("runtime-temp");
        user.create_root(&temp)?;
        user.verify(&temp, true)?;
        Ok(Self { temp, _lock: lock })
    }
}

fn inventory_command(java: &Path, runtime: &Path, data: &Path, temp: &Path) -> Result<Command, &'static str> {
    plain(java, false)?;
    let classpath = inventory_classpath(runtime)?;
    let mut command = Command::new(java);
    command
        .args(["-Xmx512m", "-Djava.awt.headless=true"])
        .arg(format!("-Djava.io.tmpdir={}", temp.display()))
        .arg(format!("-Duser.home={}", data.display()))
        .arg("-cp").arg(classpath)
        .arg("org.tsugi.reader.redo.InventoryGate")
        .current_dir(data)
        .env_remove("JAVA_TOOL_OPTIONS")
        .env_remove("JDK_JAVA_OPTIONS")
        .env_remove("_JAVA_OPTIONS")
        .env_remove("CLASSPATH")
        .creation_flags(NO_WINDOW);
    Ok(command)
}

fn bounded_output(reader: impl Read) -> Result<Vec<u8>, &'static str> {
    let mut bytes = Vec::with_capacity(64 * 1024);
    reader.take((OUTPUT_LIMIT + 1) as u64).read_to_end(&mut bytes).map_err(|_| FAILED)?;
    if bytes.len() > OUTPUT_LIMIT { return Err(OVERSIZE); }
    Ok(bytes)
}

fn run_gated(command: &mut Command, stopped: &AtomicBool, timeout: Duration) -> Result<Vec<u8>, &'static str> {
    if stopped.load(Ordering::Acquire) { return Err(CANCELLED); }
    let deadline = Instant::now() + timeout;
    let job = ReadJob::new()?;
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| "Could not start Redo JVM inventory.")?;
    let mut output_thread = None;
    let result = (|| {
        // Java may load the Tsugi-owned bootstrap but cannot reach upstream
        // code until we attach the Job Object and release the one-byte gate.
        job.attach(&child)?;
        let stdout = child.stdout.take().ok_or(FAILED)?;
        let (tx, rx) = mpsc::sync_channel(1);
        output_thread = Some(thread::Builder::new().name("redo-inventory-output".into()).spawn(move || {
            let _ = tx.send(bounded_output(stdout));
        }).map_err(|_| FAILED)?);
        if stopped.load(Ordering::Acquire) { return Err(CANCELLED); }
        let mut stdin = child.stdin.take().ok_or(FAILED)?;
        stdin.write_all(&[1]).map_err(|_| FAILED)?;
        drop(stdin); // EOF is part of the one-shot gate protocol.
        let mut output = None;
        let mut exited = false;
        loop {
            if stopped.load(Ordering::Acquire) { return Err(CANCELLED); }
            if Instant::now() >= deadline { return Err(TIMEOUT); }
            if output.is_none() {
                match rx.try_recv() {
                    Ok(bytes) => output = Some(bytes?),
                    Err(mpsc::TryRecvError::Empty) => (),
                    Err(mpsc::TryRecvError::Disconnected) => return Err(FAILED),
                }
            }
            if !exited {
                match child.try_wait().map_err(|_| FAILED)? {
                    Some(status) if status.success() => exited = true,
                    Some(_) => return Err(FAILED),
                    None => (),
                }
            }
            if exited {
                if let Some(bytes) = output.take() { return Ok(bytes); }
            }
            thread::sleep(Duration::from_millis(20));
        }
    })();
    // All paths, including failed job attachment, thread creation, invalid
    // output, timeout and cancellation, reap the child. Close the job before
    // joining stdout so a descendant cannot keep the pipe open.
    drop(child.stdin.take());
    drop(job);
    let _ = child.kill();
    child.wait().map_err(|_| FAILED)?;
    if let Some(reader) = output_thread {
        reader.join().map_err(|_| FAILED)?;
    }
    result
}

fn inventory_at(java: &Path, runtime: &Path, data: &Path, stopped: &AtomicBool, timeout: Duration) -> Result<Value, &'static str> {
    if stopped.load(Ordering::Acquire) { return Err(CANCELLED); }
    let java = std::path::absolute(java).map_err(|_| INVALID_RUNTIME)?;
    let runtime = std::path::absolute(runtime).map_err(|_| INVALID_RUNTIME)?;
    let data = std::path::absolute(data).map_err(|_| "Could not locate Redo storage.")?;
    // Check the trusted staged assets before creating any data directory.
    plain(&java, false)?;
    inventory_classpath(&runtime)?;
    let storage = Storage::open(&data)?;
    let mut command = inventory_command(&java, &runtime, &data, &storage.temp)?;
    let bytes = run_gated(&mut command, stopped, timeout)?;
    project_redo_inventory(&bytes)
}

/// A fixed read-only command, invoked only when requested. The caller must
/// supply native-owned trusted assets and a dedicated Redo app-data root,
/// never the Suwayomi data directory. No renderer route is enabled yet.
pub fn inventory(java: &Path, runtime: &Path, data: &Path, stopped: &AtomicBool) -> Result<Value, &'static str> {
    inventory_at(java, runtime, data, stopped, Duration::from_secs(60))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    struct TestData(PathBuf);
    impl TestData {
        fn new() -> Self {
            let mut entropy = [0u8; 16];
            getrandom::fill(&mut entropy).unwrap();
            let id = entropy.iter().map(|b| format!("{b:02x}")).collect::<String>();
            let path = std::env::temp_dir().join(format!("tsugi-redo-test-{id}"));
            let user = CurrentUser::get().unwrap();
            assert!(user.create_root(&path).unwrap());
            Self(path)
        }
    }
    impl Drop for TestData {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    fn asset(name: &str) -> PathBuf {
        PathBuf::from(std::env::var_os(name).expect("staged Redo QA assets"))
    }

    #[test]
    fn bounded_output_and_pre_cancel() {
        let full = vec![b'x'; OUTPUT_LIMIT];
        assert_eq!(bounded_output(Cursor::new(&full)).unwrap().len(), OUTPUT_LIMIT);
        assert_eq!(bounded_output(Cursor::new(vec![b'x'; OUTPUT_LIMIT + 1])).unwrap_err(), OVERSIZE);
        let stopped = AtomicBool::new(true);
        assert_eq!(inventory(Path::new("not-java"), Path::new("not-runtime"), Path::new("not-data"), &stopped).unwrap_err(), CANCELLED);
    }

    #[test]
    #[ignore = "requires staged original Java transport fixture"]
    fn java_gate_and_transport_failure_recovery() {
        let java = asset("TSUGI_REDO_TEST_JAVA");
        let runtime = asset("TSUGI_REDO_FIXTURE_RUNTIME");
        let data = TestData::new();
        let mode = data.0.join("fixture-mode");
        let stopped = AtomicBool::new(false);
        let invoke = || inventory(&java, &runtime, &data.0, &stopped);
        fs::write(&mode, "ok").unwrap();
        {
            let storage = Storage::open(&data.0).unwrap();
            let denied = inventory_command(&java, &runtime, &data.0, &storage.temp).unwrap()
                .stdin(Stdio::null()).output().unwrap();
            assert_eq!(denied.status.code(), Some(2));
            assert!(denied.stdout.is_empty());
            assert!(Storage::open(&data.0).is_err(), "storage lock must be exclusive");
        }
        let value = invoke().unwrap();
        assert_eq!(value["nodes"][0]["lang"], "pt-BR");
        assert!(value["nodes"][0]["supportsLatest"].is_null());
        for (case, expected) in [
            ("malformed", "Invalid Reader engine source inventory."),
            ("exit", FAILED),
            ("oversize", OVERSIZE),
        ] {
            fs::write(&mode, case).unwrap();
            assert_eq!(invoke().unwrap_err(), expected, "fixture case {case}");
        }

        fs::write(&mode, "sleep").unwrap();
        assert_eq!(inventory_at(&java, &runtime, &data.0, &stopped, Duration::from_secs(3)).unwrap_err(), TIMEOUT);
        let started = data.0.join("fixture-started");
        if started.exists() { fs::remove_file(&started).unwrap(); }
        thread::scope(|scope| {
            scope.spawn(|| {
                let deadline = Instant::now() + Duration::from_secs(15);
                while !started.is_file() && Instant::now() < deadline {
                    thread::sleep(Duration::from_millis(20));
                }
                stopped.store(true, Ordering::Release);
            });
            assert_eq!(invoke().unwrap_err(), CANCELLED);
        });
        assert!(started.is_file(), "fixture must have entered its JVM before cancellation");
        assert!(!data.0.join("fixture-orphaned").exists());
        stopped.store(false, Ordering::Release);
        fs::write(&mode, "ok").unwrap();
        assert_eq!(invoke().unwrap(), value, "relaunch after failure/cancellation");
    }

    #[test]
    #[ignore = "requires the pinned, staged Redo JVM runtime"]
    fn packaged_redo_inventory_uses_native_transport() {
        let java = asset("TSUGI_REDO_TEST_JAVA");
        let runtime = asset("TSUGI_REDO_NATIVE_RUNTIME");
        let data = TestData::new();
        let stopped = AtomicBool::new(false);
        let value = inventory(&java, &runtime, &data.0, &stopped).unwrap();
        assert_eq!(value["engine"], "kotatsu-redo");
        assert_eq!(value["complete"], true);
        let rows = value["nodes"].as_array().unwrap();
        assert!(rows.len() > 1000);
        assert_eq!(value["totalCount"].as_u64().unwrap() as usize, rows.len());
        let languages = rows.iter().filter_map(|row| row["lang"].as_str()).collect::<std::collections::BTreeSet<_>>();
        assert!(languages.len() > 1);
        assert_eq!(inventory(&java, &runtime, &data.0, &stopped).unwrap(), value);
        println!("Native transport verified {} Redo identities across {} declared language codes.", rows.len(), languages.len());
    }
}
