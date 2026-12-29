//! Unelevated same-session machine-update supervisor. This process is
//! spawned by the real old application, persists through its normal close,
//! and is the only process that starts/restarts a renderer. The elevated
//! machine helper never opens a user profile or launches a UI process.
use aiostreams_desktop_core::portable_package::{machine_layout as layout,version_layout::LAUNCHER};
use crate::machine_ipc::{self,ElevatedProcess,Pipe,ProcessWitness};
use serde_json::{json,Value};
use std::{ffi::OsString,fs::File,io::{Read,Write,BufReader,BufRead},
    os::windows::process::CommandExt,path::{Path,PathBuf},process::{Child,Command,Stdio},
    sync::mpsc,time::{Duration,Instant}};

type Result<T>=std::result::Result<T,&'static str>;
const AUTH:&str="update-authorization-unavailable";
const INVALID:&str="update-integrity";
const TRIAL_ENV:&str="TSUGI_VERSION_TRIAL_TOKEN";
const NO_WINDOW:u32=0x0800_0000;
const IO:Duration=Duration::from_secs(30);
fn nonce()->Result<String>{
    let mut b=[0u8;16];getrandom::fill(&mut b).map_err(|_|AUTH)?;
    Ok(b.iter().map(|b|format!("{b:02x}")).collect())
}
fn hex(v:&str,n:usize)->bool{v.len()==n&&v.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn emit(v:&Value)->Result<()>{
    let mut out=std::io::stdout().lock();
    writeln!(out,"{v}").and_then(|_|out.flush()).map_err(|_|AUTH)
}
fn same_user(one:&ProcessWitness,two:&ProcessWitness)->bool{
    one.medium()&&two.medium()&&one.user_sid()==two.user_sid()&&one.session_id()==two.session_id()
}
fn own_standard()->Result<ProcessWitness>{
    let p=ProcessWitness::current()?;
    if !p.medium(){return Err(AUTH)}
    Ok(p)
}
fn start_child(path:&Path,token:&str,args:&[OsString])->Result<Child>{
    Command::new(path).args(args).current_dir(path.parent().ok_or(INVALID)?)
        .env(TRIAL_ENV,token).creation_flags(NO_WINDOW)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_|"update-launch-failed")
}
fn await_ready(child:&mut Child,token:&str,commit:&str)->Result<()>{
    let stdout=child.stdout.take().ok_or(AUTH)?;
    let expected=format!("READY {token} {commit}");
    let (send,recv)=mpsc::channel();
    std::thread::Builder::new().name("tsugi-machine-renderer-ready".into()).spawn(move||{
        let mut line=Vec::new();
        let _=BufReader::new(stdout).take(160).read_until(b'\n',&mut line);
        let accepted=String::from_utf8_lossy(&line).trim_end_matches(['\r','\n'])==expected;
        let _=send.send(accepted);
    }).map_err(|_|AUTH)?;
    if recv.recv_timeout(IO).ok()==Some(true)&&matches!(child.try_wait(),Ok(None)){Ok(())}
    else{Err("update-launch-failed")}
}
fn accept_child(child:&mut Child)->Result<()>{
    child.stdin.take().ok_or(AUTH)?.write_all(&[1]).map_err(|_|"update-launch-failed")
}
fn reject_child(child:&mut Child){
    // EOF is the existing fail-closed renderer readiness handshake. The
    // renderer's explicit ForceClose path also works with close-to-tray.
    drop(child.stdin.take());
    let until=Instant::now()+Duration::from_secs(5);
    while matches!(child.try_wait(),Ok(None))&&Instant::now()<until{std::thread::sleep(Duration::from_millis(50))}
    // This is the exact personally spawned uncommitted candidate only;
    // never kill another session's app or the previous running app.
    if matches!(child.try_wait(),Ok(None)){let _=child.kill();let _=child.wait();}
}
fn reopen(root:&Path)->Result<()>{
    Command::new(root.join(LAUNCHER)).current_dir(root).spawn().map(|_|()).map_err(|_|"update-launch-failed")
}

