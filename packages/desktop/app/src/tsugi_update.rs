//! Windows setup handoff, available only to the exact bundled TSUGI origin.
use aiostreams_desktop_core::{bridge::Outbound, release_check, release_download::{self, VerifiedInstaller}};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::{ffi::OsStringExt, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}};
use std::time::{Duration, Instant};
use tao::event_loop::EventLoopProxy;
use crate::{UserEvent, receive_script};

const RELEASE_RECHECK_AFTER: Duration = Duration::from_secs(60);

pub fn valid_request(request: &str) -> bool {
    !request.is_empty() && request.len() <= 128
        && request.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub fn result(request: String, data: Result<Value, &'static str>) -> Outbound {
    let (data, error) = match data {
        Ok(value) => (Some(value), None),
        Err(error) => (None, Some(error.into())),
    };
    Outbound::TsugiUpdateResult { request, data, error }
}

#[derive(Clone)]
pub struct State {
    stage: Arc<Mutex<Option<Arc<Ready>>>>,
    busy: Arc<AtomicBool>,
    install_root: PathBuf,
    cache: PathBuf,
}

#[derive(Debug)]
struct Ready {
    file: Option<VerifiedInstaller>,
    tag: String,
    sha256: String,
    commit: String,
    checked_at: Instant,
    machine: bool,
    helper: Mutex<Option<Child>>,
}

impl Ready {
    fn matches(&self,release:&Value)->bool{
        let sha=if self.file.is_some(){&release["sha256"]}else{&release["portablePackage"]["sha256"]};
        release["canDownload"]==true&&release["latestTag"]==self.tag&&release["latestCommit"]==self.commit&&*sha==self.sha256
    }
    fn cancel(&self)->Result<(),&'static str>{
        let helper=self.helper.lock().map_err(|_|"update-setup-unavailable")?.take();
        helper.map(cancel_child).unwrap_or(Ok(()))
    }
}

fn cancel_child(mut child:Child)->Result<(),&'static str>{
    // Close only our exact owned controller's permit. Its cleanup may need
    // a moment to release the journal; no unrelated process is terminated.
    drop(child.stdin.take());
    let deadline=Instant::now()+Duration::from_secs(15);
    loop{
        if child.try_wait().map_err(|_|"update-setup-unavailable")?.is_some(){return Ok(())}
        if Instant::now()>=deadline{return Err("update-busy")}
        std::thread::sleep(Duration::from_millis(50));
    }
}

struct DownloadLease(Arc<AtomicBool>);
impl Drop for DownloadLease {
    fn drop(&mut self) { self.0.store(false, Ordering::Release); }
}

impl State {
    pub fn new(install_root: PathBuf, data_root: &Path) -> Self {
        Self {
            stage: Default::default(), busy: Default::default(), install_root,
            cache: data_root.to_path_buf(),
        }
    }

    pub fn project_install_offer(&self, release:&mut Value) {
        let (mode,reason,setup)=crate::versioned_update::install_offer(&self.install_root,release["portablePackage"].is_object());
        release["installMode"]=json!(mode);
        release["installReason"]=json!(reason);
        release["setupAvailable"]=json!(setup);
    }

