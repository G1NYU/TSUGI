//! Stable current-user launcher and verified versioned update controller.
//! The existing Setup helper remains the migration/fallback path. A staged
//! trial never overwrites the active payload or changes ordinary launch
//! selection until the exact new process acknowledges renderer readiness.
use aiostreams_desktop_core::{portable_package,
    portable_package::version_layout::{self, VersionedInstallation},
    portable_package::version_journal::{Journal,Version},
    release_check, release_download};
use serde_json::{Value,json};
use std::{ffi::OsString, fs::{File,OpenOptions},
    io::{BufRead,BufReader,Read,Write}, os::windows::{ffi::{OsStrExt,OsStringExt}, fs::{MetadataExt,OpenOptionsExt},io::{AsRawHandle,FromRawHandle,OwnedHandle},process::CommandExt},
    path::{Path,PathBuf}, process::{Child,Command,Stdio}, sync::{Arc,OnceLock,atomic::{AtomicBool,AtomicU8,Ordering}}, time::{Duration,Instant}};
use windows_sys::Win32::{
    Foundation::{ERROR_SHARING_VIOLATION,WAIT_OBJECT_0},
    Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION,GetFileInformationByHandle},
    System::{Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS}, Registry::{RegGetValueW,RegSetKeyValueW,HKEY_CURRENT_USER,HKEY_LOCAL_MACHINE,RRF_RT_REG_SZ,REG_SZ},
        Threading::{OpenProcess,QueryFullProcessImageNameW,PROCESS_QUERY_LIMITED_INFORMATION,WaitForSingleObject}},
};

type Result<T> = std::result::Result<T,&'static str>;
const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1";
const GATE: &str = ".tsugi-versioned-gate";
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const TRIAL_ENV: &str = "TSUGI_VERSION_TRIAL_TOKEN";
const FIXTURE_FAIL_ENV: &str = "TSUGI_VERSION_TRIAL_FAIL";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
static TRIAL: OnceLock<Option<String>> = OnceLock::new();
static ACKNOWLEDGED: AtomicU8 = AtomicU8::new(0);
static DIAGNOSTIC_FAIL_ACK: AtomicBool = AtomicBool::new(false);

fn wide(value:&std::ffi::OsStr) -> Vec<u16> { value.encode_wide().chain([0]).collect() }
fn hex(value:&str,count:usize)->bool { value.len()==count && value.bytes().all(|b|b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }
fn nonce()->Result<String> {
    let mut bytes=[0u8;16];getrandom::fill(&mut bytes).map_err(|_|"update-setup-unavailable")?;
    Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}
fn fixture_build()->bool { option_env!("TSUGI_VERSIONED_UPDATE_FIXTURE") == Some("1") }

fn registry_value(local:bool,name:&str)->Option<String> {
    let key=wide(std::ffi::OsStr::new(KEY));let name=wide(std::ffi::OsStr::new(name));
    let mut buffer=vec![0u16;32768];let mut bytes=(buffer.len()*2) as u32;
    // Explicit 64-bit uninstall view; current TSUGI is x64.
    let result=unsafe{RegGetValueW(if local{HKEY_CURRENT_USER}else{HKEY_LOCAL_MACHINE},key.as_ptr(),name.as_ptr(),
        RRF_RT_REG_SZ|0x0001_0000,std::ptr::null_mut(),buffer.as_mut_ptr().cast(),&mut bytes)};
    if result!=0||bytes<2||bytes as usize>buffer.len()*2||bytes%2!=0{return None}
    let units=&buffer[..bytes as usize/2];
    let end=units.iter().position(|v|*v==0)?;
    if units[end..].iter().any(|v|*v!=0){return None}
    String::from_utf16(&units[..end]).ok()
}
fn same_path(a:&Path,b:&Path)->bool {
    match (a.canonicalize(),b.canonicalize()) {
        (Ok(a),Ok(b))=>a.as_os_str().to_string_lossy().eq_ignore_ascii_case(&b.as_os_str().to_string_lossy()),
        _=>false,
    }
}
fn standard_user_token()->Result<()>{
    use std::ffi::c_void;
    #[link(name="kernel32")]
    unsafe extern "system"{fn GetCurrentProcess()->*mut c_void;}
    #[link(name="advapi32")]
    unsafe extern "system"{
        fn OpenProcessToken(process:*mut c_void,access:u32,token:*mut *mut c_void)->i32;
        fn GetTokenInformation(token:*mut c_void,class:i32,buffer:*mut c_void,len:u32,needed:*mut u32)->i32;
    }
    let mut raw=std::ptr::null_mut();
    // TOKEN_QUERY and TokenElevation. The writable per-user launcher
    // must not start staged payloads or maintenance under an elevated token.
    if unsafe{OpenProcessToken(GetCurrentProcess(),8,&mut raw)}==0||raw.is_null(){return Err("update-setup-unavailable")}
    let token=unsafe{OwnedHandle::from_raw_handle(raw)};
    let mut elevated=0u32;let mut size=0u32;
    if unsafe{GetTokenInformation(token.as_raw_handle(),20,(&mut elevated as *mut u32).cast(),4,&mut size)}==0||
        size!=4||elevated!=0{return Err("update-setup-unavailable")}
    Ok(())
}
fn registered(root:&Path)->Result<()> {
    standard_user_token()?;
    let path=registry_value(true,"InstallLocation").ok_or("update-setup-unavailable")?;
    if registry_value(false,"InstallLocation").is_some() || !same_path(Path::new(&path),root) {
        return Err("update-setup-unavailable");
    }
    Ok(())
}
fn display_version(version:&str)->Result<()> {
    let key=wide(std::ffi::OsStr::new(KEY));let name=wide(std::ffi::OsStr::new("DisplayVersion"));
    let value=wide(std::ffi::OsStr::new(version));
    let code=unsafe{RegSetKeyValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr(),REG_SZ,value.as_ptr().cast(),(value.len()*2) as u32)};
    if code!=0 {Err("update-setup-unavailable")}else{Ok(())}
}
fn gate(root:&Path)->Result<File>{
    let file=OpenOptions::new().read(true).share_mode(3).custom_flags(OPEN_REPARSE_POINT)
        .open(root.join(GATE)).map_err(|_|"update-setup-unavailable")?;
    let mut info:BY_HANDLE_FILE_INFORMATION=unsafe{std::mem::zeroed()};
    let meta=file.metadata().map_err(|_|"update-setup-unavailable")?;
    if !meta.is_file()||meta.len()!=0||meta.file_attributes()&0x400!=0 ||
        unsafe{GetFileInformationByHandle(file.as_raw_handle() as _ ,&mut info)}==0||info.nNumberOfLinks!=1{
        return Err("update-integrity")
    }
    Ok(file)
}
fn setup_gate_held(root:&Path)->Result<()>{
    match OpenOptions::new().read(true).share_mode(3).custom_flags(OPEN_REPARSE_POINT).open(root.join(GATE)){
        Err(error) if error.raw_os_error()==Some(ERROR_SHARING_VIOLATION as i32)=>Ok(()),
        _=>Err("update-setup-unavailable"),
    }
}

