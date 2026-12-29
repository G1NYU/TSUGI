//! Unelevated same-session machine-update supervisor. This process is
//! spawned by the real old application, persists through its normal close,
//! and is the only process that starts/restarts a renderer. The elevated
//! machine helper never opens a user profile or launches a UI process.
use aiostreams_desktop_core::portable_package::{machine_layout as layout,version_layout::LAUNCHER};
use crate::machine_ipc::{self,ElevatedProcess,Pipe,ProcessWitness};
use crate::machine_fixture::{Fixture,Mode};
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
fn reject_child(child:&mut Child)->bool{
    // EOF is the existing fail-closed renderer readiness handshake. The
    // renderer's explicit ForceClose path also works with close-to-tray.
    drop(child.stdin.take());
    let until=Instant::now()+Duration::from_secs(5);
    while matches!(child.try_wait(),Ok(None))&&Instant::now()<until{std::thread::sleep(Duration::from_millis(50))}
    // Never force-kill a renderer which may have opened its profile.
    // If graceful ForceClose fails, retain the exact rollback/candidate and
    // do not open another app against the still-running profile.
    matches!(child.try_wait(),Ok(Some(_)))
}
fn reopen(root:&Path)->Result<Child>{
    let canonical=layout::canonical_root().map_err(|_|INVALID)?;
    if !layout::same_path(root,&canonical){return Err(INVALID)}
    Command::new(canonical.join(LAUNCHER)).current_dir(root).spawn().map_err(|_|"update-launch-failed")
}
fn exited_cleanly(child:&mut Child,timeout:Duration)->bool{
    let until=Instant::now()+timeout;
    loop {
        match child.try_wait(){
            Ok(Some(status))=>return status.success(),
            Err(_)=>return false,
            Ok(None) if Instant::now()>=until=>return false,
            Ok(None)=>std::thread::sleep(Duration::from_millis(20)),
        }
    }
}
fn restore(root:&Path)->Result<()>{
    // Wait for this exact ordinary launcher to finish its real renderer
    // READY/ACK handshake. Never kill a launcher or its profile on timeout.
    let mut launcher=reopen(root)?;
    if exited_cleanly(&mut launcher,IO+Duration::from_secs(6)){Ok(())}
    else{Err("update-launch-failed")}
}

/// Ordinary machine stable launcher. Never opens a write journal or starts
/// an elevated renderer. Held gate prevents maintenance racing selection.
pub fn launch_active(root:&Path,args:&[OsString])->Result<i32>{
    let me=own_standard()?;
    let canonical=layout::canonical_root().map_err(|_|INVALID)?;
    if !layout::same_path(root,&canonical)||!layout::same_path(me.path(),&canonical.join(LAUNCHER)){return Err(INVALID)}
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
        // A user can close a visible ordinary window before LinksReady or
        // before ACK reaches its stdin. EOF can precede process termination.
        // Observe the exact child's own clean exit *before* sending rejection;
        // never mistake an induced ForceClose for a successful startup.
        if exited_cleanly(&mut child,Duration::from_secs(1)){return Ok(0)}
        reject_child(&mut child);return Err(error)
    }
    Ok(0)
}