    pub fn download(&self, request: String, mode: String, proxy: EventLoopProxy<UserEvent>) {
        if mode!="fast"&&mode!="setup" {
            let _=proxy.send_event(UserEvent::Emit(receive_script(&result(request,Err("update-not-ready")))));
            return;
        }
        if self.busy.swap(true, Ordering::AcqRel) {
            let _ = proxy.send_event(UserEvent::Emit(receive_script(&result(request, Err("update-busy")))));
            return;
        }
        let lease = DownloadLease(self.busy.clone());
        let this = self.clone();
        let reply = proxy.clone();
        let job = request.clone();
        if std::thread::Builder::new().name("tsugi-update-download".into()).spawn(move || {
            let data = (|| {
                let mut stage = this.stage.lock().map_err(|_| "update-setup-unavailable")?;
                let prior=stage.take();
                drop(stage);
                if let Some(prior)=prior{prior.cancel()?;}
                let release = release_check::check(&this.install_root).inspect_err(|error| {
                    log::warn!("TSUGI updater: release recheck failed ({error})");
                })?;
                let checked_at = Instant::now();
                let (offered,reason,setup)=crate::versioned_update::install_offer(&this.install_root,release["portablePackage"].is_object());
                if release["canDownload"]!=true{return Err("update-release-changed")}
                if mode=="fast"&&offered!="fast"{return Err(if setup{"update-fast-unavailable"}else{"update-manual-setup-required"})}
                if mode=="setup"&&!setup{return Err("update-manual-setup-required")}
                let tag = release["latestTag"].as_str().ok_or("update-not-ready")?.to_owned();
                let sha256 = release["sha256"].as_str().ok_or("update-integrity")?.to_owned();
                let commit = release["latestCommit"].as_str().ok_or("update-integrity")?.to_owned();
                if mode=="fast" {
                    let machine=reason=="machine-eligible";
                    let launcher=if machine{crate::versioned_update::machine_launcher_for(&this.install_root)}
                        else{crate::versioned_update::launcher_for(&this.install_root)}.ok_or("update-fast-unavailable")?;
                    match download_versioned(&launcher,&release,machine,|bytes_downloaded,total_bytes,speed,phase|{
                        let _=reply.send_event(UserEvent::Emit(receive_script(&Outbound::TsugiUpdateProgress{
                            request:job.clone(),bytes_downloaded,total_bytes,speed,phase,
                        })));
                    }){
                        Ok((helper,portable_sha,checked_at))=>{
                            let data=json!({"stage":"ready-to-restart","mode":"fast","tag":tag,"sha256":portable_sha});
                            *this.stage.lock().map_err(|_|"update-setup-unavailable")?=Some(Arc::new(Ready{
                                file:None,tag,sha256:portable_sha,commit,checked_at,machine,helper:Mutex::new(Some(helper))
                            }));
                            return Ok(data);
                        },
                        Err(error @ ("update-setup-unavailable"|"update-network"|"update-not-ready"|"update-manual-setup-required"))=>{
                            log::warn!("Versioned preparation unavailable ({error}); waiting for explicit installer choice.");
                            return Err(if setup{"update-fast-unavailable"}else{"update-manual-setup-required"})
                        },
                        Err(error)=>return Err(error),
                    }
                }
                // Warm the trusted helper while the package is on the wire. It has
                // no installer path or permission to act yet.
                let helper = Handoff::warm().ok();
                let installer = release_download::download(&release, &this.cache, |event| {
                    let phase = if event.phase == "downloading" { "downloading" } else { "verifying-hash" };
                    let _ = reply.send_event(UserEvent::Emit(receive_script(&Outbound::TsugiUpdateProgress {
                        request: job.clone(), bytes_downloaded: event.bytes_downloaded,
                        total_bytes: event.total_bytes, speed: event.speed, phase,
                    })));
                }).inspect_err(|error| log::warn!("TSUGI updater: download failed ({error})"))?;
                let data = json!({"stage":"ready-to-restart","mode":"setup","tag":tag,"sha256":sha256});
                *this.stage.lock().map_err(|_| "update-setup-unavailable")? =
                    Some(Arc::new(Ready { file: Some(installer), tag, sha256, commit, checked_at, machine:false,helper: Mutex::new(helper) }));
                Ok(data)
            })();
            drop(lease);
            let _ = reply.send_event(UserEvent::Emit(receive_script(&result(job, data))));
        }).is_err() {
            let _ = proxy.send_event(UserEvent::Emit(receive_script(&result(request, Err("update-setup-unavailable")))));
        }
    }

    /// A trusted native release refresh invalidates any stale ready offer
    /// and releases its owned controller lock before the next download.
    pub fn reconcile_release(&self,release:&Value){
        if self.busy.load(Ordering::Acquire){return;}
        let stale=if let Ok(mut stage)=self.stage.lock(){
            if stage.as_ref().is_some_and(|ready|!ready.matches(release)||
                (ready.file.is_some()&&release["setupAvailable"]!=true)||
                (ready.file.is_none()&&release["installMode"]!="fast")){stage.take()}else{None}
        }else{None};
        if let Some(stale)=stale{let _=stale.cancel();}
    }

