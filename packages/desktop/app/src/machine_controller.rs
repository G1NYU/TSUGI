//! Privileged machine controller only. This module is linked into the
//! standalone TsugiMachineUpdater binary, not the normal renderer app.
//! No user profile access, renderer execution, inherited IPC handles or
//! caller-selected root/URL. Authenticated ordinary supervisor performs
//! every actual application launch in its originating interactive session.
use aiostreams_desktop_core::{portable_package::{self,machine_layout as layout,version_inventory,
    version_journal::{MachineTrialOwner,MachineTrialChild},version_layout::LAUNCHER},release_check,release_download};
use crate::machine_fixture::Fixture;
use crate::machine_ipc::{self,Pipe,ProcessWitness};
use serde_json::{json,Value};
use std::{ffi::{c_void,OsString},fs::File,os::windows::{ffi::OsStrExt,io::{AsRawHandle,FromRawHandle,OwnedHandle}},
    path::{Path,PathBuf},ptr::null_mut,sync::{Arc,atomic::{AtomicBool,AtomicU8,Ordering}},time::{Duration,Instant}};
use windows_sys::Win32::{
    Foundation::INVALID_HANDLE_VALUE,
    System::{Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS},
        Registry::{RegSetKeyValueW,HKEY_LOCAL_MACHINE,REG_SZ}},
};
type Result<T>=std::result::Result<T,&'static str>;
const AUTH:&str="update-authorization-unavailable";
const INVALID:&str="update-integrity";
const IO:Duration=Duration::from_secs(30);
const INSTALL_KEY:&str=r"Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1";
#[link(name="kernel32")]
unsafe extern "system"{
    fn GetCurrentProcess()->*mut c_void;
    fn OpenProcess(access:u32,inherit:i32,pid:u32)->*mut c_void;
    fn DuplicateHandle(source:*mut c_void,source_handle:*mut c_void,target:*mut c_void,
        result:*mut *mut c_void,access:u32,inherit:i32,options:u32)->i32;
    fn SetDefaultDllDirectories(flags:u32)->i32;
    fn GetSystemDirectoryW(path:*mut u16,size:u32)->u32;
}
#[link(name="advapi32")]
unsafe extern "system"{
    fn OpenProcessToken(process:*mut c_void,access:u32,token:*mut *mut c_void)->i32;
    fn GetTokenInformation(token:*mut c_void,class:i32,buffer:*mut c_void,size:u32,needed:*mut u32)->i32;
    fn SetTokenInformation(token:*mut c_void,class:i32,buffer:*mut c_void,size:u32)->i32;
    fn CreateWellKnownSid(kind:i32,domain:*mut c_void,sid:*mut c_void,size:*mut u32)->i32;
    fn IsWellKnownSid(sid:*mut c_void,kind:i32)->i32;
}
fn exact_fields(value:&Value,keys:&[&str])->bool{
    value.as_object().is_some_and(|object|object.len()==keys.len()&&keys.iter().all(|key|object.contains_key(*key)))
}
fn hex(value:&str,n:usize)->bool{value.len()==n&&value.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn nonce()->Result<String>{
    let mut b=[0u8;16];getrandom::fill(&mut b).map_err(|_|AUTH)?;
    Ok(b.iter().map(|b|format!("{b:02x}")).collect())
}
fn wide(s:&std::ffi::OsStr)->Vec<u16>{s.encode_wide().chain([0]).collect()}
fn elevated()->Result<ProcessWitness>{
    let me=ProcessWitness::current()?;
    if !me.elevated()||me.integrity_rid()<0x3000{return Err(AUTH)}
    Ok(me)
}
fn token(process:*mut c_void,access:u32)->Result<OwnedHandle>{
    let mut raw=null_mut();
    if unsafe{OpenProcessToken(process,access,&mut raw)}==0||raw.is_null(){return Err(AUTH)}
    Ok(unsafe{OwnedHandle::from_raw_handle(raw)})
}
fn owner_is_admin(token:&OwnedHandle)->Result<()>{
    let mut bytes=0;
    unsafe{GetTokenInformation(token.as_raw_handle(),4,null_mut(),0,&mut bytes)};
    if !(16..=65536).contains(&bytes){return Err(AUTH)}
    let mut buffer=vec![0usize;(bytes as usize).div_ceil(std::mem::size_of::<usize>())];
    let capacity=(buffer.len()*std::mem::size_of::<usize>()) as u32;
    if unsafe{GetTokenInformation(token.as_raw_handle(),4,buffer.as_mut_ptr().cast(),capacity,&mut bytes)}==0||
        bytes>capacity||buffer[0]==0||unsafe{IsWellKnownSid(buffer[0] as *mut c_void,26)}==0{return Err(AUTH)}
    Ok(())
}
/// All inherited download cache object creations use BA as their default
/// owner, not the alternate credential user's ordinary SID. This alters
/// only the dedicated privileged helper token, before any file operation.
fn secure_default_owner()->Result<()>{
    let token=token(unsafe{GetCurrentProcess()},0x0008|0x0080)?;
    let mut sid=[0usize;16];let mut bytes=std::mem::size_of_val(&sid) as u32;
    if unsafe{CreateWellKnownSid(26,null_mut(),sid.as_mut_ptr().cast(),&mut bytes)}==0{return Err(AUTH)}
    let mut owner=sid.as_mut_ptr().cast::<c_void>();
    if unsafe{SetTokenInformation(token.as_raw_handle(),4,(&mut owner as *mut *mut c_void).cast(),std::mem::size_of_val(&owner) as u32)}==0{return Err(AUTH)}
    owner_is_admin(&token)
}
/// Must run before creating a worker, reading network configuration or
/// invoking any DLL-dependent runtime. Static imports are independently
/// audited in the produced helper binary; no media/WebView initialization.
pub fn secure_process()->Result<()>{
    elevated()?;
    if unsafe{SetDefaultDllDirectories(0x00000800)}==0{return Err(AUTH)}
    let mut system=[0u16;32768];
    let n=unsafe{GetSystemDirectoryW(system.as_mut_ptr(),system.len() as u32)} as usize;
    if n==0||n>=system.len(){return Err(AUTH)}
    use std::os::windows::ffi::OsStringExt;
    let system=PathBuf::from(OsString::from_wide(&system[..n]));
    // This dedicated binary is still single-threaded. Clear inherited
    // ordinary-user proxy/trust/profile/loader paths; the machine HTTPS
    // check and transfer also explicitly disable environment proxies.
    for(key,_) in std::env::vars_os(){
        let upper=key.to_string_lossy().to_ascii_uppercase();
        if upper.contains("PROXY")||upper.starts_with("SSL_CERT")||
            upper.starts_with("GIT")||upper.starts_with("CURL")||upper.starts_with("UREQ")||
            upper.starts_with("TSUGI_")||matches!(upper.as_str(),"PATH"|"TEMP"|"TMP"|"USERPROFILE"|"LOCALAPPDATA"|"APPDATA"|"HOME"|"RUST_LOG"|"RUST_BACKTRACE"){
            unsafe{std::env::remove_var(key);}
        }
    }
    unsafe{std::env::set_var("PATH",&system);}
    std::env::set_current_dir(&system).map_err(|_|AUTH)?;
    secure_default_owner()
}

fn open_parent_with_access(parent:&ProcessWitness,access:u32)->Result<OwnedHandle>{
    if !parent.alive(){return Err(AUTH)}
    let raw=unsafe{OpenProcess(access,0,parent.pid())};
    if raw.is_null(){return Err(AUTH)}
    let handle=unsafe{OwnedHandle::from_raw_handle(raw)};
    let again=ProcessWitness::open(parent.pid())?;
    if !parent.alive()||again.creation_time()!=parent.creation_time()||
        !layout::same_path(again.path(),parent.path()){return Err(AUTH)}
    Ok(handle)
}
fn setup_parent()->Result<(ProcessWitness,OwnedHandle)>{
    let me=elevated()?;
    let parent=ProcessWitness::open(machine_ipc::actual_parent(me.pid())?)?;
    if !parent.elevated()||parent.session_id()!=me.session_id()||parent.creation_time()>me.creation_time(){return Err(AUTH)}
    let handle=open_parent_with_access(&parent,0x0040|0x1000)?; // DUP_HANDLE | QUERY_LIMITED_INFORMATION
    // Inno itself must create legacy/extracted objects under an
    // administrator default owner, not just this helper's protected state.
    owner_is_admin(&token(handle.as_raw_handle(),0x0008)?)?;
    Ok((parent,handle))
}
fn duplicate_setup_gate(raw:usize)->Result<File>{
    if raw==0||raw==usize::MAX{return Err(AUTH)}
    let (parent,handle)=setup_parent()?;
    let mut dupe=null_mut();
    if unsafe{DuplicateHandle(handle.as_raw_handle(),raw as *mut c_void,GetCurrentProcess(),
        &mut dupe,0,0,2)}==0||dupe.is_null(){return Err(AUTH)}
    let file=unsafe{File::from_raw_handle(dupe)};
    if !parent.alive(){return Err(AUTH)}
    layout::verify_maintenance_gate(&layout::canonical_root().map_err(|_|AUTH)?,&file).map_err(|_|AUTH)?;
    Ok(file)
}
fn machine_processes(root:&Path,except:Option<u32>)->Result<()>{
    scan_machine_processes(root,except,false)
}
fn maintenance_processes(root:&Path)->Result<()>{
    // Maintenance runs from the authenticated protected Setup temp helper.
    // Its own PID is excluded; a different live canonical helper/launcher
    // must not be overwritten or leave an orphan during uninstall.
    scan_machine_processes(root,Some(std::process::id()),true)
}
fn scan_machine_processes(root:&Path,except:Option<u32>,maintenance:bool)->Result<()>{
    let raw=unsafe{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0)};
    if raw==INVALID_HANDLE_VALUE{return Err(AUTH)}
    let snapshot=unsafe{OwnedHandle::from_raw_handle(raw as _)};
    let mut entry:PROCESSENTRY32W=unsafe{std::mem::zeroed()};
    entry.dwSize=std::mem::size_of::<PROCESSENTRY32W>() as u32;
    if unsafe{Process32FirstW(snapshot.as_raw_handle() as _,&mut entry)}==0{return Err(AUTH)}
    loop {
        let n=entry.szExeFile.iter().position(|v|*v==0).unwrap_or(entry.szExeFile.len());
        let name=String::from_utf16_lossy(&entry.szExeFile[..n]);
        let runtime=name.eq_ignore_ascii_case("Tsugi.exe");
        let maintenance_binary=maintenance&&(name.eq_ignore_ascii_case(LAUNCHER)||
            name.eq_ignore_ascii_case(layout::MACHINE_UPDATER));
        if (runtime||maintenance_binary)&&Some(entry.th32ProcessID)!=except{
            let process=ProcessWitness::open(entry.th32ProcessID).map_err(|_|"update-other-session-active")?;
            if process.alive(){
                let path=process.path();
                let package=path.parent().and_then(Path::parent);
                if (runtime&&(layout::same_path(path,&root.join("current").join("Tsugi.exe"))||
                    package.is_some_and(|v|layout::locate(v).is_some())))||
                    (maintenance_binary&&(layout::same_path(path,&root.join(LAUNCHER))||
                        layout::same_path(path,&root.join(layout::MACHINE_UPDATER)))){
                    return Err("update-other-session-active")
                }
            }
        }
        if unsafe{Process32NextW(snapshot.as_raw_handle() as _,&mut entry)}==0{break}
    }
    Ok(())
}
fn display_version(version:&str)->Result<()>{
    let key=wide(std::ffi::OsStr::new(INSTALL_KEY));
    let name=wide(std::ffi::OsStr::new("DisplayVersion"));
    let value=wide(std::ffi::OsStr::new(version));
    let code=unsafe{RegSetKeyValueW(HKEY_LOCAL_MACHINE,key.as_ptr(),name.as_ptr(),REG_SZ,value.as_ptr().cast(),(value.len()*2) as u32)};
    if code==0{Ok(())}else{Err(AUTH)}
}

