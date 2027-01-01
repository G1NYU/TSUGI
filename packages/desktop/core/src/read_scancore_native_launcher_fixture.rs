// Included ONLY in ignored Windows test with both native-reader and
// native-reader-contained-fixture. Standard disposable GitHub runner account.
// No production runtime constructor or registry mint; only the pinned authored
// fixture identity can construct the private expected witness.
use crate::{read_native_host_transport::ChildControl,
    read_runtime::private_storage::CurrentUser,
    read_scancore_parent::relay::fixture::{self,FixtureContext,PACKAGE,SOURCE,BASE},
    read_source_broker::ActorBinding};
use super::super::super::{HeldBundle,ObservedFactory,InventoryRow,verify_observation};
use std::{collections::BTreeMap,fs::{self,OpenOptions},io::{Read,Seek},os::windows::fs::OpenOptionsExt,
    sync::{Arc,Mutex,mpsc},thread,time::{Duration,Instant}};
const RUNTIME:&str="9b5e33eb11c39f3e5831608028db8b52d347605ccf4b6063df956e48ba64513e";
const JAR_SHA:&str="79df49719f31f9b169fdec0eb4274f97a7c677ebf2dccfcd17bb67ec8c50f9e3";
const SIGNER:&str="82d881788ea621398be340778e20e8fc62d8ed2042033d1d314332b32e4c55f7";
const JAR_SIZE:u64=7494;
const PROBE_SHA:&str="78deda4192dab873d268b8bd2131d7079f3fcce1348dcfef3805606875c52d31";
const PROBE_SIGNER:&str="9c886076586a0910143cab5c7d56473b3315568836a6fbd18eb147ec6bded059";
const PROBE_SIZE:u64=4114;
const PROBE_PACKAGE:&str="com.tsugi.fixture.rawsocket";
const PROBE_SOURCE:i64=967003066682630365;
const PROBE_CLASS:&str="com.tsugi.fixture.rawsocket.RawSocketProbe";

