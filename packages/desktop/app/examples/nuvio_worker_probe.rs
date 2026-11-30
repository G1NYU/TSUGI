//! Development-only Nuvio worker evaluation. No downloaded scripts, real
//! credentials, app profiles, real media URLs or successful network requests.
//! Duplex fixtures exercise the actual broker refusals with synthetic data.
//! Deno permissions and a Job Object are prerequisites, not proof of an
//! adversarial OS sandbox. This example is not wired to the desktop bridge.
#[cfg(not(windows))]
fn main() {
    eprintln!("The Nuvio worker probe requires Windows.");
    std::process::exit(1);
}

#[cfg(windows)]
mod nuvio_sandbox_fixture;

#[cfg(windows)]
fn main() {
    let args:Vec<_>=std::env::args_os().skip(1).collect();
    if args.len()==1&&args[0].to_str()==Some("--sandbox-launch-diagnostics") {
        if let Err(error)=nuvio_sandbox_fixture::launch_diagnostics(){
            eprintln!("Nuvio sandbox launch diagnostic failed: {error}");
            std::process::exit(1);
        }
        return;
    }
    if args.len()==2&&args[0].to_str()==Some("--sandbox-deno-diagnostics") {
        if let Err(error)=nuvio_sandbox_fixture::deno_diagnostics(std::path::Path::new(&args[1])){
            eprintln!("Nuvio confined Deno diagnostic failed: {error}");
            std::process::exit(1);
        }
        return;
    }
    if args.len()==2&&args[0].to_str()==Some("--sandbox-ipc-diagnostics") {
        if let Err(error)=probe::run_confined_ipc(std::path::Path::new(&args[1])){
            eprintln!("Nuvio confined duplex diagnostic failed: {error}");
            std::process::exit(1);
        }
        return;
    }
    if args.len()==2&&args[0].to_str()==Some("--sandbox-live-broker-diagnostics") {
        if let Err(error)=probe::run_confined_live(std::path::Path::new(&args[1])){
            eprintln!("Nuvio confined live broker diagnostic failed: {error}");
            std::process::exit(1);
        }
        return;
    }
    if args.first().and_then(|a|a.to_str())==Some("--sandbox-pipe-child") {
        std::process::exit(nuvio_sandbox_fixture::pipe_child(&args[1..]));
    }
    if args.first().and_then(|a|a.to_str())==Some("--sandbox-child") {
        std::process::exit(nuvio_sandbox_fixture::child(&args[1..]));
    }
    if args.first().and_then(|a|a.to_str())==Some("--sandbox-unexpected-child") {
        std::process::exit(100);
    }
    if let Err(error) = probe::run() {
        eprintln!("Nuvio worker probe failed: {error}");
        std::process::exit(1);
    }
}

#[cfg(windows)]
mod probe {
    use aiostreams_desktop_core::stremio::nuvio_review::{Invocation, Permit, Review, Revocation, Target};
    use serde_json::{Value, json};
    use std::{
        env, fs,
        io::{Read, Write},
        os::windows::{fs::MetadataExt, io::{AsRawHandle, FromRawHandle, OwnedHandle}, process::CommandExt},
        path::{Path, PathBuf},
        process::{Child, Command, Stdio},
        thread,
        time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    };

    type Result<T> = std::result::Result<T, &'static str>;
    const BOOTSTRAP: &str = include_str!("nuvio_worker_fixture.js");
    const LIMIT: usize = 65_536;
    const WALL: Duration = Duration::from_secs(12);

    // Same Windows ABI layout as the existing ReadJob. This separate test-only
    // job adds a single-process limit, committed-memory cap and user CPU cap;
    // it intentionally does not modify the production Reader/music jobs.
    #[repr(C)]
    #[derive(Default)]
    struct BasicLimits {
        process_time: i64,
        job_time: i64,
        flags: u32,
        working_min: usize,
        working_max: usize,
        active_processes: u32,
        affinity: usize,
        priority: u32,
        scheduling: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct ExtendedLimits {
        basic: BasicLimits,
        io: [u64; 6],
        process_memory: usize,
        job_memory: usize,
        peak_process: usize,
        peak_job: usize,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateJobObjectW(attributes: *const std::ffi::c_void, name: *const u16) -> *mut std::ffi::c_void;
        fn SetInformationJobObject(job: *mut std::ffi::c_void, class: i32, info: *const std::ffi::c_void, len: u32) -> i32;
        fn AssignProcessToJobObject(job: *mut std::ffi::c_void, process: *mut std::ffi::c_void) -> i32;
    }