pub fn maintenance(mode:&str,gate:Option<usize>)->Result<()>{
    let root=layout::canonical_root().map_err(|_|AUTH)?;
    match mode {
        "--machine-setup-preflight"=>{
            if gate.is_some(){return Err(INVALID)}
            let _parent=setup_parent()?;
            layout::setup_preflight().map_err(|_|AUTH)
        },
        "--machine-setup-initialize"=>{
            if gate.is_some(){return Err(INVALID)}
            let _parent=setup_parent()?;
            layout::setup_initialize().map_err(|_|AUTH)
        },
        "--machine-setup-check"=>{
            let _gate=duplicate_setup_gate(gate.ok_or(INVALID)?)?;
            maintenance_processes(&root)?;
            if root.join(layout::MACHINE_MARKER).exists(){
                let _install=layout::open(true,false).map_err(|_|INVALID)?;
            }
            Ok(())
        },
        "--machine-setup-commit"=>{
            let _gate=duplicate_setup_gate(gate.ok_or(INVALID)?)?;
            maintenance_processes(&root)?;
            let install=layout::open(true,true).map_err(|_|INVALID)?;
            install.commit_setup().map_err(|_|INVALID)
        },
        "--machine-uninstall"=>{
            let _gate=duplicate_setup_gate(gate.ok_or(INVALID)?)?;
            maintenance_processes(&root)?;
            let install=layout::open(true,false).map_err(|_|INVALID)?;
            install.uninstall_versions().map_err(|_|INVALID)?;
            // Unrecognized cache data is deliberately preserved, never
            // recursively removed by an elevated uninstaller.
            let _=layout::retire_cache(&root);
            Ok(())
        },
        _=>Err(INVALID)
    }
}
fn same_user_session(a:&ProcessWitness,b:&ProcessWitness)->bool{
    a.medium()&&b.medium()&&a.user_sid()==b.user_sid()&&a.session_id()==b.session_id()
}
fn same_caller(broker:&ProcessWitness,parent:&ProcessWitness)->bool{
    same_user_session(broker,parent)&&broker.creation_time()>=parent.creation_time()
}
fn tx_child(broker:&ProcessWitness,pid:u32,path:&Path)->Result<ProcessWitness>{
    let child=ProcessWitness::open(pid)?;
    if !same_user_session(broker,&child)||child.creation_time()<broker.creation_time()||
        machine_ipc::actual_parent(pid)?!=broker.pid()||!layout::same_path(child.path(),path)||!child.alive(){
        return Err(INVALID)
    }
    Ok(child)
}