    pub fn can_install(&self) -> Result<(), &'static str> {
        if self.busy.load(Ordering::Acquire) { return Err("update-busy"); }
        if self.stage.lock().map_err(|_| "update-setup-unavailable")?.is_none() {
            return Err("update-not-ready");
        }
        Ok(())
    }

    pub fn prepare(&self) -> Result<Handoff, &'static str> {
        self.can_install()?;
        let ready = self.stage.lock().map_err(|_| "update-setup-unavailable")?
            .as_ref().cloned().ok_or("update-not-ready")?;
        // A delayed retry or slow download must revalidate the offer; the normal
        // immediate handoff uses the release already checked for this download.
        if ready.checked_at.elapsed() >= RELEASE_RECHECK_AFTER {
            let release = release_check::check(&self.install_root)?;
            if !ready.matches(&release) {
                if let Ok(mut stage) = self.stage.lock() { *stage = None; }
                let _=ready.cancel();
                return Err("update-release-changed");
            }
        } else {
            log::info!("TSUGI updater: handing off with a fresh release check");
        }
        // Reconfirm the exact local scope before issuing either handoff permit.
        let (mode,_,setup)=crate::versioned_update::install_offer(&self.install_root,ready.file.is_none());
        if ready.file.is_some()&&!setup{return Err("update-manual-setup-required")}
        if ready.file.is_none()&&mode!="fast"{return Err("update-fast-unavailable")}
        let handoff = if ready.file.is_some(){Handoff::start(&self.install_root,&ready)}else{Handoff::versioned(&ready)};
        if matches!(handoff, Err("update-integrity")) {
            if let Ok(mut stage) = self.stage.lock() { *stage = None; }
        }
        handoff
    }
}

/// A canceled handoff closes stdin without the permit byte. The helper exits
/// without starting the installer; the running app and its profile stay open.
#[derive(Debug)]
pub struct Handoff {
    kind: HandoffKind,
}
#[derive(Debug)]
enum HandoffKind {
    Installer(ChildStdin),
    Versioned(Arc<Ready>),
}

impl Handoff {
    fn warm() -> Result<Child, &'static str> {
        let encoded = STANDARD.encode(include_str!("tsugi_update_bootstrap.ps1")
            .encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>());
        // The small bootstrap is the only script on the Windows command line.
        let script = STANDARD.encode(include_bytes!("tsugi_update_handoff.ps1"));
        Command::new(powershell().ok_or("update-setup-unavailable")?)
            .env("TSUGI_HANDOFF_SCRIPT", script)
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", &encoded])
            .current_dir(std::env::temp_dir()).creation_flags(0x0800_0000)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|_| "update-setup-unavailable")
    }

    fn start(root: &Path, ready: &Ready) -> Result<Self, &'static str> {
        let started = Instant::now();
        let file=ready.file.as_ref().ok_or("update-integrity")?;
        let installer = file.path().to_str().ok_or("update-setup-unavailable")?;
        let install_root = root.to_str().ok_or("update-setup-unavailable")?;
        // The native download holds the exact hashed file open. The helper must
        // acquire its own read-only pin to that Windows file identity before READY.
        let identity = file.file_identity().map_err(|_| "update-integrity")?;
        let payload = json!({"parent":std::process::id(),"installer":installer,
            "root":install_root,"fileIdentity":identity,"commit":ready.commit,"tag":ready.tag});
        let payload = STANDARD.encode(payload.to_string());
        let warm = ready.helper.lock().map_err(|_| "update-setup-unavailable")?.take();
        let (mut child, prewarmed) = match warm {
            Some(mut child) => match child.try_wait() {
                Ok(None) => (child, true),
                _ => (Self::warm()?, false),
            },
            None => (Self::warm()?, false),
        };
        let mut permit = child.stdin.take().ok_or("update-setup-unavailable")?;
        writeln!(permit, "{payload}").map_err(|_| "update-setup-unavailable")?;
        // READY proves that the helper holds the same file while our pin is live.
        // Closing the pipe on failure leaves the helper without the permit byte.
        await_ready(&mut child)?;
        log::info!("TSUGI updater handoff: helper_prewarmed={prewarmed} ready_ms={}", started.elapsed().as_millis());
        Ok(Self { kind:HandoffKind::Installer(permit) })
    }

    fn versioned(ready:&Arc<Ready>)->Result<Self,&'static str>{
        let mut guard=ready.helper.lock().map_err(|_|"update-setup-unavailable")?;
        let child=guard.as_mut().ok_or("update-not-ready")?;
        if !matches!(child.try_wait(),Ok(None)){return Err("update-not-ready")}
        // Keep the prepared controller in State until the very last native
        // close guard approves. A Reader/Vault refusal does not consume READY.
        Ok(Self{kind:HandoffKind::Versioned(ready.clone())})
    }

    pub fn commit(self) -> Result<(), &'static str> {
        let mut permit=match self.kind{
            HandoffKind::Installer(permit)=>permit,
            HandoffKind::Versioned(ready)=>{
                let mut child=ready.helper.lock().map_err(|_|"update-setup-unavailable")?.take().ok_or("update-not-ready")?;
                if !matches!(child.try_wait(),Ok(None)){return Err("update-not-ready")}
                if ready.machine{return await_machine_permit(child)}
                child.stdin.take().ok_or("update-setup-unavailable")?
            },
        };
        permit.write_all(&[1]).map_err(|_| "update-setup-unavailable")
    }
}