fn qa_root()->PathBuf{
    let root=PathBuf::from(std::env::var_os("TSUGI_SCANCORE_NATIVE_QA_ROOT").expect("explicit disposable fixture root"));
    let leaf=root.file_name().and_then(|v|v.to_str()).expect("exact fixture root");
    let id=leaf.strip_prefix("TSUGI-QA-").expect("exact hosted QA root");
    assert!(root.is_absolute()&&root.parent().is_some_and(|p|p.parent().is_none())&&id.len()==32&&id.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')));
    assert!(root.join("worker-temp").is_dir()&&root.join("worker-evidence").is_dir());
    root
}
fn pinned(path:&Path)->File{
    use std::os::windows::fs::MetadataExt;
    let f=OpenOptions::new().read(true).share_mode(1).custom_flags(0x00200000).open(path).unwrap();
    let m=f.metadata().unwrap();assert!(m.is_file()&&m.file_attributes()&0x400==0);f
}
fn fixture_registry(jar:&Path)->RegistryExpected{
    // Fixed independently signed authored JAR; no DB writes, generic registry
    // grant or source selected by renderer. C++ additionally proves FileId,
    // single link and SHA from actual original handle vs published stage.
    let f=pinned(jar);
    let r=RegistryExpected{repo:"https://fixture.example.com/index.pb".into(),package:PACKAGE.into(),
        signer:super::super::super::digest(SIGNER).unwrap(),jar_sha:super::super::super::digest(JAR_SHA).unwrap(),
        jar_size:JAR_SIZE,version:"1.7.1".into(),code:1,entrypoint:"com.tsugi.fixture.scancore.TestSource".into(),
        launch_generation:"a".repeat(32),source:SOURCE,
        sources:BTreeMap::from([(SOURCE.to_string(),("en".into(),BASE.into()))]),jar:f};
    r.validate().unwrap();r
}
fn hostile_registry(jar:&Path)->RegistryExpected{
    let r=RegistryExpected{repo:"https://fixture.example.com/index.pb".into(),package:PROBE_PACKAGE.into(),
        signer:super::super::super::digest(PROBE_SIGNER).unwrap(),jar_sha:super::super::super::digest(PROBE_SHA).unwrap(),
        jar_size:PROBE_SIZE,version:"1.7.1".into(),code:1,entrypoint:PROBE_CLASS.into(),
        launch_generation:"b".repeat(32),source:PROBE_SOURCE,
        sources:BTreeMap::from([(PROBE_SOURCE.to_string(),("en".into(),BASE.into()))]),jar:pinned(jar)};
    r.validate().unwrap();r
}
fn fixture_bundle(runtime:&HeldScancoreRuntime,owned:&Path)->HeldBundle{
    let root=owned.join(generation_name(&runtime.manifest_sha));
    let m=runtime._manifest.classpath.len();assert_eq!(m,62);
    let mut files=BTreeMap::new();
    for row in &runtime._manifest.files{assert!(files.insert(row.path.clone(),pinned(&root.join(&row.path))).is_none());}
    // Authored-only observation uses exact held published runtime files; C++
    // SharedPublicRuntime independently holds all ancestors/ACL/byte pins.
    HeldBundle::authored(pinned(&root.join("manifest.json")),runtime.manifest_sha,files).unwrap()
}
fn observe(bundle:&HeldBundle,registry:&RegistryExpected,binding:&ActorBinding,version:&str,rows:&serde_json::Value)->Result<crate::read_scancore_parent::ScancoreRuntimeAdmission>{
    let rows=rows.as_array().filter(|v|v.len()==1).ok_or(INVALID)?;
    let mut inventory=Vec::new();
    for row in rows{
        let id=row["id"].as_str().ok_or(INVALID)?.to_owned();
        let lang=row["lang"].as_str().ok_or(INVALID)?.to_owned();
        let base_url=row["baseUrl"].as_str().ok_or(INVALID)?.to_owned();
        inventory.push(InventoryRow{id,lang,base_url});
    }
    let observed=ObservedFactory{runtime_sha:bundle.manifest_sha,host_version:version.into(),binding:binding.clone(),
        launch_generation:registry.launch_generation.clone(),package:registry.package.clone(),signer:registry.signer,
        jar_size:registry.jar_size,version:registry.version.clone(),code:registry.code,entrypoint:registry.entrypoint.clone(),
        jar:registry.jar.try_clone().map_err(|_|INVALID)?,inventory};
    verify_observation(bundle,registry,&observed)
}
fn drain(mut stderr:File)->thread::JoinHandle<()>{
    thread::spawn(move||{let mut b=[0u8;4096];while let Ok(n)=stderr.read(&mut b){if n==0{break}}})
}
#[test]
#[ignore="explicit disposable standard-account authored Scancore launcher acceptance only"]
fn scancore_native_launcher_actual_signed_worker(){
    let root=qa_root();let user=CurrentUser::get().unwrap();
    let owned_parent=root.join("worker-temp").join("scancore-native-owned");
    assert!(user.create_root(&owned_parent).unwrap());user.verify(&owned_parent,true).unwrap();
    let owned=owned_parent.join("reader-scancore-runtime");let sources=owned_parent.join("reader-scancore-sources");
    for p in [&owned,&sources]{assert!(user.create_root(p).unwrap());user.verify(p,true).unwrap();}
    let package_root=root.join("reader-scancore-runtime");
    let jar=root.join("scancore-fixture").join(format!("{JAR_SHA}.jar"));
    let runtime=HeldScancoreRuntime::prepare_authored(&package_root,&owned,&sources,super::super::super::digest(RUNTIME).unwrap()).unwrap();
    let bundle=fixture_bundle(&runtime,&owned);let registry=fixture_registry(&jar);
    let stop=Arc::new(AtomicBool::new(false));
    let pending=runtime.clone().launch_registry(registry,&jar,&stop).unwrap();
    let PendingScancoreChild{child,pipes,staged_jar,registry}=pending;
    assert_ne!(staged_jar,jar);assert!(staged_jar.starts_with(&sources));
    let binding=ActorBinding{source:SOURCE,package_sha256:registry.jar_sha,generation:1};
    let witness_binding=binding.clone();
    let deadline=Arc::new(Mutex::new(Instant::now()+Duration::from_secs(15)));
    let ctx=FixtureContext{binding,staged_jar:staged_jar.to_str().unwrap().into(),signer:SIGNER.into(),
        evidence:root.join("worker-evidence"),stop:stop.clone(),deadline:deadline.clone()};
    let TransferredPipes{input,output,errors}=pipes;let stderr=drain(errors);
    let(tx,rx)=mpsc::sync_channel(1);
    // Actual parent factory verification uses retained exact C++ runtime
    // lifetime in child owner, exact registry-held original file and actual
    // worker inventory. All other fields below are parent-known pinned facts.
    let worker=thread::spawn(move||{
        let result=fixture::run_fixture(ctx,input,output,|version,rows|{
            observe(&bundle,&registry,&witness_binding,version,rows)
        });
        let _=tx.send(result);
    });
    let overall=Instant::now()+Duration::from_secs(60);
    let result=loop{
        if Instant::now()>=overall||deadline.lock().map_or(true,|d|Instant::now()>=*d){break Err(INVALID)}
        match rx.recv_timeout(Duration::from_millis(20)){
            Ok(r)=>break r,Err(mpsc::RecvTimeoutError::Disconnected)=>break Err(INVALID),
            Err(mpsc::RecvTimeoutError::Timeout)=>{}, // clean shutdown may exit just before worker receipt
        }
    };
    if result.is_err(){
        stop.store(true,Ordering::Release);
        // Existing exact C++ Job cancel kills child and unblocks pipes. Never
        // join a potentially still-blocked thread if Job reap failed; refuse
        // further work and let disposable CI VM remain intact.
        assert!(child.cancel(),"{UNREAPED}");
        let _=worker.join();let _=stderr.join();panic!("authored native relay refused");
    }
    if !child.close(){
        stop.store(true,Ordering::Release);assert!(child.cancel(),"{UNREAPED}");
        let _=worker.join();let _=stderr.join();panic!("exact child clean exit0/Job0 not proved");
    }
    assert!(worker.join().is_ok()&&stderr.join().is_ok());
    assert_eq!(result.unwrap(),(13,10));
    assert!(child.fixture_no_loopback_exemption());
    drop(child); // native owner frees before held runtime Rc can drop
    runtime.verify_retained().unwrap();
    println!("ACTUAL_WINDOWS_NATIVE_SCANCORE_LAUNCH_RELAY_GREEN images=4 outer=13 ask=10 child_exit=0");
    // Second exact disposable process only after confirmed clean Job0.
    // No command is sent: stdout is blocked waiting for a worker response.
    // Cancel via actual C++ owned Job and prove the read unblocks and reap.
    let pending=runtime.clone().launch_registry(fixture_registry(&jar),&jar,&stop).unwrap();
    let PendingScancoreChild{child,pipes,..}=pending;
    let TransferredPipes{input,mut output,errors}=pipes;let stderr=drain(errors);
    let(tx,rx)=mpsc::sync_channel(1);
    let blocked=thread::spawn(move||{let mut b=[0u8;1];let r=output.read(&mut b);let _=tx.send(r);});
    assert!(matches!(rx.recv_timeout(Duration::from_millis(300)),Err(mpsc::RecvTimeoutError::Timeout)));
    assert!(child.cancel(),"{UNREAPED}");
    match rx.recv_timeout(Duration::from_secs(3)).unwrap(){
        Ok(0)=>{},Err(e) if matches!(e.raw_os_error(),Some(109|232))=>{},_=>panic!("blocked pipe did not close on exact Job cancel"),
    }
    drop(input);assert!(blocked.join().is_ok()&&stderr.join().is_ok()&&!child.alive());
    assert!(child.fixture_no_loopback_exemption());
    drop(child);runtime.verify_retained().unwrap();
    println!("ACTUAL_WINDOWS_NATIVE_SCANCORE_BLOCKED_PIPE_CANCEL_JOB0_GREEN");
    // A third actual native child, separate signed source and scope, uses the
    // same held runtime and fixed MainKt. No broker route grants this source.
    // It may only produce the exact raw socket denial result; an independent
    // elevated parent-owned live listener checks no connection was accepted.
    let probe_jar=root.join("scancore-fixture").join(format!("{PROBE_SHA}.jar"));
    let bundle=fixture_bundle(&runtime,&owned);
    let pending=runtime.clone().launch_registry(hostile_registry(&probe_jar),&probe_jar,&stop).unwrap();
    let PendingScancoreChild{child,pipes,staged_jar,registry}=pending;
    assert_ne!(staged_jar,probe_jar);assert!(staged_jar.starts_with(&sources));
    let binding=ActorBinding{source:PROBE_SOURCE,package_sha256:registry.jar_sha,generation:2};
    let witness_binding=binding.clone();
    let deadline=Arc::new(Mutex::new(Instant::now()+Duration::from_secs(15)));
    let ctx=FixtureContext{binding,staged_jar:staged_jar.to_str().unwrap().into(),signer:PROBE_SIGNER.into(),
        evidence:root.join("worker-evidence"),stop:stop.clone(),deadline:deadline.clone()};
    let TransferredPipes{input,output,errors}=pipes;let stderr=drain(errors);
    let(tx,rx)=mpsc::sync_channel(1);
    let worker=thread::spawn(move||{
        let result=fixture::run_hostile_probe(ctx,input,output,PROBE_PACKAGE,PROBE_SOURCE,|version,rows|observe(&bundle,&registry,&witness_binding,version,rows));
        let _=tx.send(result);
    });
    let overall=Instant::now()+Duration::from_secs(30);
    let result=loop{
        if Instant::now()>=overall||deadline.lock().map_or(true,|d|Instant::now()>=*d){break Err(INVALID)}
        match rx.recv_timeout(Duration::from_millis(20)){
            Ok(r)=>break r,Err(mpsc::RecvTimeoutError::Disconnected)=>break Err(INVALID),Err(mpsc::RecvTimeoutError::Timeout)=>{},
        }
    };
    if result.is_err(){stop.store(true,Ordering::Release);assert!(child.cancel(),"{UNREAPED}");let _=worker.join();let _=stderr.join();panic!("authored raw socket probe refused")}
    if !child.close(){stop.store(true,Ordering::Release);assert!(child.cancel(),"{UNREAPED}");let _=worker.join();let _=stderr.join();panic!("raw socket probe Job0 not proved")}
    assert!(worker.join().is_ok()&&stderr.join().is_ok());let (outer,asks,outcome)=result.unwrap();assert_eq!((outer,asks),(4,0));
    assert!(child.fixture_no_loopback_exemption());
    drop(child);runtime.verify_retained().unwrap();
    // Source result only; truthful no-direct-connection proof is additionally
    // mandatory in the separate elevated parent listener acceptance.
    println!("ACTUAL_WINDOWS_NATIVE_SCANCORE_HOSTILE_SOCKET_NO_CONNECTION_JOB0_GREEN outcome={outcome}");

}

include!("read_scancore_peppercarrot_launcher_fixture.rs");