pub fn update(broker_pid:u32,parent_pid:u32,nonce:&str,fixture:Option<Fixture>)->Result<()>{
    if fixture.is_some()&&!crate::machine_fixture::enabled(){return Err(INVALID)}
    if !hex(nonce,32){return Err(INVALID)}
    let root=layout::canonical_root().map_err(|_|AUTH)?;
    let me=elevated()?;
    if !layout::same_path(me.path(),&root.join(layout::MACHINE_UPDATER)){return Err(INVALID)}
    let broker=ProcessWitness::open(broker_pid)?;
    let parent=ProcessWitness::open(parent_pid)?;
    let _admission=layout::open_fast(false).map_err(|_|INVALID)?;
    if !same_caller(&broker,&parent)||me.session_id()!=broker.session_id()||
        !layout::same_path(broker.path(),&_admission.root().join(LAUNCHER))||
        (fixture.is_none()&&machine_ipc::actual_parent(broker_pid)?!=parent_pid)||
        !broker.alive()||!parent.alive(){return Err(INVALID)}
    let pipe=Pipe::serve(nonce,&broker,IO)?;
    drop(_admission);
    match transaction(&root,&broker,&parent,&pipe,fixture){
        Ok(())=>Ok(()),
        Err(error)=>{
            if error!=AUTH{let _=pipe.send(&json!({"phase":"error","error":error}),Duration::from_secs(2));}
            Err(error)
        }
    }
}