/// Ordinary machine stable launcher. Never opens a write journal or starts
/// an elevated renderer. Held gate prevents maintenance racing selection.
pub fn launch_active(root:&Path,args:&[OsString])->Result<i32>{
    own_standard()?;
    if args.iter().all(|v|!v.to_string_lossy().starts_with("--"))&&crate::platform::profile_in_use(&crate::installed_data_dir())?{
        let requested=crate::args();
        if crate::platform::claim_instance(&crate::installed_data_dir(),requested.link.as_deref(),requested.music_file.as_deref()).is_none(){return Ok(0)}
    }
    let _gate=layout::shared_gate(root).map_err(|_|"update-shutdown-blocked")?;
    let install=layout::open(false,false).map_err(|_|INVALID)?;
    let state=install.journal().load().map_err(|_|INVALID)?.ok_or(INVALID)?;
    if state.has_trial()&&layout::pending_writer(root).map_err(|_|INVALID)?{return Err("update-busy")}
    let selected=install.active_executable().map_err(|_|INVALID)?;
    let token=nonce()?;
    let mut child=start_child(selected.path(),&token,args)?;
    if let Err(error)=await_ready(&mut child,&token,state.active().commit()).and_then(|_|accept_child(&mut child)){
        reject_child(&mut child);return Err(error)
    }
    Ok(0)
}

/// Application lifetime gate, including direct launch after legacy Setup.
/// A candidate must match its exact protected pending trial and nonce;
/// ordinary launches select only the last committed version.
pub fn application_gate(root:&Path,trial_token:Option<&str>)->Result<File>{
    own_standard()?;
    let gate=layout::shared_gate(root).map_err(|_|"update-shutdown-blocked")?;
    let install=layout::open_fast(false).map_err(|_|INVALID)?;
    let state=install.journal().load().map_err(|_|INVALID)?.ok_or(INVALID)?;
    let live_trial=state.has_trial()&&layout::pending_writer(root).map_err(|_|INVALID)?;
    let actual=std::env::current_exe().map_err(|_|INVALID)?;
    if live_trial {
        let selection=install.trial_executable(trial_token.ok_or("update-busy")?).map_err(|_|"update-busy")?;
        if !layout::same_path(&actual,selection.path()){return Err(INVALID)}
        return Ok(gate)
    }
    let selection=install.active_executable().map_err(|_|INVALID)?;
    if !layout::same_path(&actual,selection.path()){
        drop(selection);drop(install);drop(gate);
        reopen(root)?;
        std::process::exit(0)
    }
    Ok(gate)
}

fn get_field<'a>(v:&'a Value,key:&str,n:usize)->Result<&'a str>{
    v[key].as_str().filter(|s|hex(s,n)).ok_or(INVALID)
}

/// User-permit wait does not block the protected helper's cancellation
/// channel. EOF from the real old app means no install authorization.
fn wait_permit(pipe:&Pipe)->Result<bool>{
    let (send,recv)=mpsc::channel();
    std::thread::Builder::new().name("tsugi-machine-permit".into()).spawn(move||{
        let mut byte=[0];
        let permitted=std::io::stdin().read_exact(&mut byte).is_ok()&&byte[0]==1;
        let _=send.send(permitted);
    }).map_err(|_|AUTH)?;
    loop {
        match recv.recv_timeout(Duration::from_secs(10)){
            Ok(permit)=>return Ok(permit),
            Err(mpsc::RecvTimeoutError::Timeout)=>pipe.send(&json!({"phase":"waiting"}),IO)?,
            Err(_)=>return Ok(false),
        }
    }
}