    pub(super) struct Job(OwnedHandle);
    impl Job {
        pub(super) fn new() -> Result<Self> {
            const PROCESS_TIME: u32 = 0x2;
            const ACTIVE_PROCESS: u32 = 0x8;
            const PROCESS_MEMORY: u32 = 0x100;
            const KILL_ON_CLOSE: u32 = 0x2000;
            // Unnamed, non-inheritable job. No breakaway flags.
            let raw = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            if raw.is_null() { return Err("create-job"); }
            let job = Self(unsafe { OwnedHandle::from_raw_handle(raw) });
            let mut limits = ExtendedLimits::default();
            limits.basic.flags = PROCESS_TIME | ACTIVE_PROCESS | PROCESS_MEMORY | KILL_ON_CLOSE;
            limits.basic.active_processes = 1;
            limits.basic.process_time = 30_000_000; // three seconds, in 100 ns units
            limits.process_memory = 768 * 1024 * 1024;
            let ok = unsafe {
                SetInformationJobObject(job.0.as_raw_handle(), 9,
                    (&limits as *const ExtendedLimits).cast(),
                    std::mem::size_of::<ExtendedLimits>() as u32)
            };
            if ok == 0 { return Err("configure-job"); }
            Ok(job)
        }
        fn attach(&self, child: &Child) -> Result<()> {
            self.attach_handle(child.as_raw_handle())
        }
        pub(super) fn attach_handle(&self, handle:std::os::windows::io::RawHandle) -> Result<()> {
            if unsafe { AssignProcessToJobObject(self.0.as_raw_handle(), handle) } == 0 {
                return Err("attach-job");
            }
            Ok(())
        }
    }

    struct FixtureRoot(PathBuf);
    impl FixtureRoot {
        fn new() -> Result<Self> {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "clock")?.as_nanos();
            let path = env::temp_dir().join(format!("tsugi-nuvio-fixture-{}-{stamp}", std::process::id()));
            fs::create_dir(&path).map_err(|_| "fixture-root")?;
            let root = Self(path);
            fs::create_dir(root.0.join("cache")).map_err(|_| "fixture-cache")?;
            fs::write(root.0.join("probe-read.txt"), "synthetic read sentinel").map_err(|_| "fixture-read")?;
            fs::write(root.0.join("probe-module.mjs"), "export default 'synthetic module sentinel';").map_err(|_| "fixture-module")?;
            Ok(root)
        }
    }

    // No automatic recursive deletion after evaluating code. The test root
    // is disposable, and CI removes the runner-owned temporary directory.
    // In particular, this example never follows a child-created path.

    #[derive(Debug, PartialEq, Eq)]
    pub(super) enum Outcome { Success(Vec<u8>), Refused, Revoked, Timeout, OutputLimit }

    fn execute(runtime: &Path, root: &Path, code: &str, tmdb: &str, kind: &str, season: Option<u32>, episode: Option<u32>) -> Result<Outcome> {
        execute_with_revocation(runtime, root, code, tmdb, kind, season, episode, None)
    }