/// Installed application holds the same gate for its entire life. Direct
/// invocation of current/Tsugi.exe therefore cannot race Setup repair.
pub fn application_gate(package_root:&Path)->Result<Option<File>> {
    use aiostreams_desktop_core::portable_package::machine_layout;
    if let Some(root)=machine_layout::locate(package_root){
        return crate::machine_supervisor::application_gate(&root,TRIAL.get().and_then(Option::as_deref)).map(Some)
    }
    if package_root.join(machine_layout::MACHINE_MARKER).exists()||
        package_root.parent().and_then(Path::file_name).and_then(|v|v.to_str())==Some(machine_layout::MACHINE_STATE_DIR){
        return Err("update-integrity")
    }
    if let Some(root)=version_layout::locate(package_root){
        registered(&root)?;
        let gate=gate(&root)?;
        if TRIAL.get().and_then(Option::as_ref).is_none(){
            // Reject a direct launch during an exclusive version trial.
            // Old pinned shortcuts that still point to current/Tsugi.exe
            // forward via the stable launcher rather than selecting stale code.
            let install=VersionedInstallation::open(&root).map_err(|_|"update-shutdown-blocked")?;
            let active=install.active_executable().map_err(|_|"update-integrity")?;
            let current=std::env::current_exe().map_err(|_|"update-integrity")?;
            if !same_path(&current,active.path()){
                let launcher=root.join(version_layout::LAUNCHER);
                drop(active);drop(install);drop(gate);
                Command::new(launcher).args(std::env::args_os().skip(1)).spawn().map_err(|_|"update-launch-failed")?;
                std::process::exit(0);
            }
        }
        return Ok(Some(gate));
    }
    if package_root.join(version_layout::MARKER).exists() ||
        package_root.parent().and_then(Path::file_name).and_then(|v|v.to_str())==Some(version_layout::STATE_DIR){
        return Err("update-integrity");
    }
    Ok(None)
}

pub fn launcher_for(package_root:&Path)->Option<PathBuf>{
    let root=version_layout::locate(package_root)?;
    registered(&root).ok()?;
    Some(root.join(version_layout::LAUNCHER))
}

