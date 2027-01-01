//! Disposable local package acceptance, compiled against the unchanged public 1.1.13 core.
//! No public updater metadata, network, fixture compile flag, elevation or production override.
//! The existing real renderer READY handshake and old native stage/journal implementation
//! are exercised using the exact freshly verified private candidate archive.
#[cfg(windows)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    use aiostreams_desktop_core::portable_package::{prepare_version,version_layout::VersionedInstallation};
    use std::{io::{Read,Write,BufRead,BufReader},path::PathBuf,process::{Command,Stdio},sync::atomic::AtomicBool,time::{Duration,Instant}};
    let args:Vec<_>=std::env::args_os().skip(1).collect();
    let [root,zip,bytes,digest,commit,mode]=args.as_slice() else {return Err("expected root ZIP bytes SHA commit cancel|reject|commit".into())};
    if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true") || std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted") {return Err("disposable runner only".into())}
    let root=PathBuf::from(root).canonicalize()?;
    let temp=PathBuf::from(std::env::var_os("RUNNER_TEMP").ok_or("missing worker temp")?).canonicalize()?;
    if !root.starts_with(&temp) || root==temp || root.file_name().and_then(|v|v.to_str())!=Some("Custom TSUGI folder") {return Err("unreviewed install root".into())}
    let digest=digest.to_str().ok_or("bad digest")?;let commit=commit.to_str().ok_or("bad commit")?;
    let bytes=bytes.to_str().ok_or("bad length")?.parse::<u64>()?;
    let mode=mode.to_str().ok_or("bad mode")?;
    if !matches!(mode,"cancel"|"reject"|"commit") {return Err("bad mode".into())}
    let hex=|s:&str,n:usize|s.len()==n && s.bytes().all(|c|c.is_ascii_digit()||matches!(c,b'a'..=b'f'));
    if !hex(digest,64)||!hex(commit,40) {return Err("invalid pin".into())}
    let old="cae1d31e1a1321c03dc109e8d0db364d9d294e97";
    let installed=VersionedInstallation::open(&root)?;
    let baseline=installed.journal().load()?.ok_or("missing baseline")?;
    if baseline.active().commit()!=old || baseline.previous().is_some() || baseline.has_trial() {return Err("not fresh exact predecessor".into())}
    let old_app=installed.active_executable()?;
    if old_app.path()!=root.join("current").join("Tsugi.exe") {return Err("unexpected predecessor path".into())}
    let lease=installed.journal().preparation_lease()?;
    drop(old_app);drop(installed);
    let cancel=AtomicBool::new(false);
    let prepared=prepare_version(&PathBuf::from(zip),bytes,digest,commit,&cancel,&lease)?;
    prepared.verify_for_launch()?;
    let candidate=prepared.executable();
    let stage=candidate.parent().ok_or("missing current")?.parent().ok_or("missing stage")?.to_owned();
    println!("{}",serde_json::json!({"state":"staged","commit":commit,"path":candidate,"package_sha256":digest}));std::io::stdout().flush()?;
    let mut permit=[0u8];
    // Controller harness is test-only; the supervising standard-account worker
    // verifies old exact visible HWND and graceful process exit before permit.
    let allowed=std::io::stdin().read_exact(&mut permit).is_ok() && permit[0]==1;
    if mode=="cancel" {
        if allowed{return Err("cancel fixture received permit".into())}
        drop(prepared);
        if stage.exists(){return Err("cancel left candidate stage".into())}
        let installed=VersionedInstallation::open(&root)?;
        if installed.journal().load()?.as_ref()!=Some(&baseline){return Err("cancel altered journal".into())}
        println!("{}",serde_json::json!({"state":"cancelled","active":old}));return Ok(())
    }
    if !allowed {return Err("no private local permit".into())}
    let started=Instant::now();
    let installed=VersionedInstallation::open(&root)?;
    let store=installed.journal();
    if store.load()?.as_ref()!=Some(&baseline){return Err("journal changed during private preparation".into())}
    let mut nonce=[0u8;16];getrandom::fill(&mut nonce).map_err(|_|"nonce unavailable")?;
    let transaction:String=nonce.iter().map(|b|format!("{b:02x}")).collect();
    let target=prepared.version().clone();
    let mut pending=baseline.clone();pending.begin(transaction.clone(),target.clone())?;
    store.replace(Some(&baseline),&pending)?;
    // The existing public *current-user* controller selects directly from
    // PreparedVersion after authenticating the exact pending journal. The
    // separate trial_executable() API is machine-scope only.
    let pending_checked=store.load()?.ok_or("missing pending trial journal")?;
    if pending_checked!=pending || pending_checked.trial(&transaction)?!=&target
        || installed.active_executable()?.path()!=root.join("current").join("Tsugi.exe") {
        store.replace(Some(&pending),&baseline)?;return Err("unexpected exact pending user trial".into())
    }
    if let Err(e)=prepared.verify_for_launch(){store.replace(Some(&pending),&baseline)?;return Err(e.into())}
    let mut child=match Command::new(&candidate).current_dir(candidate.parent().ok_or("missing cwd")?)
        .env("TSUGI_VERSION_TRIAL_TOKEN",&transaction).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() {
        Ok(v)=>v,Err(e)=>{store.replace(Some(&pending),&baseline)?;return Err(e.into())}
    };
    let stdout=child.stdout.take().ok_or("missing trial pipe")?;
    let exact=format!("READY {transaction} {commit}");
    let(tx,rx)=std::sync::mpsc::channel();
    std::thread::spawn(move||{let mut line=Vec::new();let _=BufReader::new(stdout).take(160).read_until(b'\n',&mut line);let _=tx.send(String::from_utf8_lossy(&line).trim_end_matches(['\r','\n'])==exact);});
    let ready=matches!(rx.recv_timeout(Duration::from_secs(30)),Ok(true)) && matches!(child.try_wait(),Ok(None));
    let ready_ms=started.elapsed().as_millis();
    if !ready || mode=="reject" {
        // Withhold permit and observe actual normal candidate exit; never kill.
        drop(child.stdin.take());let deadline=Instant::now()+Duration::from_secs(30);
        loop{match child.try_wait(){Ok(Some(_))=>break,Ok(None) if Instant::now()<deadline=>std::thread::sleep(Duration::from_millis(50)),_=>{prepared.preserve();return Err("owned trial still live; no rollback mutation or competing launch".into())}}}
        let mut abandoned=pending.clone();abandoned.abandon(&transaction)?;
        store.replace(Some(&pending),&abandoned)?;
        drop(prepared);
        if stage.exists() || store.load()?.as_ref()!=Some(&baseline){return Err("rollback did not restore old exact journal".into())}
        println!("{}",serde_json::json!({"state":"rolled-back","actual_renderer_ready":ready,"ready_ms":ready_ms,"active":old}));
        if !ready{return Err("actual candidate renderer readiness missing".into())}
        return Ok(())
    }
    prepared.confirm(store,&transaction,&target)?;
    let committed=store.load()?.ok_or("missing committed journal")?;
    if committed.active()!=&target||committed.previous()!=Some(baseline.active())||committed.has_trial(){return Err("exact commit witness absent".into())}
    child.stdin.take().ok_or("missing permit pipe")?.write_all(&[1])?;
    println!("{}",serde_json::json!({"state":"committed","actual_renderer_ready":true,"ready_ms":ready_ms,"commit":commit,"pid":child.id(),"path":candidate}));
    Ok(())
}
#[cfg(not(windows))]
fn main() { panic!("Windows disposable hosted runner only"); }
