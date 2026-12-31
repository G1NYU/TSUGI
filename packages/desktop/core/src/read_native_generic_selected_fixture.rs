//! TEST ONLY. Exact already verified official signed package -> closed factory
//! -> separately selected hosted source -> admitted authored bytes -> decode.
//! No production activation, durable grant, live provider request or UI claim.
use super::*;
use crate::{read_native_host_runtime::NativeContainedHost,
    read_native_host_transport::{Op,broker_lab::{BrokerPlan,Target,MangaTarget,ChapterTarget,ReplayFixture}},
    read_source_broker::{comicgrowl_fixture as f,manifest::{load_reviewed_policy,ManifestSourceBroker,PolicyDescriptor,SourceApproval},profiles::StoredPageLocator},
    read_native_state::{HostChapterTarget,offline::{validate_image,worker::DownloadManifest}}};
use std::sync::Arc;
use sha2::{Digest,Sha256};
fn request(host:&mut NativeContainedHost,broker:&Arc<ManifestSourceBroker>,op:Op,body:Value,target:Target,stop:&AtomicBool)->std::result::Result<Vec<u8>,&'static str>{
    let plan=BrokerPlan::Manifest{profile:broker.clone(),binding:host.actor_binding(),target,replay:Some(ReplayFixture::ComicGrowl)};
    host.request(op,serde_json::to_vec(&body).unwrap(),stop,Some(plan))
}
fn metadata_approval<'a>(d:&'a PolicyDescriptor,origins:&'a [String])->SourceApproval<'a>{SourceApproval{source:d.source(),package:d.package(),version_code:d.version_code(),package_sha256:d.package_sha256(),catalog_digest:d.catalog_digest(),metadata_origins:origins,media_origins:d.media_origins(),capabilities:d.capabilities()}}
fn chapter(manga:&str,locator:&str,id:i32)->ChapterTarget{ChapterTarget{manga:MangaTarget{handle:1,locator:manga.into()},handle:id,locator:locator.into()}}
fn hex32(s:&str)->[u8;32]{let mut b=[0;32];assert_eq!(s.len(),64);for (i,v) in b.iter_mut().enumerate(){*v=u8::from_str_radix(&s[i*2..i*2+2],16).unwrap();}b}
#[test]
#[ignore="requires exact immutable official code distribution and no-egress ordinary hosted Windows standard account"]
fn actual_generic_comicgrowl_selected_source(){
    let runtime_root=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_RUNTIME_QA_ROOT").unwrap());
    let fixture=PathBuf::from(std::env::var_os("TSUGI_GENERIC_FACTORY_FIXTURE_ROOT").unwrap());
    assert_eq!(std::env::var("TSUGI_GENERIC_FACTORY_SAMPLE").as_deref(),Ok("comicgrowl"));
    let index=bounded(&fixture,"index.json",1891428);assert_eq!(index.len(),1891428);assert_eq!(sha(&index),INDEX_SHA);
    // Reuse the independently reviewed parent firewall exact copied Java path.
    let parent=std::env::temp_dir().join("tsugi-generic-factory-qa");fs::create_dir(&parent).unwrap();
    let user=CurrentUser::get().unwrap();let owned_runtime=parent.join("reader-runtime");user.create_root(&owned_runtime).unwrap();user.verify(&owned_runtime,true).unwrap();
    use std::io::Write;
    let marker=parent.join("owned-test-marker");let token=review_token().unwrap();
    let mut marker_file=fs::OpenOptions::new().write(true).create_new(true).open(&marker).unwrap();marker_file.write_all(token.as_bytes()).unwrap();drop(marker_file);
    let sentinel=parent.join("unrelated-sentinel");let mut sf=fs::OpenOptions::new().write(true).create_new(true).open(&sentinel).unwrap();sf.write_all(b"unchanged sibling").unwrap();drop(sf);
    let profile=parent.join("reading-native");let (mut state,_)= crate::read_native_state_dispatch::open_private_reader(&profile).unwrap();
    let sources=profile.join("reader-sources");user.create_root(&sources).unwrap();user.verify(&sources,true).unwrap();
    let runtime=Rc::new(TrustedRuntime::open_or_prepare(&runtime_root,&owned_runtime).unwrap());let catalog=runtime.catalog().unwrap();
    let r=state.review_repository(REPO,&index).unwrap();assert_eq!(r.signer.as_deref(),Some(SIGNER));let consent=r.id().to_owned();state.commit_repository(r,&consent,true).unwrap();
    let action=ReadAction::InstallExtension{package:GROWL.package.into()};let reviewed=state.review_jar_target(&action).unwrap();
    target(catalog,&reviewed.target).unwrap();assert_eq!(reviewed.target.ids,BTreeSet::from([f::SOURCE_TEXT.into()]));assert_eq!(reviewed.target.signer,SIGNER);
    assert_eq!(reviewed.target.code,GROWL.code);assert_eq!(reviewed.target.metadata.version,GROWL.version);
    assert_eq!(reviewed.target.metadata.jar_url.as_deref(),Some(format!("https://github.com/keiyoushi/extensions/releases/download/{}/{}",GROWL.tag,GROWL.filename).as_str()));
    let bytes=asset(&fixture,&GROWL);let published=PublishedAsset{owner:state.instance,target:reviewed.target.clone(),sha:GROWL.sha.into(),size:GROWL.size,evidence:DigestEvidence::Published};
    check_published(&reviewed,Some(&published)).unwrap();
    let tool=PassiveVerifier{java:runtime.passive_verifier_java().to_owned(),classpath:runtime.passive_verifier_classpath().to_owned()};
    let mut passive=state.passive_jar_bytes(&action,reviewed,Some(published),&bytes,&tool).unwrap();drop(bytes);
    let stop=AtomicBool::new(false);passive.verify_retained().unwrap();
    assert!(!confirm_candidate(&state,catalog,&passive.candidate,|_|false).unwrap());
    assert!(confirm_candidate(&state,catalog,&passive.candidate,|text|text.contains(GROWL.sha)&&text.contains(GROWL.package)).unwrap());
    let c=&passive.candidate;
    let mut identity=LaunchIdentity{generation:review_token().unwrap(),package:c.offer.package.clone(),signer:c.offer.signer.clone(),sha:c.offer.sha.clone(),size:c.size,
        version:c.offer.metadata.version.clone(),code:c.offer.code,entrypoint:passive.entrypoint.clone(),source_ids:c.offer.ids.clone(),requested_source:None};
    {
        let proof=NativeLaunchProof{id:&identity,path:&passive.path,file:&passive.jar};
        let (host,witness)=runtime.clone().launch_source(&proof,&sources,&stop).unwrap();assert!(host.is_none()&&witness.is_closed_admission());check_factory(&proof,&witness).unwrap();
    }
    no_activation(&state);eprintln!("COMICGROWL_EXACT_SIGNED_FACTORY_CLOSED");
    passive.verify_retained().unwrap();candidate(&state,catalog,&passive.candidate).unwrap();runtime.verify_retained().unwrap();
    // Test-only explicit source selection, no sibling grant. No durable approval.
    assert!(identity.source_ids.contains(f::SOURCE_TEXT));identity.generation=review_token().unwrap();identity.requested_source=Some(f::SOURCE_TEXT.into());
    let proof=NativeLaunchProof{id:&identity,path:&passive.path,file:&passive.jar};
    let (host,witness)=runtime.clone().launch_source(&proof,&sources,&stop).unwrap();let mut host=host.unwrap();assert!(!witness.is_closed_admission());
    if let Err(e)=check_factory(&proof,&witness){host.close().unwrap();panic!("selected factory failed: {e}")}
    assert_eq!(host.source(),f::SOURCE);assert_eq!(host.jar_sha(),f::JAR_SHA);
    // The pinned policy is test-only authored scope, never production catalog.
    let descriptors=load_reviewed_policy(f::POLICY,hex32(f::POLICY_SHA),GROWL.package,GROWL.code,hex32(GROWL.sha),&identity.source_ids).unwrap();let d=&descriptors[0];
    assert_eq!(descriptors.len(),1);assert_eq!(d.source(),f::SOURCE);assert_eq!(d.metadata_origins(),&[f::ORIGIN.to_owned()]);assert!(d.media_origins().is_empty());
    // Metadata denial cannot open a route. Separate affirmative owned-fixture decision.
    assert!(ManifestSourceBroker::from_approved(d,metadata_approval(d,&[])).is_err());
    let broker=Arc::new(ManifestSourceBroker::from_approved(d,metadata_approval(d,d.metadata_origins())).unwrap());
    let result=(||->std::result::Result<(),&'static str>{
        let listed:Value=serde_json::from_slice(&request(&mut host,&broker,Op::Catalogue,json!({"mode":"search","page":1,"query":"Owned fixture"}),Target::Catalogue{page:1,search:Some("Owned fixture".into())},&stop)?).map_err(|_|"catalogue shape")?;
        let mangas=listed["mangas"].as_array().ok_or("catalogue rows")?;assert_eq!(mangas.len(),1);let manga=mangas[0].clone();let locator=manga["url"].as_str().ok_or("manga identity")?;assert_eq!(locator,"a11b22c33d44e");
        eprintln!("COMICGROWL_SELECTED_CATALOGUE_PASSED");
        let details:Value=serde_json::from_slice(&request(&mut host,&broker,Op::Manga,json!({"manga":manga,"chapters":[],"fetchDetails":true,"fetchChapters":true}),Target::Details(MangaTarget{handle:1,locator:locator.into()}),&stop)?).map_err(|_|"detail shape")?;
        let chapters=details["chapters"].as_array().ok_or("chapter rows")?;let free=chapters.iter().find(|r|r["url"]=="f11e22d33c44b").ok_or("free chapter missing")?;
        let locked=chapters.iter().find(|r|r["url"]=="a99b88c77d66e").ok_or("expected locked sibling metadata")?;assert_eq!(chapters.len(),2);
        let target=HostChapterTarget{source:f::SOURCE_TEXT.into(),manga_locator:locator.into(),chapter_locator:"f11e22d33c44b".into(),raw:free.clone()};
        let manifest:Value=serde_json::from_slice(&request(&mut host,&broker,Op::Chapter,json!({"chapter":free}),Target::Pages(chapter(locator,&target.chapter_locator,2)),&stop)?).map_err(|_|"manifest shape")?;
        let pages=manifest["pages"].as_array().ok_or("manifest rows")?.clone();assert_eq!(pages.len(),3);
        let digest=Sha256::digest(serde_json::to_vec(&json!({"package":GROWL.sha,"source":target.source,"manga":target.manga_locator,"chapter":target.chapter_locator,"pages":pages})).unwrap()).into();
        let m=DownloadManifest{source:target.source.clone(),manga_locator:target.manga_locator.clone(),chapter_locator:target.chapter_locator.clone(),pages,digest};m.validate(&target)?;
        eprintln!("COMICGROWL_SELECTED_DETAILS_MANIFEST_PASSED");
        for slot in [0,1]{let binding=host.actor_binding();let reviewed=broker.review_media_origin(&binding,StoredPageLocator{source:binding.source,package_sha256:binding.package_sha256,generation:binding.generation,manga_handle:1,chapter_handle:2,manga_locator:locator,chapter_locator:&target.chapter_locator,manifest_digest:m.digest,pages:&m.pages,slot}).map_err(|_|"selected manifest review")?;
            assert!(broker.review_media_origin(&binding,StoredPageLocator{source:binding.source,package_sha256:binding.package_sha256,generation:binding.generation,manga_handle:1,chapter_handle:2,manga_locator:locator,chapter_locator:&target.chapter_locator,manifest_digest:m.digest,pages:&m.pages,slot:m.pages.len()}).is_err());
            assert_eq!(reviewed.slot(),slot);assert_eq!(reviewed.origin(),f::ORIGIN);
            // No dynamic access until native test decision. Incorrect/empty approval must fail before callback.
            let denied=crate::read_source_broker::manifest::MediaOriginApproval{source:binding.source,package_sha256:binding.package_sha256,catalog_digest:d.catalog_digest(),origin:"https://wrong.example.com"};
            assert!(broker.begin_reviewed_page_image(binding,999,&reviewed,denied,std::time::Instant::now()+Duration::from_secs(2)).is_err());
            let bytes=request(&mut host,&broker,Op::Page,json!({"page":m.pages[slot]}),Target::ReplayImage{review:reviewed,origin:f::ORIGIN.into()},&stop)?;
            let image=validate_image(&bytes)?;assert_eq!((image.width,image.height,image.mime),(2,1,"image/png"));assert_eq!(bytes,f::png(slot));
        }
        eprintln!("COMICGROWL_SELECTED_FIRST_MIDDLE_DECODE_PASSED");
        // Actual list includes locked sibling by default; the exact authored lock
        // response must be admitted, then refuse all readable pages. No image route.
        let result=request(&mut host,&broker,Op::Chapter,json!({"chapter":locked}),Target::Pages(chapter(locator,"a99b88c77d66e",3)),&stop);
        if let Ok(bytes)=result {let v:Value=serde_json::from_slice(&bytes).map_err(|_|"locked shape")?;assert!(v["pages"].as_array().is_none_or(|a|a.is_empty()),"locked source must not return readable pages");}
        eprintln!("COMICGROWL_SELECTED_LOCKED_SIBLING_UNREADABLE");Ok(())
    })();
    host.close().expect("selected source Job must reap");result.expect("selected-source authored route failed");
    // The verified selected factory witness owns a cloned, delete-denying JAR
    // handle. Release it only after the actual source Job has been reaped and
    // all selected-source assertions passed, before exact disposable cleanup.
    drop(witness);drop(broker);drop(passive);no_activation(&state);drop(state);drop(runtime);
    assert_eq!(fs::read_to_string(&marker).unwrap(),token);assert_eq!(fs::read(&sentinel).unwrap(),b"unchanged sibling");
    let mut budget=(0,0);safe_owned_tree(&profile,&mut budget,64*1024*1024);fs::remove_dir_all(&profile).unwrap();
    let mut budget=(0,0);safe_owned_tree(&owned_runtime,&mut budget,512*1024*1024);fs::remove_dir_all(&owned_runtime).unwrap();
    assert_eq!(fs::read_to_string(&marker).unwrap(),token);assert_eq!(fs::read(&sentinel).unwrap(),b"unchanged sibling");
    let mut budget=(0,0);safe_owned_tree(&parent,&mut budget,1024*1024);fs::remove_file(marker).unwrap();fs::remove_file(sentinel).unwrap();
    assert_eq!(fs::read_dir(&parent).unwrap().count(),0);fs::remove_dir(&parent).unwrap();assert!(!parent.exists());
    eprintln!("COMICGROWL_SELECTED_NO_ACTIVATION_ROOT_CLEANED");
}