/// Local-only policy: Setup is admitted only at its exact singly registered
/// in-place root; a staged package directory must use the official repair.
pub fn machine_launcher_for(package_root:&Path)->Option<PathBuf>{
    use aiostreams_desktop_core::portable_package::machine_layout;
    let root=machine_layout::locate(package_root)?;
    let me=crate::machine_ipc::ProcessWitness::current().ok()?;
    if !me.medium()||registry_value(true,"InstallLocation").is_some(){return None}
    let _admitted=machine_layout::open_fast(false).ok()?;
    Some(root.join(version_layout::LAUNCHER))
}
pub fn install_offer(package_root:&Path,portable:bool)->(&'static str,&'static str,bool){
    use aiostreams_desktop_core::portable_package::machine_layout;
    if let Some(root)=machine_layout::locate(package_root){
        let setup=machine_layout::same_path(&root,package_root);
        return if machine_launcher_for(package_root).is_some(){
            if portable{("fast","machine-eligible",setup)}
            else if setup{("setup","package-unavailable",true)}
            else{("manual","repair",false)}
        }else{("manual","repair",false)}
    }
    if package_root.join(machine_layout::MACHINE_MARKER).exists()||
        package_root.parent().and_then(Path::file_name).and_then(|v|v.to_str())==Some(machine_layout::MACHINE_STATE_DIR){
        return ("manual","repair",false)
    }
    let user=registry_value(true,"InstallLocation");
    let machine=registry_value(false,"InstallLocation");
    let launcher=launcher_for(package_root);
    let versioned=launcher.is_some();
    let setup=if let Some(path)=launcher.as_ref(){
        path.parent()==Some(package_root)
    }else{
        !package_root.join(version_layout::MARKER).exists() &&
        package_root.parent().and_then(Path::file_name).and_then(|v|v.to_str())!=Some(version_layout::STATE_DIR) &&
        match (&user,&machine){
            (Some(path),None)|(None,Some(path))=>same_path(Path::new(path),package_root),
            _=>false,
        }
    };
    classify_install_offer(versioned,setup,portable,machine.is_some())
}
fn classify_install_offer(versioned:bool,setup:bool,portable:bool,machine:bool)->(&'static str,&'static str,bool){
    if versioned&&portable{return ("fast","eligible",setup)}
    if !setup{return ("manual","repair",false)}
    if machine{return ("setup","all-users",true)}
    if versioned{return ("setup","package-unavailable",true)}
    ("setup","legacy-layout",true)
}

/// Read trial nonce before any worker starts; remove the private environment
/// input before native playback/reader helpers inherit their environment.
pub fn initialize_trial() {
    let token=std::env::var(TRIAL_ENV).ok().filter(|v|hex(v,32));
    let fail=fixture_build()&&std::env::var(FIXTURE_FAIL_ENV).ok().as_deref()==Some("1");
    // SAFETY: main calls this before starting background threads.
    unsafe{std::env::remove_var(TRIAL_ENV);std::env::remove_var(FIXTURE_FAIL_ENV);}
    let _=TRIAL.set(token);
    DIAGNOSTIC_FAIL_ACK.store(fail,Ordering::Release);
}

/// Called on the existing renderer LinksReady/native window-ready event.
/// An uncommitted candidate may not remain running if its controller dies.
pub fn acknowledge_trial()->bool {
    let Some(token)=TRIAL.get().and_then(Option::as_ref) else{return true};
    if ACKNOWLEDGED.compare_exchange(0,1,Ordering::AcqRel,Ordering::Acquire).is_err(){return ACKNOWLEDGED.load(Ordering::Acquire)==2}
    if DIAGNOSTIC_FAIL_ACK.load(Ordering::Acquire){
        // Diagnostic build only: actual new renderer has reached LinksReady
        // with its real profile/tray setting loaded, then rejects readiness.
        std::thread::sleep(Duration::from_millis(350));
        let _=writeln!(std::io::stdout().lock(),"REJECTED");
        ACKNOWLEDGED.store(3,Ordering::Release);
        return false
    }
    let Some(root)=crate::installed_root() else{return false};
    let Some(commit)=release_check::local_identity(&root).1 else{return false};
    if writeln!(std::io::stdout().lock(),"READY {token} {commit}").and_then(|_|std::io::stdout().flush()).is_err(){return false}
    let (send,recv)=std::sync::mpsc::channel();
    if std::thread::Builder::new().name("tsugi-version-ack".into()).spawn(move||{
        let mut byte=[0];
        let ok=std::io::stdin().read_exact(&mut byte).is_ok()&&byte[0]==1;
        let _=send.send(ok);
    }).is_err(){return false}
    let success=recv.recv_timeout(Duration::from_secs(20)).unwrap_or(false);
    ACKNOWLEDGED.store(if success{2}else{3},Ordering::Release);
    success
}

fn actual_parent(pid:u32)->bool{
    let snapshot=unsafe{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0)};
    if snapshot as isize == -1 || snapshot.is_null(){return false}
    let snapshot=unsafe{OwnedHandle::from_raw_handle(snapshot as _)};
    let mut entry:PROCESSENTRY32W=unsafe{std::mem::zeroed()};
    entry.dwSize=std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let mut more=unsafe{Process32FirstW(snapshot.as_raw_handle() as _,&mut entry)};
    while more!=0{
        if entry.th32ProcessID==std::process::id(){return entry.th32ParentProcessID==pid}
        more=unsafe{Process32NextW(snapshot.as_raw_handle() as _,&mut entry)};
    }
    false
}