/// The privileged machine helper must acknowledge the exact fresh offer
/// and other-session preflight before native shutdown. Unlike the existing
/// per-user raw permit, a failed/expired machine permit leaves the old app
/// fully visible and running.
fn await_machine_permit(mut child:Child)->Result<(),&'static str>{
    use std::io::Read;
    let stdout=child.stdout.take().ok_or("update-authorization-unavailable")?;
    let mut permit=child.stdin.take().ok_or("update-authorization-unavailable")?;
    permit.write_all(&[1]).map_err(|_|"update-authorization-unavailable")?;
    drop(permit);
    let (send,recv)=std::sync::mpsc::channel();
    std::thread::Builder::new().name("tsugi-machine-permit-ready".into()).spawn(move||{
        let mut line=Vec::new();
        let _=BufReader::new(stdout).take(4097).read_until(b'\n',&mut line);
        let value=if line.len()<=4096&&line.ends_with(b"\n"){serde_json::from_slice::<Value>(&line).ok()}else{None};
        let result=match value.as_ref().and_then(|v|v["phase"].as_str()){
            Some("permit-accepted")=>Ok(()),
            Some("error")=>Err(match value.as_ref().and_then(|v|v["error"].as_str()){
                Some("update-other-session-active")=>"update-other-session-active",
                Some("update-release-changed")=>"update-release-changed",
                Some("update-network")=>"update-network",
                Some("update-shutdown-blocked")=>"update-shutdown-blocked",
                _=>"update-authorization-unavailable"
            }),
            _=>Err("update-authorization-unavailable")
        };
        let _=send.send(result);
    }).map_err(|_|"update-authorization-unavailable")?;
    recv.recv_timeout(Duration::from_secs(3)).map_err(|_|"update-authorization-unavailable")?
}