/// Application lifetime gate, including direct launch after legacy Setup.
/// A candidate must match its exact protected pending trial and nonce;
/// ordinary launches select only the last committed version.
pub fn application_gate(root:&Path,trial_token:Option<&str>)->Result<File>{
    let me=own_standard()?;
    if !layout::same_path(root,&layout::canonical_root().map_err(|_|INVALID)?){return Err(INVALID)}
    let gate=layout::shared_gate(root).map_err(|_|"update-shutdown-blocked")?;
    let install=layout::open_fast(false).map_err(|_|INVALID)?;
    let state=install.journal().load().map_err(|_|INVALID)?.ok_or(INVALID)?;
    let live_trial=state.has_trial()&&layout::pending_writer(root).map_err(|_|INVALID)?;
    let actual=std::env::current_exe().map_err(|_|INVALID)?;
    if live_trial {
        let transaction=trial_token.ok_or("update-busy")?;
        // The nonce is public machine-state data, not a credential. Bind
        // the immutable exact originating broker and child process from
        // the protected journal, before opening the user's renderer/profile.
        let owner=state.machine_trial_owner(transaction).map_err(|_|"update-busy")?;
        let broker=ProcessWitness::open(owner.broker_pid)?;
        if !broker.alive()||!same_user(&me,&broker)||broker.creation_time()!=owner.broker_created||
            me.user_sid()!=owner.user_sid||me.session_id()!=owner.session||
            machine_ipc::actual_parent(me.pid())?!=broker.pid()||
            !layout::same_path(broker.path(),&root.join(LAUNCHER)){return Err(INVALID)}
        let until=Instant::now()+Duration::from_secs(3);
        loop {
            if !broker.alive()||!layout::pending_writer(root).map_err(|_|INVALID)?{return Err(INVALID)}
            if let Ok(Some(now))=install.journal().load(){
                let identity=now.machine_trial_owner(transaction).map_err(|_|INVALID)?;
                if identity.broker_pid!=broker.pid()||identity.broker_created!=broker.creation_time()||
                    identity.user_sid!=me.user_sid()||identity.session!=me.session_id(){return Err(INVALID)}
                if let Some(child)=identity.child.as_ref(){
                    if child.pid!=me.pid()||child.created!=me.creation_time(){return Err(INVALID)}
                    break
                }
            }
            if Instant::now()>=until{return Err(INVALID)}
            std::thread::sleep(Duration::from_millis(20));
        }
        let selection=install.trial_executable(transaction).map_err(|_|INVALID)?;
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
            Err(mpsc::RecvTimeoutError::Timeout)=>{
                pipe.send(&json!({"phase":"waiting"}),IO)?;
                let response=pipe.recv(IO)?;
                if response["phase"]!="waiting"{return Err(AUTH)}
            },
            Err(_)=>return Ok(false),
        }
    }
}

/// Normal mode arguments contain only the real originating parent PID.
/// No release URL/path, source digest or target executable arrives from
/// the renderer. The elevated helper independently admits the official ZIP.
pub fn supervise(root:&Path,parent_pid:u32,fixture:Option<Fixture>)->Result<i32>{
    if fixture.is_some()&&!crate::machine_fixture::enabled(){return Err(INVALID)}
    let broker=own_standard()?;
    let parent=ProcessWitness::open(parent_pid)?;
    if !same_user(&broker,&parent)||(fixture.is_none()&&machine_ipc::actual_parent(broker.pid())?!=parent_pid){return Err(INVALID)}
    let install=layout::open(false,false).map_err(|_|INVALID)?;
    if !layout::same_path(root,install.root())||
        !layout::same_path(broker.path(),&install.root().join(LAUNCHER)){return Err(INVALID)}
    let old=install.active_executable().map_err(|_|INVALID)?;
    if !layout::same_path(parent.path(),old.path())||!parent.alive(){return Err(INVALID)}
    drop(old);
    let token=nonce()?;
    let helper_path=install.root().join(layout::MACHINE_UPDATER);
    let helper=if fixture.is_some(){
        // Lab only: disposable admin host starts the exact protected helper
        // under a real elevated token in this same interactive session.
        // Never automate UAC secure-desktop credentials.
        emit(&json!({"phase":"fixture-authorize","broker_pid":broker.pid(),"parent_pid":parent_pid,"nonce":token}))?;
        let mut line=Vec::new();
        (&mut std::io::stdin().lock()).take(4097).read_until(b'\n',&mut line).map_err(|_|AUTH)?;
        if line.len()>4096||!line.ends_with(b"\n"){return Err(INVALID)}
        let report:Value=serde_json::from_slice(&line).map_err(|_|INVALID)?;
        if !report.as_object().is_some_and(|v|v.len()==1){return Err(INVALID)}
        let pid=report["helper_pid"].as_u64().and_then(|v|u32::try_from(v).ok()).ok_or(INVALID)?;
        ElevatedProcess::from_fixture(pid,&helper_path)?
    }else{ElevatedProcess::launch(&helper_path,broker.pid(),parent_pid,&token)?};
    let pipe=Pipe::connect(&token,&helper,Duration::from_secs(30))?;
    drop(install);
    supervise_connected(root,&parent,&helper,&pipe,fixture.as_ref().map(|v|v.mode))
}