fn parent_handle(pid:u32)->Result<OwnedHandle>{
    if pid==0||pid==std::process::id(){return Err("update-integrity")}
    let raw=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|0x0010_0000,0,pid)};
    if raw.is_null(){return Err("update-shutdown-blocked")}
    Ok(unsafe{OwnedHandle::from_raw_handle(raw as _)})
}

fn verify_parent_path(handle:&OwnedHandle,expected:&Path)->Result<()>{
    let mut path=vec![0u16;32768];let mut size=path.len() as u32;
    if unsafe{QueryFullProcessImageNameW(handle.as_raw_handle() as _,0,path.as_mut_ptr(),&mut size)}==0{return Err("update-integrity")}
    let actual=PathBuf::from(OsString::from_wide(&path[..size as usize]));
    if !same_path(&actual,expected){return Err("update-integrity")}
    Ok(())
}

/// The stable launcher briefly owns the journal until actual renderer READY.
/// A background offer can arrive just as that window becomes visible, before
/// the launcher has released its lock. Retry ONLY the exact known contention,
/// while the original parent process handle remains live and the setup gate
/// is already held. A different lock or admission failure is never bypassed.
fn open_initial_installation(root:&Path,parent:&OwnedHandle,timeout:Duration)->Result<VersionedInstallation>{
    let deadline=Instant::now()+timeout;
    loop{
        // WAIT_TIMEOUT=258 means the exact opened process is still alive.
        if unsafe{WaitForSingleObject(parent.as_raw_handle() as _,0)}!=258{
            return Err("update-shutdown-blocked")
        }
        match VersionedInstallation::open(root){
            Ok(install)=>return Ok(install),
            Err("Another version transaction is active.") if Instant::now()<deadline=>{
                std::thread::sleep(Duration::from_millis(50));
            },
            Err("Another version transaction is active.")=>return Err("update-busy"),
            Err(_)=>return Err("update-setup-unavailable"),
        }
    }
}

fn wait_parent(handle:&OwnedHandle)->Result<()>{
    if unsafe{WaitForSingleObject(handle.as_raw_handle() as _,45000)}!=WAIT_OBJECT_0{return Err("update-shutdown-blocked")}
    Ok(())
}

fn emit(value:&Value)->Result<()>{
    let mut out=std::io::stdout().lock();
    writeln!(out,"{value}").and_then(|_|out.flush()).map_err(|_|"update-setup-unavailable")
}

enum Mode {Normal,FailChild,PauseAfterTrial}
struct Fixture{path:PathBuf,bytes:u64,sha:String,commit:String,tag:String,mode:Mode}
impl Fixture {
    fn parse(args:&[OsString])->Result<Self>{
        if !fixture_build()||args.len()!=6{return Err("update-setup-unavailable")}
        let text=|i:usize|args[i].to_str().ok_or("update-integrity");
        let bytes=text(1)?.parse().map_err(|_|"update-integrity")?;
        let sha=text(2)?.to_owned();let commit=text(3)?.to_owned();let tag=text(4)?.to_owned();
        if !hex(&sha,64)||!hex(&commit,40)||!tag.starts_with('v')||tag.len()>32{return Err("update-integrity")}
        let mode=match text(5)?{"normal"=>Mode::Normal,"fail-child"=>Mode::FailChild,"pause-after-trial"=>Mode::PauseAfterTrial,_=>return Err("update-integrity")};
        Ok(Self{path:PathBuf::from(&args[0]),bytes,sha,commit,tag,mode})
    }
}

fn ready_child(child:&mut Child,token:&str,commit:&str)->Result<()>{
    let stdout=child.stdout.take().ok_or("update-setup-unavailable")?;
    let expected=format!("READY {token} {commit}");
    let (send,recv)=std::sync::mpsc::channel();
    if std::thread::Builder::new().name("tsugi-version-ready".into()).spawn(move||{
        let mut line=Vec::new();
        let _=BufReader::new(stdout).take(160).read_until(b'\n',&mut line);
        let text=String::from_utf8_lossy(&line);
        let _=send.send(text.trim_end_matches(['\r','\n'])==expected);
    }).is_err(){return Err("update-setup-unavailable")}
    match recv.recv_timeout(Duration::from_secs(30)){
        Ok(true) if matches!(child.try_wait(),Ok(None))=>Ok(()),
        _=>Err("update-launch-failed"),
    }
}

fn reopen_old(old:&Path,commit:&str)->Result<()>{
    let token=nonce()?;
    // The existing controller still owns the version lock, so the exact
    // prior child uses the private readiness handshake rather than a direct
    // launch that would refuse the active transaction.
    let mut child=Command::new(old).current_dir(old.parent().ok_or("update-integrity")?)
        .env(TRIAL_ENV,&token).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_|"update-launch-failed")?;
    ready_child(&mut child,&token,commit)?;
    child.stdin.take().ok_or("update-launch-failed")?.write_all(&[1]).map_err(|_|"update-launch-failed")
}