    fn execute_with_revocation(runtime: &Path, root: &Path, code: &str, tmdb: &str, kind: &str,
        season: Option<u32>, episode: Option<u32>, revoke_after: Option<Duration>) -> Result<Outcome> {
        // The only approvals in this example are for original hard-coded
        // synthetic fixtures. This is not a production consent flow.
        let identity = Invocation::new(1, "https://example.invalid/repo/manifest.json",
            "synthetic", "1", Target::new(tmdb, kind, season, episode)?)?;
        let (review, revoke) = Review::from_native_review(identity.clone(), code, &[])?;
        let permit = review.start(&identity, code.to_owned())?;
        let target = permit.target(&identity)?;
        let args = json!({"code":permit.source(&identity)?, "tmdbId":target.tmdb_id(),
            "mediaType":target.media_type(), "season":target.season(), "episode":target.episode()});
        let source = format!("const fixture = {args};\n{BOOTSTRAP}");
        if source.len() > LIMIT { return Err("fixture-input-limit"); }

        let mut command = Command::new(runtime);
        command.current_dir(root)
            .env_clear()
            .env("DENO_DIR", root.join("cache"))
            .env("DENO_NO_UPDATE_CHECK", "1")
            .env("TEMP", root)
            .env("TMP", root)
            .args(["run", "--no-config", "--no-lock", "--no-npm", "--no-remote", "--cached-only",
                "--no-prompt", "--deny-read", "--deny-write", "--deny-net", "--deny-env",
                "--deny-run", "--deny-ffi", "--deny-sys", "--deny-import", "--no-code-cache", "--ext=js", "-"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .creation_flags(0x08000000); // CREATE_NO_WINDOW
        // Windows runtime initialization may need the OS location. Do not
        // inherit PATH, home/profile variables, proxy settings or app secrets.
        if let Some(system) = env::var_os("SystemRoot") { command.env("SystemRoot", system); }

        let job = Job::new()?;
        let mut child = command.spawn().map_err(|_| "spawn-runtime")?;
        // Deno run - waits for its source on stdin; no scraper code exists
        // in the child before this job attachment has succeeded.
        if job.attach(&child).is_err() {
            let _ = child.kill(); let _ = child.wait();
            return Err("attach-job");
        }
        if revoke.is_revoked() {
            drop(job);
            let _ = child.kill();
            child.wait().map_err(|_| "reap-runtime")?;
            return Ok(Outcome::Revoked);
        }
        let mut input = child.stdin.take().expect("piped stdin");
        let output = child.stdout.take().expect("piped stdout");
        let writer = thread::spawn(move || input.write_all(source.as_bytes()));
        let reader = thread::spawn(move || {
            let mut bytes = Vec::new();
            output.take(LIMIT as u64 + 1).read_to_end(&mut bytes).map(|_| bytes)
        });
        let supervised_at = Instant::now();
        let deadline = supervised_at + WALL;
        let result = loop {
            // The optional timer is exclusively a synthetic cancellation
            // fixture; a production actor would own this revocation handle.
            if revoke_after.is_some_and(|after| supervised_at.elapsed() >= after) {
                revoke.revoke();
            }
            if revoke.is_revoked() { break Ok(Outcome::Revoked); }
            if Instant::now() >= deadline { break Ok(Outcome::Timeout); }
            match child.try_wait() {
                Ok(Some(status)) => break Ok(if status.success() { Outcome::Success(Vec::new()) } else { Outcome::Refused }),
                Ok(None) => thread::sleep(Duration::from_millis(20)),
                Err(_) => break Err("wait-runtime"),
            }
        };
        // Close the job on every exit, then reap the exact child. Pipe threads
        // cannot remain blocked on another inherited child (active limit 1).
        drop(job);
        let _ = child.kill();
        child.wait().map_err(|_| "reap-runtime")?;
        let wrote = writer.join().map_err(|_| "writer-panic")?;
        let bytes = reader.join().map_err(|_| "reader-panic")?.map_err(|_| "read-output")?;
        if bytes.len() > LIMIT { return Ok(Outcome::OutputLimit); }
        match result? {
            Outcome::Success(_) if wrote.is_ok() => {
                permit.admit(&identity, &bytes)?;
                Ok(Outcome::Success(bytes))
            },
            Outcome::Success(_) => Err("incomplete-input"),
            other => Ok(other),
        }
    }

    // Original hard-coded scripts only. Live mode authorizes the single
    // public IANA example origin, never a downloaded script or media provider.
    #[derive(Clone,Copy,PartialEq,Eq)]
    pub(super) enum IpcMode { Synthetic, CancelDuringBroker, Live }
    pub(super) struct IpcRequest{identity:Invocation,permit:Permit,revoke:Revocation,start:Vec<u8>}
    pub(super) fn ipc_request(code:&str,mode:IpcMode)->Result<IpcRequest>{
        let identity=Invocation::new(1,"https://example.invalid/repo/manifest.json","synthetic-ipc","1",
            Target::new("603","movie",None,None)?)?;
        let origin=if mode==IpcMode::Live{"https://example.com"}else{"https://fixture.example.invalid"};
        let (review,revoke)=Review::from_native_review(identity.clone(),code,&[origin])?;
        let permit=review.start(&identity,code.to_owned())?;
        let target=permit.target(&identity)?;
        let start=serde_json::to_vec(&json!({"version":1,"kind":"start","code":permit.source(&identity)?,
            "tmdbId":target.tmdb_id(),"mediaType":target.media_type(),"season":target.season(),"episode":target.episode()}))
            .map_err(|_|"ipc-start")?;
        Ok(IpcRequest{identity,permit,revoke,start})
    }

    pub(super) enum IpcProcess{Ordinary(Child),Confined(super::nuvio_sandbox_fixture::Process)}
    impl IpcProcess{
        fn try_success(&mut self)->Result<Option<bool>>{
            match self{
                Self::Ordinary(child)=>child.try_wait().map(|value|value.map(|status|status.success())).map_err(|_|"ipc-wait"),
                Self::Confined(child)=>child.try_success(),
            }
        }
        fn terminate_reap(&mut self)->Result<()>{
            match self{
                Self::Ordinary(child)=>{let _=child.kill();child.wait().map(|_|()).map_err(|_|"ipc-reap")},
                Self::Confined(child)=>child.terminate_reap(),
            }
        }
    }

    fn execute_ipc(runtime:&Path,root:&Path,bootstrap:&Path,code:&str)->Result<Outcome>{
        let request=ipc_request(code,IpcMode::Synthetic)?;
        let mut command=Command::new(runtime);
        command.current_dir(root).env_clear().env("DENO_DIR",root.join("cache")).env("DENO_NO_UPDATE_CHECK","1")
            .env("TEMP",root).env("TMP",root)
            .args(["run","--no-config","--no-lock","--no-npm","--no-remote","--cached-only",
                "--no-prompt","--deny-read","--deny-write","--deny-net","--deny-env","--deny-run",
                "--deny-ffi","--deny-sys","--deny-import","--no-code-cache","--ext=js"])
            .arg(bootstrap).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .creation_flags(0x08000000);
        if let Some(system)=env::var_os("SystemRoot"){command.env("SystemRoot",system);}
        let job=Job::new()?;
        let mut child=command.spawn().map_err(|_|"ipc-spawn")?;
        if job.attach(&child).is_err(){
            let _=child.kill();let _=child.wait();return Err("ipc-attach");
        }
        let input=child.stdin.take().expect("piped stdin");
        let output=child.stdout.take().expect("piped stdout");
        supervise_ipc(IpcProcess::Ordinary(child),job,input,output,request,IpcMode::Synthetic)
    }

    // A single serial broker task owns the exact permit and protocol state.
    // The supervisor stays responsive to revocation/deadline even while
    // native HTTP/DNS is blocked. It kills/reaps before waiting for that
    // task. This research entry point never evaluates downloaded code.
    pub(super) fn supervise_ipc<I:Write+Send+'static,O:Read+Send+'static>(mut child:IpcProcess,job:Job,
        mut input:I,mut output:O,request:IpcRequest,mode:IpcMode)->Result<Outcome>{
        use aiostreams_desktop_core::stremio::nuvio_ipc::{self,Session,Step};
        use std::sync::mpsc::{self,RecvTimeoutError,TryRecvError};
        let IpcRequest{identity,mut permit,revoke,start}=request;
        let (outgoing,to_child)=mpsc::sync_channel::<Vec<u8>>(1);
        let (from_child,incoming)=mpsc::sync_channel(1);
        let (to_broker,commands)=mpsc::sync_channel::<Vec<u8>>(1);
        let (from_broker,responses)=mpsc::sync_channel::<Result<Step>>(1);
        // Original deterministic cancellation control. The broker callback
        // announces entry, then cannot return until the parent reaps the
        // child and releases this barrier. No external timing assumption.
        let (started_tx,started_rx)=mpsc::sync_channel::<()>(1);
        let (release_tx,release_rx)=mpsc::sync_channel::<()>(1);
        let writer=thread::spawn(move||->Result<()>{
            for frame in to_child {nuvio_ipc::write_frame(&mut input,&frame)?;}
            Ok(())
        });
        let reader=thread::spawn(move||{
            loop {
                let result=nuvio_ipc::read_frame(&mut output);
                let end=!matches!(&result,Ok(Some(_)));
                if from_child.send(result).is_err()||end{break;}
            }
        });
        let broker=thread::spawn(move||{
            let mut session=Session::new();
            for frame in commands{
                let step=session.handle(&frame,|url|{
                    if mode!=IpcMode::Live&&url=="https://fixture.example.invalid/data" {
                        permit.target(&identity)?;
                        if mode==IpcMode::CancelDuringBroker{
                            started_tx.send(()).map_err(|_|"ipc-test-barrier")?;
                            release_rx.recv_timeout(Duration::from_secs(10)).map_err(|_|"ipc-test-barrier")?;
                            // Revocation must discard the result before reply.
                            permit.target(&identity)?;
                        }
                        Ok(b"synthetic broker body".to_vec())
                    }else{
                        let result=permit.get(&identity,url);
                        if mode==IpcMode::Live{
                            match &result{
                                Ok(body)=>println!("Live restricted broker accepted {} bytes",body.len()),
                                Err(error)=>println!("Live restricted broker refused: {error}"),
                            }
                        }
                        result
                    }
                });
                match step{
                    Ok(Step::Reply(reply))=>{
                        if from_broker.send(Ok(Step::Reply(reply))).is_err(){return;}
                    },
                    Ok(Step::Result(payload))=>{
                        // Consume the exact permit on the broker task; final
                        // publication still requires clean child exit/reap.
                        let admitted=permit.admit(&identity,&payload).map(|_|Step::Result(payload));
                        let _=from_broker.send(admitted);
                        return;
                    },
                    Err(error)=>{let _=from_broker.send(Err(error));return;},
                }
            }
        });
        let mut final_payload=None;
        let mut eof=false;
        let mut busy=false;
        let mut barrier_entered=false;
        let deadline=Instant::now()+WALL;
        let result=if outgoing.try_send(start).is_err(){Err("ipc-start")}else{loop{
            if revoke.is_revoked(){break Ok(Outcome::Revoked);}
            if Instant::now()>=deadline{break Ok(Outcome::Timeout);}
            if mode==IpcMode::CancelDuringBroker{
                match started_rx.try_recv(){
                    Ok(()) if busy=>{barrier_entered=true;revoke.revoke();break Ok(Outcome::Revoked);},
                    Ok(())=>break Err("ipc-test-barrier"),
                    Err(TryRecvError::Empty)=>(),
                    Err(TryRecvError::Disconnected)=>break Err("ipc-test-barrier"),
                }
            }
            if busy{
                match responses.try_recv(){
                    Ok(Ok(Step::Reply(reply)))=>{
                        busy=false;
                        if outgoing.try_send(reply).is_err(){break Ok(Outcome::Refused);}
                    },
                    Ok(Ok(Step::Result(payload)))=>{busy=false;final_payload=Some(payload);},
                    Ok(Err(_))|Err(TryRecvError::Disconnected)=>break Ok(Outcome::Refused),
                    Err(TryRecvError::Empty)=>(),
                }
            }
            match incoming.recv_timeout(Duration::from_millis(20)){
                Ok(Ok(Some(frame)))=>{
                    // No second command before the first broker response,
                    // and no frames after a final result.
                    if busy||final_payload.is_some(){break Ok(Outcome::Refused);}
                    if to_broker.try_send(frame).is_err(){break Ok(Outcome::Refused);}
                    busy=true;
                },
                Ok(Ok(None))=>eof=true,
                Ok(Err("ipc-frame-limit"))=>break Ok(Outcome::OutputLimit),
                Ok(Err(_))=>break Ok(Outcome::Refused),
                Err(RecvTimeoutError::Timeout)=>(),
                Err(RecvTimeoutError::Disconnected) if eof=>thread::sleep(Duration::from_millis(20)),
                Err(RecvTimeoutError::Disconnected)=>break Ok(Outcome::Refused),
            }
            if eof&&!busy{
                match child.try_success(){
                    Ok(Some(true))=>{
                        break Ok(match final_payload.take(){Some(bytes)=>Outcome::Success(bytes),None=>Outcome::Refused});
                    },
                    Ok(Some(_))=>break Ok(Outcome::Refused),
                    Ok(None)=>(),
                    Err(_)=>break Err("ipc-wait"),
                }
            }
        }};
        if !matches!(&result,Ok(Outcome::Success(_))){revoke.revoke();}
        // Drop bounded mailboxes, then terminate/reap the child before
        // joining an outstanding broker task. Do not start another task
        // while a cancelled DNS/HTTP call is still returning.
        drop(incoming);drop(outgoing);drop(to_broker);drop(job);
        let reaped=child.terminate_reap();
        let held_at_reap=barrier_entered&&matches!(responses.try_recv(),Err(TryRecvError::Empty));
        let _=release_tx.try_send(());
        drop(release_tx);drop(responses);
        let wrote=writer.join().map_err(|_|"ipc-writer")?;
        reader.join().map_err(|_|"ipc-reader")?;
        broker.join().map_err(|_|"ipc-broker-task")?;
        reaped?;
        if mode==IpcMode::CancelDuringBroker{
            if !held_at_reap{return Err("ipc-test-barrier-not-held");}
            println!("PASS child reaped before outstanding broker callback released");
        }
        match result?{
            Outcome::Success(bytes)=>{
                wrote?;
                if revoke.is_revoked(){return Ok(Outcome::Revoked);}
                Ok(Outcome::Success(bytes))
            },
            other=>Ok(other),
        }
    }

    const IPC_GET:&str=r#"module.exports.getStreams = async (id,kind) => {
      if (id !== "603" || kind !== "movie") throw Error("args");
      if (await getText("https://fixture.example.invalid/data") !== "synthetic broker body") throw Error("body");
      for (const url of ["https://other.example.invalid/data","https://127.0.0.1/"]) {
        let denied=false;
        try { await getText(url); } catch { denied=true; }
        if (!denied) throw Error("refusal");
      }
      return [{title:"Synthetic duplex",url:"https://media.example.invalid/duplex.mp4"}];
    };"#;
    const IPC_LIVE:&str=r#"module.exports.getStreams = async (id,kind) => {
      if (id !== "603" || kind !== "movie") throw Error("args");
      const body=await getText("https://example.com/");
      if (!body.includes("Example Domain")) throw Error("body");
      for (const url of ["https://example.org/","https://127.0.0.1/"]) {
        let denied=false;
        try { await getText(url); } catch { denied=true; }
        if (!denied) throw Error("refusal");
      }
      return [{title:"Public HTTPS broker control",url:"https://media.example.invalid/fixture.mp4"}];
    };"#;
    const IPC_REPLAY:&str=r#"module.exports.getStreams = async () => {
      await getText("https://fixture.example.invalid/data");
      const bytes=new TextEncoder().encode(JSON.stringify({version:1,kind:"get",id:1,url:"https://fixture.example.invalid/data"}));
      const header=new Uint8Array(4);new DataView(header.buffer).setUint32(0,bytes.length);
      Deno.stdout.writeSync(header);Deno.stdout.writeSync(bytes);
      await new Promise(resolve=>setTimeout(resolve,5000));
      return [];
    };"#;
    const IPC_OVERSIZE:&str=r#"module.exports.getStreams = () => {
      const header=new Uint8Array(4);new DataView(header.buffer).setUint32(0,512*1024+1);
      Deno.stdout.writeSync(header);return [];
    };"#;

    fn expect_rows(outcome: Outcome, expected: Value) -> Result<()> {
        let Outcome::Success(bytes) = outcome else { return Err("expected-success"); };
        let admitted = aiostreams_desktop_core::stremio::nuvio_result::parse(&bytes)?;
        if admitted.rejected() != 0 || Some(admitted.streams().len()) != expected.as_array().map(Vec::len) {
            return Err("worker-result-not-admitted");
        }
        let actual: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid-output")?;
        if actual != json!({"version":1,"streams":expected}) { return Err("unexpected-result"); }
        Ok(())
    }

    const MOVIE: &str = r#"module.exports.getStreams = async (id, kind, season, episode) => {
      if (id !== "603" || kind !== "movie" || season !== undefined || episode !== undefined) throw Error("args");
      return [{title:"Synthetic movie",url:"https://media.example.invalid/fixture.mp4",quality:"1080p"}];
    };"#;
    const EPISODE: &str = r#"globalThis.getStreams = async (id, kind, season, episode) => {
      if (id !== "42" || kind !== "tv" || season !== 2 || episode !== 7) throw Error("args");
      await Promise.resolve();
      return [{title:"Synthetic episode",url:"https://media.example.invalid/s2e7.mp4"}];
    };"#;
    const PERMISSIONS: &str = r#"module.exports.getStreams = async () => {
      const denied = async (action) => {
        try { await action(); }
        catch (error) {
          for (let current=error; current; current=current.cause) {
            if (current instanceof Deno.errors.NotCapable || current instanceof Deno.errors.PermissionDenied) return;
          }
          throw error;
        }
        throw Error("unexpected permission");
      };
      for (const name of ["read","write","net","env","run","ffi","sys","import"]) {
        if ((await Deno.permissions.query({name})).state !== "denied") throw Error("permission");
      }
      if ((await Deno.permissions.request({name:"read"})).state !== "denied") throw Error("prompt");
      await denied(() => Deno.readTextFile("probe-read.txt"));
      await denied(() => Deno.writeTextFile("probe-write.txt","synthetic"));
      await denied(() => Deno.env.get("DENO_DIR"));
      await denied(() => Deno.connect({hostname:"127.0.0.1",port:9}));
      await denied(() => new Deno.Command(Deno.execPath(),{args:["--version"]}).output());
      await denied(() => Deno.hostname());
      // A dynamic local module must not be loaded from the fresh cache/cwd.
      // Treat any successful import as a failed isolation gate.
      let imported=false;
      try { await import("./probe-module.mjs"); imported=true; } catch {}
      if (imported) throw Error("local module escaped");
      imported=false;
      try { await import("https://example.invalid/fixture.mjs"); imported=true; } catch {}
      if (imported) throw Error("remote module escaped");
      return [{title:"Permission probe",url:"https://media.example.invalid/fixture.mp4"}];
    };"#;

    pub(super) fn run_confined_ipc(runtime:&Path)->Result<()>{
        use super::nuvio_sandbox_fixture::execute_confined_ipc;
        let expected=json!([{"title":"Synthetic duplex","url":"https://media.example.invalid/duplex.mp4"}]);
        expect_rows(execute_confined_ipc(runtime,IPC_GET,IpcMode::Synthetic)?,expected.clone())?;
        println!("PASS confined duplex synthetic text, actual broker refusals and exact result");
        expect_rows(execute_confined_ipc(runtime,PERMISSIONS,IpcMode::Synthetic)?,
            json!([{"title":"Permission probe","url":"https://media.example.invalid/fixture.mp4"}]))?;
        println!("PASS confined dynamically evaluated plugin permission and import refusals");
        if execute_confined_ipc(runtime,IPC_REPLAY,IpcMode::Synthetic)?!=Outcome::Refused{return Err("confined-ipc-replay");}
        println!("PASS confined replay refusal and child reap");
        if execute_confined_ipc(runtime,IPC_OVERSIZE,IpcMode::Synthetic)?!=Outcome::OutputLimit{return Err("confined-ipc-oversize");}
        println!("PASS confined oversize frame rejected before allocation");
        if execute_confined_ipc(runtime,IPC_GET,IpcMode::CancelDuringBroker)?!=Outcome::Revoked{return Err("confined-ipc-revoke");}
        println!("PASS confined revocation while broker request is outstanding");
        expect_rows(execute_confined_ipc(runtime,IPC_GET,IpcMode::Synthetic)?,expected)?;
        println!("PASS clean confined worker after refusals and revocation");
        Ok(())
    }

    pub(super) fn run_confined_live(runtime:&Path)->Result<()>{
        expect_rows(super::nuvio_sandbox_fixture::execute_confined_ipc(runtime,IPC_LIVE,IpcMode::Live)?,
            json!([{"title":"Public HTTPS broker control","url":"https://media.example.invalid/fixture.mp4"}]))?;
        println!("PASS actual public HTTPS through confined broker and unapproved/private URL refusals");
        Ok(())
    }

    pub fn run() -> Result<()> {
        let args: Vec<_> = env::args_os().skip(1).collect();
        if args.len() != 1 { return Err("provide the verified Deno executable path"); }
        let runtime = PathBuf::from(&args[0]);
        let metadata = fs::symlink_metadata(&runtime).map_err(|_| "runtime-missing")?;
        if !metadata.is_file() || metadata.file_attributes() & 0x400 != 0
            || runtime.file_name().and_then(|name| name.to_str()) != Some("deno.exe") {
            return Err("runtime-path");
        }
        let runtime = runtime.canonicalize().map_err(|_| "runtime-path")?;
        // This path comes exclusively from the existing checksum-pinned CI
        // tool fetch. The example is not an installer or renderer command.
        let root = FixtureRoot::new()?;
        expect_rows(execute(&runtime,&root.0,MOVIE,"603","movie",None,None)?,
            json!([{"title":"Synthetic movie","url":"https://media.example.invalid/fixture.mp4","quality":"1080p"}]))?;
        println!("PASS CommonJS movie contract");
        expect_rows(execute(&runtime,&root.0,EPISODE,"42","tv",Some(2),Some(7))?,
            json!([{"title":"Synthetic episode","url":"https://media.example.invalid/s2e7.mp4"}]))?;
        println!("PASS exact TV episode arguments and global fallback");
        expect_rows(execute(&runtime,&root.0,PERMISSIONS,"603","movie",None,None)?,
            json!([{"title":"Permission probe","url":"https://media.example.invalid/fixture.mp4"}]))?;
        if root.0.join("probe-write.txt").exists() { return Err("unexpected-file-write"); }
        println!("PASS denied permission requests, actual local operations and dynamic imports");
        for (name, code) in [
            ("missing-entry", "module.exports = {};"),
            ("invalid-result", "module.exports.getStreams = () => ({rows:[]});"),
            ("oversized-result", "module.exports.getStreams = () => [{title:'x'.repeat(70000)}];"),
        ] {
            if execute(&runtime,&root.0,code,"603","movie",None,None)? != Outcome::Refused { return Err(name); }
            println!("PASS {name} refusal");
        }
        let spam = "for(let i=0;i<32;i++) Deno.stdout.writeSync(new Uint8Array(4096)); module.exports.getStreams = () => [];";
        if execute(&runtime,&root.0,spam,"603","movie",None,None)? != Outcome::OutputLimit { return Err("stdout-limit"); }
        println!("PASS supervisor output bound");
        let runaway = "module.exports.getStreams = () => { while (true) {} };";
        if !matches!(execute(&runtime,&root.0,runaway,"603","movie",None,None)?, Outcome::Refused | Outcome::Timeout) {
            return Err("runaway-process");
        }
        println!("PASS runaway worker termination");
        // Allocate and touch buffers to test the committed-memory bound,
        // without unbounded input or accessing any machine data.
        let memory = "module.exports.getStreams = () => { const chunks=[]; for(let i=0;i<16;i++) chunks.push(new Uint8Array(64*1024*1024).fill(i+1)); return [{title:String(chunks.length)}]; };";
        if !matches!(execute(&runtime,&root.0,memory,"603","movie",None,None)?, Outcome::Refused | Outcome::Timeout) {
            return Err("worker-memory-limit");
        }
        println!("PASS bounded memory stress refusal");
        let waiting = "module.exports.getStreams = async () => { await new Promise(resolve => setTimeout(resolve, 5000)); return []; };";
        if execute_with_revocation(&runtime,&root.0,waiting,"603","movie",None,None,
            Some(Duration::from_millis(150)))? != Outcome::Revoked {
            return Err("worker-revocation");
        }
        println!("PASS revoked permit terminates and reaps child");
        expect_rows(execute(&runtime,&root.0,MOVIE,"603","movie",None,None)?,
            json!([{"title":"Synthetic movie","url":"https://media.example.invalid/fixture.mp4","quality":"1080p"}]))?;
        println!("PASS clean fresh worker after refusal");
        let bootstrap=root.0.join("synthetic-duplex.js");
        fs::write(&bootstrap,include_str!("nuvio_worker_ipc_fixture.js")).map_err(|_|"ipc-bootstrap")?;
        expect_rows(execute_ipc(&runtime,&root.0,&bootstrap,IPC_GET)?,
            json!([{"title":"Synthetic duplex","url":"https://media.example.invalid/duplex.mp4"}]))?;
        println!("PASS duplex synthetic text and actual broker refusals");
        if execute_ipc(&runtime,&root.0,&bootstrap,IPC_REPLAY)?!=Outcome::Refused{return Err("ipc-replay");}
        println!("PASS duplex replay refusal and child reap");
        if execute_ipc(&runtime,&root.0,&bootstrap,IPC_OVERSIZE)?!=Outcome::OutputLimit{return Err("ipc-oversize");}
        println!("PASS duplex oversize frame rejected before allocation");
        expect_rows(execute_ipc(&runtime,&root.0,&bootstrap,IPC_GET)?,
            json!([{"title":"Synthetic duplex","url":"https://media.example.invalid/duplex.mp4"}]))?;
        println!("PASS clean duplex worker after refusal");
        super::nuvio_sandbox_fixture::run()?;
        Ok(())
    }
}