fn supervise_connected(root:&Path,parent:&ProcessWitness,helper:&ElevatedProcess,pipe:&Pipe,fixture:Option<Mode>)->Result<i32>{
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
    let mut authorized_close=false;
    let result=(||{
        if !pipe.peer_alive()||!helper.alive(){return Err(AUTH)}
        pipe.send(&json!({"phase":"permit"}),IO)?;
        let permission=pipe.recv(IO)?;
        if permission["phase"]!="permit-accepted"{
            if permission["phase"]=="error"{let _=emit(&permission);}
            return Err(AUTH)
        }
        emit(&json!({"phase":"permit-accepted"}))?;
        authorized_close=true;
        let trial=pipe.recv(Duration::from_secs(60))?;
        if trial["phase"]!="trial"||trial["commit"]!=commit{return Err(INVALID)}
        let transaction=get_field(&trial,"transaction",32)?;
        if fixture==Some(Mode::PauseAfterTrial)&&crate::machine_fixture::enabled(){
            emit(&json!({"phase":"trial","transaction":transaction}))?;
            let mut permit=[0];
            if std::io::stdin().read_exact(&mut permit).is_err()||permit[0]!=1{return Err(AUTH)}
        }
        if !pipe.peer_alive()||!helper.alive(){return Err(AUTH)}
        if crate::platform::profile_in_use(&crate::installed_data_dir())?{return Err("update-shutdown-blocked")}
        let _gate=layout::shared_gate(root).map_err(|_|"update-shutdown-blocked")?;
        let install=layout::open_fast(false).map_err(|_|INVALID)?;
        let selection=install.trial_executable(transaction).map_err(|_|INVALID)?;
        let state=install.journal().load().map_err(|_|INVALID)?.ok_or(INVALID)?;
        let me=own_standard()?;
        let owner=state.machine_trial_owner(transaction).map_err(|_|INVALID)?;
        if owner.broker_pid!=me.pid()||owner.broker_created!=me.creation_time()||
            owner.session!=me.session_id()||owner.user_sid!=me.user_sid()||owner.child.is_some()||
            state.trial(transaction).map_err(|_|INVALID)?.commit()!=commit{return Err(INVALID)}
        let child=start_child(selection.path(),transaction,&[])?;
        let pid=child.id();
        trial_child=Some(child);
        drop(selection);drop(install);drop(_gate);
        let child=trial_child.as_mut().expect("trial child stored");
        pipe.send(&json!({"phase":"trial-started","transaction":transaction,"pid":pid}),IO)?;
        await_ready(child,transaction,&commit)?;
        if fixture==Some(Mode::FailChild)&&crate::machine_fixture::enabled(){
            std::thread::sleep(Duration::from_millis(350));
            return Err("update-launch-failed")
        }
        if !pipe.peer_alive()||!helper.alive(){return Err(AUTH)}
        pipe.send(&json!({"phase":"trial-ready","transaction":transaction,"pid":pid,"commit":commit}),IO)?;
        let ack=pipe.recv(IO)?;
        if ack["phase"]!="committed"||ack["transaction"]!=transaction||ack["commit"]!=commit{return Err(INVALID)}
        accept_child(child)?;
        Ok(())
    })();
    if let Err(error)=result{
        let candidate_exited=trial_child.as_mut().is_none_or(reject_child);
        let _=pipe.send(&json!({"phase":"trial-failed"}),Duration::from_secs(2));
        let _=helper.wait_exit(Duration::from_secs(35));
        if authorized_close&&candidate_exited&&parent.wait_exit(Duration::from_secs(30)).is_ok(){restore(root)?;}
        return Err(error)
    }
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ordinary_close_requires_actual_clean_child_exit(){
        let system=std::env::var_os("SystemRoot").expect("Windows system root");
        let cmd=PathBuf::from(system).join("System32").join("cmd.exe");
        let mut closed=Command::new(&cmd).args(["/d","/c","exit","0"]).creation_flags(NO_WINDOW).spawn().unwrap();
        assert!(exited_cleanly(&mut closed,Duration::from_secs(3)));
        let mut failed=Command::new(&cmd).args(["/d","/c","exit","7"]).creation_flags(NO_WINDOW).spawn().unwrap();
        assert!(!exited_cleanly(&mut failed,Duration::from_secs(3)));
        assert_eq!(failed.try_wait().unwrap().unwrap().code(),Some(7));
    }
}