fn controller(root:&Path,pid:u32,fixture:Option<Fixture>)->Result<()>{
    registered(root)?;
    if fixture.is_none()&&!actual_parent(pid){return Err("update-integrity")}
    let _gate=gate(root)?;
    let parent=parent_handle(pid)?;
    let install=open_initial_installation(root,&parent,Duration::from_secs(8))?;
    let store=install.journal();
    let old=install.active_executable().map_err(|_|"update-integrity")?;
    verify_parent_path(&parent,old.path())?;
    let package_root=old.path().parent().and_then(Path::parent).ok_or("update-integrity")?.to_path_buf();
    let original=store.load().map_err(|_|"update-integrity")?.ok_or("update-integrity")?;
    // The exact committed application currently owns the profile, so any
    // pending candidate from a dead controller cannot also be active.
    let mut baseline=original.clone();
    baseline.recover_abandoned();
    if baseline!=original{store.replace(Some(&original),&baseline).map_err(|_|"update-integrity")?;}
    let lease=store.preparation_lease().map_err(|_|"update-busy")?;
    // Collect only exact known unreferenced stages left by interrupted
    // preparation or failed retirement. Never remove the committed or
    // retained rollback payload, or adopt an unknown directory.
    match portable_package::version_inventory::recorded_versions(store){
        Ok(versions)=>for version in versions{
            if baseline.active()==&version||baseline.previous()==Some(&version){continue}
            if portable_package::version_inventory::retire(store,&version,&AtomicBool::new(false)).is_err(){
                log::warn!("TSUGI retained an unverified orphaned version for explicit review.");
            }
        },
        Err(_)=>log::warn!("TSUGI retained unrecognized version state; no unknown content removed."),
    }
    // A long download or READY waiting for consent must not block ordinary
    // relaunch. Only the separate preparation lease remains exclusive.
    drop(install);
    let cancel=Arc::new(AtomicBool::new(false));
    let phase=Arc::new(AtomicU8::new(0));
    let watchdog_parent=parent.try_clone().map_err(|_|"update-setup-unavailable")?;
    let watchdog_cancel=cancel.clone();
    let watchdog_phase=phase.clone();
    std::thread::Builder::new().name("tsugi-update-parent-watch".into()).spawn(move||{
        if unsafe{WaitForSingleObject(watchdog_parent.as_raw_handle() as _,u32::MAX)}==WAIT_OBJECT_0{
            watchdog_cancel.store(true,Ordering::Release);
            // During transfer there is no installed stage or journal trial.
            // If parent dies before consent, terminate only this exact own
            // helper (resumable transfer cache may remain). During staging
            // let verified cancellation/Drop remove exact created objects.
            if watchdog_phase.load(Ordering::Acquire)==0{std::process::exit(0)}
        }
    }).map_err(|_|"update-setup-unavailable")?;
    let date=Instant::now();
    let (prepared,tag,sha,mode,admitted_at)=if let Some(fixture)=fixture{
        phase.store(1,Ordering::Release);
        emit(&json!({"phase":"verifying-hash","bytes_downloaded":fixture.bytes,"total_bytes":fixture.bytes,"speed":0}))?;
        emit(&json!({"phase":"verifying-stage","bytes_downloaded":fixture.bytes,"total_bytes":fixture.bytes,"speed":0}))?;
        let prepared=portable_package::prepare_version(&fixture.path,fixture.bytes,&fixture.sha,&fixture.commit,&cancel,&lease).map_err(stage_error)?;
        (prepared,fixture.tag,fixture.sha,fixture.mode,date)
    }else{
        let release=release_check::check(&package_root).map_err(|_|"update-network")?;
        let tag=release["latestTag"].as_str().ok_or("update-not-ready")?.to_owned();
        let commit=release["latestCommit"].as_str().ok_or("update-integrity")?.to_owned();
        let sha=release["portablePackage"]["sha256"].as_str().ok_or("update-not-ready")?.to_owned();
        let bytes=release["portablePackage"]["bytes"].as_u64().ok_or("update-not-ready")?;
        let package=release_download::download_portable(&release,&crate::installed_data_dir(),|event|{
            let phase=if event.phase=="downloading"{"downloading"}else{"verifying-hash"};
            if emit(&json!({"phase":phase,"bytes_downloaded":event.bytes_downloaded,"total_bytes":event.total_bytes,"speed":event.speed})).is_err(){
                cancel.store(true,Ordering::Relaxed);
            }
        })?;
        phase.store(1,Ordering::Release);
        emit(&json!({"phase":"verifying-stage","bytes_downloaded":bytes,"total_bytes":bytes,"speed":0}))?;
        let prepared=portable_package::prepare_version(package.path(),bytes,&sha,&commit,&cancel,&lease).map_err(stage_error)?;
        if package.retire_after_stage().is_err(){log::warn!("TSUGI retained an uncertain verified ZIP cache object.");}
        // Refresh exact admitted release while the old app remains usable,
        // before reporting ready. Delayed user consent is rechecked natively.
        let admitted_at=if date.elapsed()>=Duration::from_secs(60){
            let current=release_check::check(&package_root).map_err(|_|"update-network")?;
            if current["latestTag"]!=tag||current["latestCommit"]!=commit||
                current["portablePackage"]["sha256"]!=sha||current["portablePackage"]["bytes"].as_u64()!=Some(bytes)||
                current["canDownload"]!=true{return Err("update-release-changed")}
            Instant::now()
        }else{date};
        (prepared,tag,sha,Mode::Normal,admitted_at)
    };
    let target=prepared.version().clone();
    let prepared_root=prepared.executable().parent().and_then(Path::parent).ok_or("update-integrity")?.to_path_buf();
    if release_check::local_identity(&prepared_root).0.as_deref()!=Some(tag.trim_start_matches('v')){return Err("update-integrity")}
    if release_check::launcher_protocol(&prepared_root)!=Some(1){return Err("update-manual-setup-required")}
    if cancel.load(Ordering::Acquire){return Ok(())}
    let mut prepared=Some(prepared);
    phase.store(2,Ordering::Release);
    emit(&json!({"phase":"ready","tag":tag,"commit":target.commit(),"sha256":sha,"prepared_ms":date.elapsed().as_millis(),"checked_age_ms":admitted_at.elapsed().as_millis()}))?;
    let mut permit=[0];
    let mut input=std::io::stdin().lock();
    if input.read_exact(&mut permit).is_err()||permit[0]!=1{return Ok(())}
    // Authorized permit precedes normal native shutdown. Wait the exact
    // parent process handle, then re-acquire the active-pointer lock.
    wait_parent(&parent)?;
    let started=Instant::now();
    let install=match VersionedInstallation::open(root){
        Ok(install)=>install,
        Err(_)=>{
            // Another ordinary launch may briefly hold the journal; do not
            // start a second profile instance or compete with it.
            if !crate::platform::profile_in_use(&crate::installed_data_dir())?{
                reopen_old(old.path(),baseline.active().commit())?;
            }
            return Err("update-shutdown-blocked")
        }
    };
    let store=install.journal();
    if store.load().map_err(|_|"update-integrity")?.as_ref()!=Some(&baseline){
        return Err("update-release-changed")
    }
    if crate::platform::profile_in_use(&crate::installed_data_dir())?{return Err("update-shutdown-blocked")}
    let prior_version=registry_value(true,"DisplayVersion");
    let mut child:Option<Child>=None;
    let outcome=(||{
        let transaction=nonce()?;
        let mut pending=baseline.clone();
        pending.begin(transaction.clone(),target.clone()).map_err(|_|"update-integrity")?;
        store.replace(Some(&baseline),&pending).map_err(|_|"update-integrity")?;
        if matches!(mode,Mode::PauseAfterTrial){
            emit(&json!({"phase":"trial"}))?;
            if input.read_exact(&mut permit).is_err()||permit[0]!=1{return Err("update-launch-failed")}
        }
        let candidate=prepared.as_ref().ok_or("update-integrity")?;
        candidate.verify_for_launch().map_err(|_|"update-integrity")?;
        let path=candidate.executable();
        let mut command=Command::new(&path);
        command.current_dir(path.parent().ok_or("update-integrity")?)
            .env(TRIAL_ENV,&transaction).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        if matches!(mode,Mode::FailChild){command.env(FIXTURE_FAIL_ENV,"1");}
        child=Some(command.spawn().map_err(|_|"update-launch-failed")?);
        let child=child.as_mut().expect("started exact child");
        ready_child(child,&transaction,target.commit())?;
        // Journal becomes active only after the actual renderer responds.
        prepared.take().ok_or("update-integrity")?.confirm(store,&transaction,&target).map_err(|_|"update-integrity")?;
        display_version(tag.trim_start_matches('v'))?;
        child.stdin.take().ok_or("update-launch-failed")?.write_all(&[1]).map_err(|_|"update-launch-failed")?;
        Ok(())
    })();
    if let Err(error)=outcome{
        // Never start the old app while the exact owned trial still runs.
        if let Some(mut child)=child{
            drop(child.stdin.take());
            let deadline=Instant::now()+Duration::from_secs(30);
            loop{
                match child.try_wait(){
                    Ok(Some(_))=>break,
                    Ok(None) if Instant::now()<deadline=>std::thread::sleep(Duration::from_millis(50)),
                    _=>{
                        if let Some(candidate)=prepared.take(){candidate.preserve();}
                        return Err("update-launch-failed")
                    }
                }
            }
        }
        drop(prepared.take());
        let current=store.load().map_err(|_|"update-integrity")?.ok_or("update-integrity")?;
        if current!=baseline {
            let replaced=store.replace(Some(&current),&baseline);
            if replaced.is_err() && store.load().map_err(|_|"update-integrity")?.as_ref()
                .is_none_or(|v|v.active()!=baseline.active()){return Err("update-integrity")}
        }
        if let Some(version)=prior_version{let _=display_version(&version);}
        reopen_old(old.path(),baseline.active().commit())?;
        return Err(error)
    }
    // Old rollback payload remains owned by the journal. Retire only the
    // prior previous version, after the new visible app has been committed.
    if let Some(version @ Version::Staged{..})=baseline.previous(){
        if portable_package::version_inventory::retire(store,version,&AtomicBool::new(false)).is_err(){log::warn!("TSUGI retained a retired version for explicit review.");}
    }
    log::info!("TSUGI versioned updater close-to-ready ms={}",started.elapsed().as_millis());
    Ok(())
}