fn download_versioned(launcher:&Path,release:&Value,machine:bool,
    mut progress:impl FnMut(u64,u64,u64,&'static str))->Result<(Child,String,Instant),&'static str>{
    let tag=release["latestTag"].as_str().ok_or("update-not-ready")?;
    let commit=release["latestCommit"].as_str().ok_or("update-integrity")?;
    let sha=release["portablePackage"]["sha256"].as_str().ok_or("update-integrity")?;
    let total=release["portablePackage"]["bytes"].as_u64().ok_or("update-integrity")?;
    if machine{progress(0,total,0,"authorizing");}
    let mut child=Command::new(launcher)
        .arg(if machine{"--machine-supervise-update"}else{"--versioned-prepare-update"}).arg(std::process::id().to_string())
        .current_dir(launcher.parent().ok_or("update-setup-unavailable")?)
        .creation_flags(0x0800_0000)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_|"update-setup-unavailable")?;
    let outcome=(||{
    let stdout=child.stdout.take().ok_or("update-setup-unavailable")?;
    let mut reader=BufReader::new(stdout);
    let mut phase_rank=0;
    let mut previous_bytes=0;
    loop{
        use std::io::Read;
        let mut line=Vec::new();
        (&mut reader).take(4097).read_until(b'\n',&mut line).map_err(|_|"update-setup-unavailable")?;
        if line.is_empty()||line.len()>4096||!line.ends_with(b"\n"){return Err("update-setup-unavailable")}
        let value:Value=serde_json::from_slice(&line).map_err(|_|"update-integrity")?;
        match value["phase"].as_str(){
            Some("ready")=>{
                if phase_rank!=3||value["tag"]!=tag||value["commit"]!=commit||value["sha256"]!=sha||
                    !matches!(child.try_wait(),Ok(None)){return Err("update-integrity")}
                let age=value["checked_age_ms"].as_u64().filter(|n|*n<=60_000).ok_or("update-integrity")?;
                let checked_at=Instant::now().checked_sub(Duration::from_millis(age)).ok_or("update-integrity")?;
                if machine{child.stdout=Some(reader.into_inner());}
                return Ok((sha.to_owned(),checked_at))
            }
            Some("error")=>return Err(match value["error"].as_str(){
                Some("update-network")=>"update-network",
                Some("update-not-ready")=>"update-not-ready",
                Some("update-shutdown-blocked")=>"update-shutdown-blocked",
                Some("update-busy")=>"update-busy",
                Some("update-release-changed")=>"update-release-changed",
                Some("update-rate-limit")=>"update-rate-limit",
                Some("update-manual-setup-required")=>"update-manual-setup-required",
                Some("update-integrity")=>"update-integrity",
                Some("update-authorization-cancelled")=>"update-authorization-cancelled",
                Some("update-authorization-unavailable")=>"update-authorization-unavailable",
                Some("update-other-session-active")=>"update-other-session-active",
                _=>"update-setup-unavailable",
            }),
            Some(phase @ ("downloading"|"verifying-hash"|"verifying-stage"))=>{
                let rank=match phase{"downloading"=>1,"verifying-hash"=>2,_=>3};
                let bytes=value["bytes_downloaded"].as_u64().ok_or("update-integrity")?;
                let speed=value["speed"].as_u64().ok_or("update-integrity")?;
                if value["total_bytes"].as_u64()!=Some(total)||bytes>total||rank<phase_rank||
                    (rank==3&&phase_rank<2)||
                    (rank>1&&bytes!=total)||(rank==phase_rank&&rank>1&&bytes<previous_bytes){
                    return Err("update-integrity")
                }
                phase_rank=rank;previous_bytes=bytes;
                let phase=match rank{1=>"downloading",2=>"verifying-hash",_=>"verifying-stage"};
                progress(bytes,total,speed,phase);
            }
            _=>return Err("update-integrity"),
        }
    }
    })();
    match outcome{
        Ok((sha,checked_at))=>Ok((child,sha,checked_at)),
        Err(error)=>{cancel_child(child)?;Err(error)},
    }
}

fn await_ready(child: &mut Child) -> Result<(), &'static str> {
    let stdout = child.stdout.take().ok_or("update-setup-unavailable")?;
    let (send, receive) = std::sync::mpsc::channel();
    if std::thread::Builder::new().name("tsugi-setup-ready".into()).spawn(move || {
        use std::io::Read;
        let mut line = Vec::new();
        let _ = BufReader::new(stdout).take(16).read_until(b'\n', &mut line);
        let outcome = match line.as_slice() {
            b"READY\r\n" | b"READY\n" => Ok(()),
            b"INTEGRITY\r\n" | b"INTEGRITY\n" => Err("update-integrity"),
            _ => Err("update-setup-unavailable"),
        };
        let _ = send.send(outcome);
    }).is_err() { return Err("update-setup-unavailable"); }
    receive.recv_timeout(Duration::from_secs(8)).map_err(|_| "update-setup-unavailable")?
}

fn powershell() -> Option<PathBuf> {
    use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
    let mut buffer = [0u16; 260];
    // SAFETY: Windows writes at most the length passed in UTF-16 code units.
    let len = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    if len == 0 || len >= buffer.len() { return None; }
    Some(PathBuf::from(std::ffi::OsString::from_wide(&buffer[..len]))
        .join("WindowsPowerShell").join("v1.0").join("powershell.exe"))
}