/// Normal mode arguments contain only the real originating parent PID.
/// No release URL/path, source digest or target executable arrives from
/// the renderer. The elevated helper independently admits the official ZIP.
pub fn supervise(root:&Path,parent_pid:u32)->Result<i32>{
    let broker=own_standard()?;
    let parent=ProcessWitness::open(parent_pid)?;
    if !same_user(&broker,&parent)||machine_ipc::actual_parent(broker.pid())?!=parent_pid{return Err(INVALID)}
    let install=layout::open(false,false).map_err(|_|INVALID)?;
    let old=install.active_executable().map_err(|_|INVALID)?;
    if !layout::same_path(parent.path(),old.path())||!parent.alive(){return Err(INVALID)}
    drop(old);
    let token=nonce()?;
    let helper=ElevatedProcess::launch(&root.join(layout::MACHINE_UPDATER),broker.pid(),parent_pid,&token)?;
    let pipe=Pipe::connect(&token,&helper,Duration::from_secs(30))?;
    drop(install);
    supervise_connected(root,&parent,&helper,&pipe)
}

fn supervise_connected(root:&Path,parent:&ProcessWitness,helper:&ElevatedProcess,pipe:&Pipe)->Result<i32>{
    // Progress is forwarded to the real app. That app validates the exact
    // release tag, membership digest, phase order and byte totals itself.
    let ready=loop{
        let row=pipe.recv(Duration::from_secs(120))?;
        match row["phase"].as_str(){
            Some("downloading"|"verifying-hash"|"verifying-stage")=>emit(&row)?,
            Some("ready")=>{emit(&row)?;break row;},
            Some("error")=>{emit(&row)?;return Err(AUTH)},
            _=>return Err(INVALID)
        }
    };
    let commit=get_field(&ready,"commit",40)?.to_owned();
    if !wait_permit(pipe)?{
        let _=pipe.send(&json!({"phase":"cancel"}),IO);
        let _=helper.wait_exit(Duration::from_secs(60));return Ok(0)
    }
    // From here the actual app has authorized normal closure; no script or
    // privileged process kills the old app. It may close asynchronously.
    let mut trial_child=None;
    let result=(||{
        if !pipe.peer_alive()||!helper.alive(){return Err(AUTH)}
        pipe.send(&json!({"phase":"permit"}),IO)?;
        let trial=pipe.recv(Duration::from_secs(60))?;
        if trial["phase"]!="trial"||trial["commit"]!=commit{return Err(INVALID)}
        let transaction=get_field(&trial,"transaction",32)?;
        if !pipe.peer_alive()||!helper.alive(){return Err(AUTH)}
        if crate::platform::profile_in_use(&crate::installed_data_dir())?{return Err("update-shutdown-blocked")}
        let _gate=layout::shared_gate(root).map_err(|_|"update-shutdown-blocked")?;
        let install=layout::open_fast(false).map_err(|_|INVALID)?;
        let selection=install.trial_executable(transaction).map_err(|_|INVALID)?;
        let state=install.journal().load().map_err(|_|INVALID)?.ok_or(INVALID)?;
        if state.trial(transaction).map_err(|_|INVALID)?.commit()!=commit{return Err(INVALID)}
        let child=start_child(selection.path(),transaction,&[])?;
        let pid=child.id();
        trial_child=Some(child);
        drop(selection);drop(install);drop(_gate);
        let child=trial_child.as_mut().expect("trial child stored");
        pipe.send(&json!({"phase":"trial-started","transaction":transaction,"pid":pid}),IO)?;
        await_ready(child,transaction,&commit)?;
        if !pipe.peer_alive()||!helper.alive(){return Err(AUTH)}
        pipe.send(&json!({"phase":"trial-ready","transaction":transaction,"pid":pid,"commit":commit}),IO)?;
        let ack=pipe.recv(IO)?;
        if ack["phase"]!="committed"||ack["transaction"]!=transaction||ack["commit"]!=commit{return Err(INVALID)}
        accept_child(child)?;
        Ok(())
    })();
    if let Err(error)=result{
        if let Some(child)=trial_child.as_mut(){reject_child(child)}
        let _=pipe.send(&json!({"phase":"trial-failed"}),Duration::from_secs(2));
        let _=helper.wait_exit(Duration::from_secs(35));
        if parent.wait_exit(Duration::from_secs(30)).is_ok(){let _=reopen(root);}
        return Err(error)
    }
    Ok(0)
}