fn stage_error(error:&'static str)->&'static str{
    // Only explicit capacity/storage availability failures may lead to a
    // separately verified legacy Setup fallback. Identity, CRC, path, PE,
    // hash and unexpected inventory errors remain fail-closed.
    match error{
        "Insufficient disk space for verified package staging."|
        "Could not measure free space for verified package staging."|
        "Could not create private staging directory."|
        "Could not write staged package (disk may be full)."|
        "Could not flush staged package file."=>"update-setup-unavailable",
        _=>"update-integrity",
    }
}

fn launch_committed(root:&Path,args:&[OsString])->Result<i32>{
    registered(root)?;
    let _gate=gate(root)?;
    // Existing profile activation need not acquire the launch journal.
    // The existing listener validates links/files and delivers them only
    // after renderer readiness. No duplicate old process is launched.
    if args.iter().all(|v|!v.to_string_lossy().starts_with("--"))&&crate::platform::profile_in_use(&crate::installed_data_dir())?{
        let args=crate::args();
        if crate::platform::claim_instance(&crate::installed_data_dir(),args.link.as_deref(),args.music_file.as_deref()).is_none(){return Ok(0)}
    }
    let install=VersionedInstallation::open(root).map_err(|_|"update-setup-unavailable")?;
    let selected=install.active_executable().map_err(|_|"update-integrity")?;
    let state=install.journal().load().map_err(|_|"update-integrity")?.ok_or("update-integrity")?;
    if let Some(version)=selected.path().parent().and_then(Path::parent).and_then(|root|release_check::local_identity(root).0){
        if registry_value(true,"DisplayVersion").as_deref()!=Some(version.as_str()){let _=display_version(&version);}
    }
    let token=nonce()?;
    let mut child=Command::new(selected.path())
        .current_dir(selected.path().parent().ok_or("update-integrity")?)
        .args(args).env(TRIAL_ENV,&token)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_|"update-launch-failed")?;
    match ready_child(&mut child,&token,state.active().commit()){
        Ok(())=>{
            child.stdin.take().ok_or("update-launch-failed")?.write_all(&[1]).map_err(|_|"update-launch-failed")?;
            Ok(0)
        },
        Err(error)=>match child.try_wait().map_err(|_|"update-launch-failed")?{
            // Existing profile activation and diagnostic CLI calls exit
            // normally without opening a new renderer. Preserve exit code.
            Some(status)=>Ok(status.code().unwrap_or(1)),
            None=>{drop(child.stdin.take());Err(error)}
        }
    }
}

