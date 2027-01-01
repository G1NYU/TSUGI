// Included only in actual native authored launcher module's test scope.
// This ignored test requires the separately approved live standard-account
// wrapper. No arbitrary source URL, parent sandbox exemption or production mint.
use crate::read_scancore_parent::{factory::peppercarrot_qa as pepper_factory,relay::peppercarrot_qa as pepper_relay};
fn pepper_registry(jar:&Path)->RegistryExpected{
    use pepper_factory as p;
    let r=RegistryExpected{repo:p::REPO.into(),package:p::PACKAGE.into(),signer:super::super::super::digest(p::SIGNER).unwrap(),
        jar_sha:super::super::super::digest(p::JAR_SHA).unwrap(),jar_size:p::JAR_SIZE,version:"1.6.2".into(),code:106002,
        entrypoint:p::ENTRY.into(),launch_generation:"c".repeat(32),source:p::SOURCE,
        sources:BTreeMap::from([(p::SOURCE.to_string(),("all".into(),p::BASE.into()))]),jar:pinned(jar)};
    r.validate().unwrap();r
}
fn pepper_observe(bundle:&HeldBundle,registry:&RegistryExpected,binding:&ActorBinding,version:&str,rows:&serde_json::Value)->Result<pepper_factory::PepperAuthority>{
    let rows=rows.as_array().filter(|v|v.len()==1).ok_or(INVALID)?;let row=&rows[0];
    let inventory=vec![InventoryRow{id:row["id"].as_str().ok_or(INVALID)?.into(),lang:row["lang"].as_str().ok_or(INVALID)?.into(),base_url:row["baseUrl"].as_str().ok_or(INVALID)?.into()}];
    let observed=ObservedFactory{runtime_sha:bundle.manifest_sha,host_version:version.into(),binding:binding.clone(),launch_generation:registry.launch_generation.clone(),
        package:registry.package.clone(),signer:registry.signer,jar_size:registry.jar_size,version:registry.version.clone(),code:registry.code,
        entrypoint:registry.entrypoint.clone(),jar:registry.jar.try_clone().map_err(|_|INVALID)?,inventory};
    pepper_factory::mint_verified(bundle,registry,&observed)
}
#[test]
#[ignore="requires separately approved hosted live official Pepper&Carrot only, never ordinary native fixture"]
fn scancore_native_launcher_actual_peppercarrot_live(){
    use pepper_factory as p;
    assert_eq!(std::env::var("TSUGI_SCANCORE_PEPPER_LIVE_QA").as_deref(),Ok("approved-official-peppercarrot-v1"));
    let root=qa_root();let user=CurrentUser::get().unwrap();let owned_parent=root.join("worker-temp").join("scancore-native-owned");
    assert!(user.create_root(&owned_parent).unwrap());user.verify(&owned_parent,true).unwrap();
    let owned=owned_parent.join("reader-scancore-runtime");let sources=owned_parent.join("reader-scancore-sources");
    for v in [&owned,&sources]{assert!(user.create_root(v).unwrap());user.verify(v,true).unwrap();}
    let package_root=root.join("reader-scancore-runtime");let jar=root.join("scancore-fixture").join(format!("{}.jar",p::JAR_SHA));
    let runtime=HeldScancoreRuntime::prepare_authored(&package_root,&owned,&sources,super::super::super::digest(p::RUNTIME).unwrap()).unwrap();
    let bundle=fixture_bundle(&runtime,&owned);let stop=Arc::new(AtomicBool::new(false));
    let pending=runtime.clone().launch_registry(pepper_registry(&jar),&jar,&stop).unwrap();
    let PendingScancoreChild{child,pipes,staged_jar,registry}=pending;
    assert_ne!(staged_jar,jar);assert!(staged_jar.starts_with(&sources));
    let binding=ActorBinding{source:p::SOURCE,package_sha256:registry.jar_sha,generation:1};let witness_binding=binding.clone();
    let deadline=Arc::new(Mutex::new(Instant::now()+Duration::from_secs(20)));
    let ctx=pepper_relay::LiveContext{binding,staged_jar:staged_jar.to_str().unwrap().into(),signer:p::SIGNER.into(),evidence:root.join("worker-evidence"),stop:stop.clone(),deadline:deadline.clone()};
    let TransferredPipes{input,output,errors}=pipes;let stderr=drain(errors);let(tx,rx)=mpsc::sync_channel(1);
    let worker=thread::spawn(move||{let result=pepper_relay::run_live(ctx,input,output,|version,rows|pepper_observe(&bundle,&registry,&witness_binding,version,rows));let _=tx.send(result);});
    let overall=Instant::now()+Duration::from_secs(240);
    let result=loop{if Instant::now()>=overall||deadline.lock().map_or(true,|d|Instant::now()>=*d){break Err(INVALID)}
        match rx.recv_timeout(Duration::from_millis(20)){Ok(r)=>break r,Err(mpsc::RecvTimeoutError::Disconnected)=>break Err(INVALID),Err(mpsc::RecvTimeoutError::Timeout)=>{},}};
    if result.is_err(){stop.store(true,Ordering::Release);assert!(child.cancel(),"{UNREAPED}");let _=worker.join();let _=stderr.join();panic!("exact live official source relay refused");}
    if !child.close(){stop.store(true,Ordering::Release);assert!(child.cancel(),"{UNREAPED}");let _=worker.join();let _=stderr.join();panic!("exact live child clean exit0/Job0 not proved");}
    assert!(worker.join().is_ok()&&stderr.join().is_ok());let (outer,asks)=result.unwrap();assert_eq!(outer,16);assert!(asks>=10);
    assert!(child.fixture_no_loopback_exemption());drop(child);runtime.verify_retained().unwrap();
    println!("ACTUAL_WINDOWS_NATIVE_PEPPERCARROT_LIVE_DECODE_GREEN cover=1 pages=6 resume=1 outer={outer} asks={asks} child_exit=0");
    // Same exact new runtime containment: independently signed authored raw
    // socket probe starts only after live source clean exit0 / Job0, no provider.
    let probe_jar=root.join("scancore-fixture").join(format!("{PROBE_SHA}.jar"));
    let bundle=fixture_bundle(&runtime,&owned);
    let pending=runtime.clone().launch_registry(hostile_registry(&probe_jar),&probe_jar,&stop).unwrap();
    let PendingScancoreChild{child,pipes,staged_jar,registry}=pending;
    assert_ne!(staged_jar,probe_jar);assert!(staged_jar.starts_with(&sources));
    let binding=ActorBinding{source:PROBE_SOURCE,package_sha256:registry.jar_sha,generation:2};let witness_binding=binding.clone();
    let deadline=Arc::new(Mutex::new(Instant::now()+Duration::from_secs(15)));
    let ctx=FixtureContext{binding,staged_jar:staged_jar.to_str().unwrap().into(),signer:PROBE_SIGNER.into(),evidence:root.join("worker-evidence"),stop:stop.clone(),deadline:deadline.clone()};
    let TransferredPipes{input,output,errors}=pipes;let stderr=drain(errors);let(tx,rx)=mpsc::sync_channel(1);
    let worker=thread::spawn(move||{let result=fixture::run_hostile_probe(ctx,input,output,PROBE_PACKAGE,PROBE_SOURCE,|version,rows|observe(&bundle,&registry,&witness_binding,version,rows));let _=tx.send(result);});
    let overall=Instant::now()+Duration::from_secs(30);
    let result=loop{if Instant::now()>=overall||deadline.lock().map_or(true,|d|Instant::now()>=*d){break Err(INVALID)}
        match rx.recv_timeout(Duration::from_millis(20)){Ok(r)=>break r,Err(mpsc::RecvTimeoutError::Disconnected)=>break Err(INVALID),Err(mpsc::RecvTimeoutError::Timeout)=>{},}};
    if result.is_err(){stop.store(true,Ordering::Release);assert!(child.cancel(),"{UNREAPED}");let _=worker.join();let _=stderr.join();panic!("authored raw socket probe refused")}
    if !child.close(){stop.store(true,Ordering::Release);assert!(child.cancel(),"{UNREAPED}");let _=worker.join();let _=stderr.join();panic!("raw socket probe Job0 not proved")}
    assert!(worker.join().is_ok()&&stderr.join().is_ok());let (outer,asks,outcome)=result.unwrap();assert_eq!((outer,asks),(4,0));
    assert!(child.fixture_no_loopback_exemption());drop(child);runtime.verify_retained().unwrap();
    println!("ACTUAL_WINDOWS_NATIVE_SCANCORE_HOSTILE_SOCKET_NO_CONNECTION_JOB0_GREEN outcome={outcome}");
}