fn transaction(root:&Path,broker:&ProcessWitness,parent:&ProcessWitness,pipe:&Pipe,fixture:Option<Fixture>)->Result<()>{
    let shared=layout::shared_gate(root).map_err(|_|"update-busy")?;
    let install=layout::open(true,false).map_err(|_|INVALID)?;
    let old=install.active_executable().map_err(|_|INVALID)?;
    if !layout::same_path(parent.path(),old.path()){return Err(INVALID)}
    machine_processes(root,Some(parent.pid()))?;
    let store=install.journal();
    let original=store.load().map_err(|_|INVALID)?.ok_or(INVALID)?;
    let mut baseline=original.clone();
    baseline.recover_abandoned();
    if baseline!=original{store.replace(Some(&original),&baseline).map_err(|_|INVALID)?;}
    let lease=store.preparation_lease().map_err(|_|"update-busy")?;
    // Only exact known unreferenced stage inventories can be retired.
    if let Ok(versions)=version_inventory::recorded_versions(store){
        for version in versions{
            if baseline.active()==&version||baseline.previous()==Some(&version){continue}
            let _=version_inventory::retire(store,&version,&AtomicBool::new(false));
        }
    }
    let package_root=old.path().parent().and_then(Path::parent).ok_or(INVALID)?.to_path_buf();
    drop(install);
    let cancel=Arc::new(AtomicBool::new(false));
    let phase=Arc::new(AtomicU8::new(0));
    let watcher=ProcessWitness::open(broker.pid())?;
    if !broker.alive()||watcher.creation_time()!=broker.creation_time()||
        !layout::same_path(watcher.path(),broker.path()){return Err(INVALID)}
    let watcher_cancel=cancel.clone();let watcher_phase=phase.clone();
    std::thread::Builder::new().name("tsugi-machine-caller-watch".into()).spawn(move||{
        while watcher.alive(){std::thread::sleep(Duration::from_millis(100));}
        watcher_cancel.store(true,Ordering::Release);
        if watcher_phase.load(Ordering::Acquire)==0{std::process::exit(0)}
    }).map_err(|_|AUTH)?;
    let date=Instant::now();
    let diagnostic=fixture.is_some();
    let (stage,tag,commit,sha,bytes,mut checked_at)=if let Some(fixture)=fixture{
        if !crate::machine_fixture::enabled(){return Err(INVALID)}
        phase.store(1,Ordering::Release);
        pipe.send(&json!({"phase":"verifying-hash","bytes_downloaded":fixture.bytes,"total_bytes":fixture.bytes,"speed":0}),IO)?;
        pipe.send(&json!({"phase":"verifying-stage","bytes_downloaded":fixture.bytes,"total_bytes":fixture.bytes,"speed":0}),IO)?;
        let stage=portable_package::prepare_version(&fixture.path,fixture.bytes,&fixture.sha,&fixture.commit,&cancel,&lease).map_err(|_|INVALID)?;
        (stage,fixture.tag,fixture.commit,fixture.sha,fixture.bytes,Instant::now())
    }else{
    let release=release_check::check_machine(&package_root).map_err(|_|"update-network")?;
    if release["canDownload"]!=true||release["status"]!="newer-release"{return Err("update-not-ready")}
    let tag=release["latestTag"].as_str().ok_or(INVALID)?.to_owned();
    let commit=release["latestCommit"].as_str().filter(|v|hex(v,40)).ok_or(INVALID)?.to_owned();
    let sha=release["portablePackage"]["sha256"].as_str().filter(|v|hex(v,64)).ok_or(INVALID)?.to_owned();
    let bytes=release["portablePackage"]["bytes"].as_u64().ok_or(INVALID)?;
    let cache=layout::prepare_cache_root(root).map_err(|_|"update-setup-unavailable")?;
    let package=release_download::download_portable_machine(&release,&cache,|event|{
        let p=if event.phase=="downloading"{"downloading"}else{"verifying-hash"};
        if pipe.send(&json!({"phase":p,"bytes_downloaded":event.bytes_downloaded,"total_bytes":event.total_bytes,"speed":event.speed}),IO).is_err(){
            // Partial protocol frames are terminal. At this point no
            // selection changed; the protected transfer cache may remain.
            std::process::exit(2)
        }
    })?;
    phase.store(1,Ordering::Release);
    pipe.send(&json!({"phase":"verifying-stage","bytes_downloaded":bytes,"total_bytes":bytes,"speed":0}),IO)?;
    let stage=portable_package::prepare_version(package.path(),bytes,&sha,&commit,&cancel,&lease).map_err(|_|INVALID)?;
    let _=package.retire_after_stage();
    let checked_at=if date.elapsed()>=Duration::from_secs(60){
        let now=release_check::check_machine(&package_root).map_err(|_|"update-network")?;
        if now["latestTag"]!=tag||now["latestCommit"]!=commit||now["portablePackage"]["sha256"]!=sha||
            now["portablePackage"]["bytes"].as_u64()!=Some(bytes)||now["canDownload"]!=true{return Err("update-release-changed")}
        Instant::now()
    }else{date};
        (stage,tag,commit,sha,bytes,checked_at)
    };
    let prepared_root=stage.executable().parent().and_then(Path::parent).ok_or(INVALID)?.to_path_buf();
    if layout::machine_protocol(&prepared_root)!=Some(1)||
        release_check::local_identity(&prepared_root).0.as_deref()!=Some(tag.trim_start_matches('v')){return Err("update-manual-setup-required")}
    if cancel.load(Ordering::Acquire){return Ok(())}
    machine_processes(root,Some(parent.pid()))?;
    phase.store(2,Ordering::Release);
    pipe.send(&json!({"phase":"ready","tag":tag,"commit":commit,"sha256":sha,
        "prepared_ms":date.elapsed().as_millis(),"checked_age_ms":checked_at.elapsed().as_millis()}),IO)?;
    loop {
        let command=pipe.recv(IO)?;
        if !exact_fields(&command,&["phase"]){return Err(INVALID)}
        let phase_name=command["phase"].as_str().ok_or(INVALID)?;
        if phase_name=="waiting"&&!diagnostic&&checked_at.elapsed()>=Duration::from_secs(35){
            let now=release_check::check_machine(&package_root).map_err(|_|"update-network")?;
            if now["latestTag"]!=tag||now["latestCommit"]!=commit||
                now["portablePackage"]["sha256"]!=sha||now["portablePackage"]["bytes"].as_u64()!=Some(bytes)||
                now["canDownload"]!=true{return Err("update-release-changed")}
            checked_at=Instant::now();
        }
        match phase_name{
            "waiting"=>{
                if cancel.load(Ordering::Acquire){return Ok(())}
                pipe.send(&json!({"phase":"waiting"}),IO)?;
            },
            "cancel"=>return Ok(()),
            "permit"=>{
                // Never start a network operation on the native UI's
                // final close authorization. Regular waiting heartbeats
                // proactively refresh the privileged offer.
                if !diagnostic&&checked_at.elapsed()>=Duration::from_secs(60){return Err("update-release-changed")}
                break
            },
            _=>return Err(INVALID)
        }
    }
    if !pipe.peer_alive()||!broker.alive()||!parent.alive(){return Err(INVALID)}
    machine_processes(root,Some(parent.pid()))?;
    // Only this pre-close acknowledgment allows the real application to
    // shut down. Fresh direct canonical authority and existing session
    // checks are complete; no network request will delay relaunch.
    pipe.send(&json!({"phase":"permit-accepted"}),IO)?;
    phase.store(3,Ordering::Release);
    // The old application closes itself after permit. Release only this
    // controller's shared gate; never kill or suspend the old process.
    drop(shared);
    parent.wait_exit(IO)?;
    machine_processes(root,None)?;
    let exclusive=layout::exclusive_gate(root).map_err(|_|"update-other-session-active")?;
    let install=layout::open_fast(true).map_err(|_|INVALID)?;
    let store=install.journal();
    if store.load().map_err(|_|INVALID)?.as_ref()!=Some(&baseline){return Err("update-release-changed")}
    let transaction=nonce()?;
    let mut pending=baseline.clone();
    pending.begin_machine(transaction.clone(),stage.version().clone(),MachineTrialOwner{
        broker_pid:broker.pid(),broker_created:broker.creation_time(),session:broker.session_id(),
        user_sid:broker.user_sid().to_owned(),child:None,
    }).map_err(|_|INVALID)?;
    stage.verify_for_launch().map_err(|_|INVALID)?;
    store.replace(Some(&baseline),&pending).map_err(|_|INVALID)?;
    let mut stage=Some(stage);
    let mut child=None;
    // The durable pending record plus the still-held writer lock refuses
    // ordinary launch while the exact originating supervisor opens the trial.
    drop(exclusive);
    let outcome=(||{
        pipe.send(&json!({"phase":"trial","transaction":transaction,"commit":commit}),IO)?;
        let started=pipe.recv(IO)?;
        if !exact_fields(&started,&["phase","transaction","pid"])||started["phase"]!="trial-started"||started["transaction"]!=transaction{return Err(INVALID)}
        let pid=started["pid"].as_u64().and_then(|v|u32::try_from(v).ok()).ok_or(INVALID)?;
        let expected=stage.as_ref().ok_or(INVALID)?.executable();
        child=Some(tx_child(broker,pid,&expected)?);
        let witness=child.as_ref().ok_or(INVALID)?;
        let prior=store.load().map_err(|_|INVALID)?.ok_or(INVALID)?;
        let mut bound=prior.clone();
        bound.bind_machine_child(&transaction,MachineTrialChild{pid,created:witness.creation_time()}).map_err(|_|INVALID)?;
        store.replace(Some(&prior),&bound).map_err(|_|INVALID)?;
        let ready=pipe.recv(IO)?;
        if !exact_fields(&ready,&["phase","transaction","pid","commit"])||ready["phase"]!="trial-ready"||ready["transaction"]!=transaction||
            ready["commit"]!=commit||ready["pid"]!=pid{return Err(INVALID)}
        let witness=child.as_ref().ok_or(INVALID)?;
        let now=tx_child(broker,pid,&expected)?;
        if !pipe.peer_alive()||!broker.alive()||!witness.alive()||now.creation_time()!=witness.creation_time(){return Err(INVALID)}
        machine_processes(root,Some(pid))?;
        stage.as_ref().ok_or(INVALID)?.verify_for_launch().map_err(|_|INVALID)?;
        let prepared=stage.take().ok_or(INVALID)?;
        let selection=prepared.version().clone();
        prepared.confirm(store,&transaction,&selection).map_err(|_|INVALID)?;
        // The journal is already durably committed. A registry display
        // repair failure cannot reject a successfully launched renderer.
        let _=display_version(tag.trim_start_matches('v'));
        pipe.send(&json!({"phase":"committed","transaction":transaction,"commit":commit}),IO)?;
        Ok(())
    })();
    if let Err(error)=outcome {
        // Never retire a trial whose exact process might still be alive.
        // On pipe loss retain its protected inventory for later exact
        // retirement. The previous committed journal entry remains active
        // unless its durable CAS already succeeded.
        if let Some(prepared)=stage.take(){prepared.preserve();}
        if let Ok(Some(mut state))=store.load(){
            if state.trial(&transaction).is_ok()&&child.as_ref().is_none_or(|v|!v.alive()){
                if machine_processes(root,None).is_ok(){
                    let prior=state.clone();
                    if state.abandon(&transaction).is_ok(){let _=store.replace(Some(&prior),&state);}
                }
            }
        }
        return Err(error)
    }
    Ok(())
}