fn setup_mode(root:&Path,mode:&str)->Result<i32>{
    registered(root)?;
    setup_gate_held(root)?;
    if crate::platform::profile_in_use(&crate::installed_data_dir())?{
        return Err("update-shutdown-blocked")
    }
    let install=VersionedInstallation::open(root).map_err(|_|"update-setup-unavailable")?;
    match mode {
        "--versioned-setup-check"=>Ok(0),
        "--versioned-setup-commit"=>{install.commit_setup().map_err(|_|"update-integrity")?;Ok(0)},
        "--versioned-uninstall"=>{install.uninstall_versions().map_err(|_|"update-integrity")?;Ok(0)},
        _=>Err("update-setup-unavailable")
    }
}

/// Entry point only for the fixed stable launcher filename copied by
/// current-user Setup. An ordinary or portable current/Tsugi.exe never
/// accepts controller or installer-maintenance modes.
pub fn launcher_entry()->Option<i32>{
    let exe=std::env::current_exe().ok()?;
    if !exe.file_name()?.to_str()?.eq_ignore_ascii_case(version_layout::LAUNCHER){return None}
    let root=exe.parent()?;
    let args:Vec<_>=std::env::args_os().skip(1).collect();
    let mode=args.first().and_then(|v|v.to_str()).unwrap_or("");
    use aiostreams_desktop_core::portable_package::machine_layout;
    if root.join(machine_layout::MACHINE_MARKER).exists(){
        let is_helper=matches!(mode,"--machine-supervise-update"|"--machine-supervise-fixture");
        let result=if is_helper{
            (||{
                let pid=args.get(1).and_then(|v|v.to_str()).and_then(|v|v.parse().ok()).ok_or("update-integrity")?;
                let fixture=if mode=="--machine-supervise-fixture"{
                    if !crate::machine_fixture::enabled()||args.len()!=8{return Err("update-integrity")}
                    let values=args[2..].iter().map(|v|v.to_str().map(str::to_owned).ok_or("update-integrity")).collect::<Result<Vec<_>>>()?;
                    Some(crate::machine_fixture::Fixture::parse(&values)?)
                }else{if args.len()!=2{return Err("update-integrity")}None};
                crate::machine_supervisor::supervise(root,pid,fixture)
            })()
        }else{crate::machine_supervisor::launch_active(root,&args)};
        return Some(match result{
            Ok(code)=>code,
            Err(error)=>{
                if is_helper{let _=emit(&json!({"phase":"error","error":error}));}
                else{crate::platform::fatal("TSUGI could not open the protected machine installation. If an update is active, wait for it to finish; otherwise repair TSUGI with official Setup.");}
                1
            }
        })
    }
    let helper=matches!(mode,"--versioned-prepare-update"|"--versioned-prepare-update-fixture");
    let maintenance=matches!(mode,"--versioned-setup-check"|"--versioned-setup-commit"|"--versioned-uninstall");
    let result=if helper{
        (||{
            let pid=args.get(1).and_then(|v|v.to_str()).and_then(|v|v.parse().ok()).ok_or("update-integrity")?;
            let fixture=if mode=="--versioned-prepare-update-fixture"{Some(Fixture::parse(args.get(2..).ok_or("update-integrity")?)?)}
                else{if args.len()!=2{return Err("update-integrity")}None};
            controller(root,pid,fixture).map(|_|0)
        })()
    }else if maintenance{
        if args.len()!=1{Err("update-integrity")}else{setup_mode(root,mode)}
    }else{launch_committed(root,&args)};
    Some(match result{
        Ok(code)=>code,
        Err(error)=>{
            if helper{let _=emit(&json!({"phase":"error","error":error}));}
            else if !maintenance{crate::platform::fatal("TSUGI could not open the verified installation. Close Setup or repair TSUGI with the official installer.");}
            1
        }
    })
}