#[cfg(test)]
mod maintenance_tests {
    use super::*;
    use std::{io::Write,os::windows::process::CommandExt,process::{Command,Stdio}};
    #[test]
    fn maintenance_refuses_live_exact_launcher_and_helper_only(){
        let root=std::env::temp_dir().join(format!("tsugi-maintenance-scan-{}",nonce().unwrap()));
        std::fs::create_dir(&root).unwrap();
        let other=root.join("other");std::fs::create_dir(&other).unwrap();
        let cmd=PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32").join("cmd.exe");
        for name in [LAUNCHER,layout::MACHINE_UPDATER] {
            let exact=root.join(name);std::fs::copy(&cmd,&exact).unwrap();
            let mut child=Command::new(&exact).args(["/d","/c","pause"]).creation_flags(0x0800_0000)
                .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
            assert_eq!(maintenance_processes(&root),Err("update-other-session-active"));
            assert!(maintenance_processes(&other).is_ok());
            assert!(machine_processes(&root,None).is_ok());
            if let Some(mut input)=child.stdin.take(){let _=input.write_all(b"\r\n");}
            assert!(child.wait().unwrap().success());
            assert!(maintenance_processes(&root).is_ok());
            std::fs::remove_file(exact).unwrap();
        }
        std::fs::remove_dir(other).unwrap();std::fs::remove_dir(root).unwrap();
    }
}