#[cfg(test)]
mod initial_journal_tests{
    use super::*;
    #[test]
    fn install_offers_distinguish_scope_and_safe_repair(){
        assert_eq!(classify_install_offer(true,true,true,false),("fast","eligible",true));
        assert_eq!(classify_install_offer(true,false,true,false),("fast","eligible",false));
        assert_eq!(classify_install_offer(false,true,true,true),("setup","all-users",true));
        assert_eq!(classify_install_offer(false,true,true,false),("setup","legacy-layout",true));
        assert_eq!(classify_install_offer(true,true,false,false),("setup","package-unavailable",true));
        assert_eq!(classify_install_offer(true,false,false,false),("manual","repair",false));
        assert_eq!(classify_install_offer(false,false,true,true),("manual","repair",false));
    }
    #[test]
    fn retries_only_live_startup_journal_contention_and_stops_at_bound(){
        let root=std::env::temp_dir().join(format!("tsugi-startup-journal-test-{}",nonce().unwrap()));
        std::fs::create_dir(&root).unwrap();
        std::fs::create_dir(root.join("current")).unwrap();
        std::fs::write(root.join(version_layout::LAUNCHER),b"launcher fixture").unwrap();
        std::fs::write(root.join("current/Tsugi.exe"),b"legacy fixture").unwrap();
        std::fs::write(root.join(version_layout::MARKER),version_layout::MARKER_BYTES).unwrap();
        std::fs::write(root.join(".tsugi-installed"),b"TSUGI-INSTALLATION-1\n").unwrap();
        std::fs::write(root.join("BUILD-INFO.json"),json!({"repository":"G1NYU/TSUGI","commit":"a".repeat(40),"launcher_protocol":1}).to_string()).unwrap();
        let held=VersionedInstallation::open(&root).unwrap();
        assert_eq!(VersionedInstallation::open(&root).err(),Some("Another version transaction is active."));
        let raw=unsafe{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|0x0010_0000,0,std::process::id())};
        assert!(!raw.is_null());
        let parent=unsafe{OwnedHandle::from_raw_handle(raw as _)};
        let started=Instant::now();
        assert_eq!(open_initial_installation(&root,&parent,Duration::from_millis(120)).err(),Some("update-busy"));
        assert!(started.elapsed()>=Duration::from_millis(100));
        let release=std::thread::spawn(move||{
            std::thread::sleep(Duration::from_millis(150));
            drop(held);
        });
        let started=Instant::now();
        let installation=open_initial_installation(&root,&parent,Duration::from_secs(2)).unwrap();
        assert!(started.elapsed()>=Duration::from_millis(100));
        release.join().unwrap();
        // Non-lock errors fail immediately without repeated filesystem work.
        let started=Instant::now();
        assert_eq!(open_initial_installation(&root.join("missing"),&parent,Duration::from_secs(2)).err(),Some("update-setup-unavailable"));
        assert!(started.elapsed()<Duration::from_secs(1));
        installation.uninstall_versions().unwrap();
        for path in ["current/Tsugi.exe",version_layout::LAUNCHER,version_layout::MARKER,".tsugi-installed","BUILD-INFO.json"]{
            std::fs::remove_file(root.join(path)).unwrap();
        }
        std::fs::remove_dir(root.join("current")).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
}
