//! TEST ONLY. Exact signed independent software distribution fixtures; no site
//! or media requests, no selected source, no executable installed receipt.
use super::*;
use std::{fs,os::windows::fs::{MetadataExt,OpenOptionsExt}};
const SIGNER:&str="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
const REPO:&str="https://github.com/keiyoushi/extensions/raw/repo/index.json";
const INDEX_SHA:&str="12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c";
struct Spec{key:&'static str,package:&'static str,version:&'static str,code:i64,count:usize,ids_sha:&'static str,
    tag:&'static str,release_id:i64,asset_id:i64,filename:&'static str,sha:&'static str,size:usize}
const MANGADEX:Spec=Spec{key:"mangadex",package:"eu.kanade.tachiyomi.extension.all.mangadex",version:"1.6.9",code:106009,count:62,
    ids_sha:"3c5dc47cad7fc87c8c078329b3138b66ddcd14c257a4f04e5c4b77401f008f45",tag:"19bb42f-0",release_id:500657898,asset_id:957617080,
    filename:"tachiyomi-all.mangadex-v1.6.9.jar",sha:"2248e0ac81be6c1fdf4314232191d5040ef1d53a27076b1457d4b544e2fe86b3",size:296212};
const GROWL:Spec=Spec{key:"comicgrowl",package:"eu.kanade.tachiyomi.extension.all.comicgrowl",version:"1.6.4",code:106004,count:1,
    ids_sha:"b18ef40bfd712e73afb6e5d073aaefe308bfb46a092ab3190ff80b0d23b478d9",tag:"c7833cf",release_id:499277988,asset_id:950874201,
    filename:"tachiyomi-all.comicgrowl-v1.6.4.jar",sha:"58498285b0dd059f32d60b6cc9ce296f0988b0d6cb37068ce40563806e02d4ed",size:254544};
fn bounded(root:&Path,name:&str,limit:usize)->Vec<u8>{
    let p=root.join(name);let meta=fs::symlink_metadata(&p).unwrap();assert!(meta.is_file()&&meta.file_attributes()&0x400==0&&meta.len()<=limit as u64);
    let bytes=fs::read(p).unwrap();assert_eq!(bytes.len() as u64,meta.len());bytes
}
fn asset(root:&Path,s:&Spec)->Vec<u8>{
    let release:Value=serde_json::from_slice(&bounded(root,&format!("{}-release.json",s.key),8*1024*1024)).unwrap();
    let url=format!("https://github.com/keiyoushi/extensions/releases/download/{}/{}",s.tag,s.filename);
    assert_eq!(release["id"],s.release_id);assert_eq!(release["tag_name"],s.tag);assert_eq!(release["draft"],false);assert_eq!(release["prerelease"],false);
    let mut rows=release["assets"].as_array().filter(|a|a.len()<=2000).unwrap().iter().filter(|r|r["name"]==s.filename||r["browser_download_url"]==url);
    let r=rows.next().unwrap();assert!(rows.next().is_none());assert_eq!(r["id"],s.asset_id);assert_eq!(r["state"],"uploaded");
    assert_eq!(r["name"],s.filename);assert_eq!(r["browser_download_url"],url);assert_eq!(r["size"].as_u64(),Some(s.size as u64));assert_eq!(r["digest"],format!("sha256:{}",s.sha));
    let bytes=bounded(root,s.filename,s.size);assert_eq!(bytes.len(),s.size);assert_eq!(sha(&bytes),s.sha);bytes
}
fn no_activation(s:&NativeReaderState){
    for t in ["extension_active","extension_source","extension_source_policy","extension_source_media_origin"]{
        let n:i64=s.db.query_row(&format!("SELECT count(*) FROM {t}"),[],|r|r.get(0)).unwrap();assert_eq!(n,0,"generic proof must not activate or grant source access");
    }
}
// QA cleanup only after closed witness (or before any factory launch). This
// scans only the exclusive disposable case directory, checks exact marker
// and rejects reparse/hard links, preserves unrelated sibling sentinel. No
// production real profile/cache deletion. On any failure leave VM quarantined.
fn safe_owned_tree(path:&Path,budget:&mut(usize,u64),max_bytes:u64){
    let meta=fs::symlink_metadata(path).unwrap();assert_eq!(meta.file_attributes()&0x400,0,"no reparse points in cleanup");
    budget.0+=1;assert!(budget.0<=10000,"bounded fixture inventory");
    if meta.is_dir(){for entry in fs::read_dir(path).unwrap(){safe_owned_tree(&entry.unwrap().path(),budget,max_bytes)}}else{
        assert!(meta.is_file());budget.1=budget.1.checked_add(meta.len()).unwrap();assert!(budget.1<=max_bytes,"bounded fixture scratch bytes");
        let handle=fs::OpenOptions::new().read(true).share_mode(1).custom_flags(0x0020_0000).open(path).unwrap();
        crate::read_native_state::storage::verify_file_handle(&handle,false).unwrap();
    }
}
#[derive(Clone,Copy)]enum Case{BeforeCancel,Decline,AfterConsentCancel,Success}
fn run_case(parent:&Path,fixture:&Path,index:&[u8],runtime:Rc<TrustedRuntime>,spec:&Spec,label:&str,case:Case){
    let dir=parent.join(label);fs::create_dir(&dir).unwrap();let token=review_token().unwrap();let marker=dir.join("owned-test-marker");
    use std::io::Write;let mut f=fs::OpenOptions::new().write(true).create_new(true).open(&marker).unwrap();f.write_all(token.as_bytes()).unwrap();drop(f);
    let profile=dir.join("reading-native");let (mut state,_)=crate::read_native_state_dispatch::open_private_reader(&profile).unwrap();
    let owned_sources=profile.join("reader-sources");let user=CurrentUser::get().unwrap();user.create_root(&owned_sources).unwrap();user.verify(&owned_sources,true).unwrap();
    let review=state.review_repository(REPO,index).unwrap();assert_eq!(review.signer.as_deref(),Some(SIGNER));let consent=review.id().to_owned();state.commit_repository(review,&consent,true).unwrap();
    let action=ReadAction::InstallExtension{package:spec.package.into()};let reviewed=state.review_jar_target(&action).unwrap();
    let ids=&reviewed.target.ids;assert_eq!(ids.len(),spec.count);assert_eq!(sha(ids.iter().cloned().collect::<Vec<_>>().join(",").as_bytes()),spec.ids_sha);
    assert_eq!(reviewed.target.code,spec.code);assert_eq!(reviewed.target.metadata.version,spec.version);assert_eq!(reviewed.target.signer,SIGNER);
    assert_eq!(reviewed.target.metadata.jar_url.as_deref(),Some(format!("https://github.com/keiyoushi/extensions/releases/download/{}/{}",spec.tag,spec.filename).as_str()));
    let bytes=asset(fixture,spec);let published=PublishedAsset{owner:state.instance,target:reviewed.target.clone(),sha:spec.sha.into(),size:spec.size,evidence:DigestEvidence::Published};
    let stop=AtomicBool::new(matches!(case,Case::BeforeCancel));let mut prompts=0;
    let result=state.verify_generic_acquired(&action,runtime,reviewed,published,bytes,&stop,|message|{
        prompts+=1;assert!(message.contains(spec.sha)&&message.contains(spec.package));
        if matches!(case,Case::AfterConsentCancel){stop.store(true,Ordering::Release)}
        !matches!(case,Case::Decline)
    });
    match case{
        Case::BeforeCancel=>{assert_eq!(prompts,0);assert!(matches!(result,Err("Extension verification cancelled.")));assert!(!profile.join("downloads/extension-jars").exists());},
        Case::Decline=>{assert_eq!(prompts,1);assert!(matches!(result,Ok(None)));},
        Case::AfterConsentCancel=>{assert_eq!(prompts,1);assert!(matches!(result,Err("Extension verification cancelled.")));},
        Case::Success=>{let v=result.expect("real signed closed factory verification failed").expect("fixture approved");assert_eq!(prompts,1);
            assert_eq!(v["status"],"verified-not-installed");assert_eq!(v["factoryVerified"],true);assert_eq!(v["candidateInstalled"],false);
            assert_eq!(v["activationChanged"],false);assert_eq!(v["candidateReadabilityVerified"],false);assert_eq!(v["sourcePermissionsGranted"],false);
            assert_eq!(v["sourceCount"].as_u64(),Some(spec.count as u64));
            let set=v["sourceIds"].as_array().unwrap().iter().map(|id|id.as_str().unwrap().to_owned()).collect::<BTreeSet<_>>();
            assert_eq!(set.len(),spec.count);assert_eq!(sha(set.into_iter().collect::<Vec<_>>().join(",").as_bytes()),spec.ids_sha);
            eprintln!("GENERIC_FIXTURE_CLOSED_FACTORY_PASSED package={} source_count={}",spec.key,spec.count);
        }
    }
    no_activation(&state);drop(state); // releases private DB/download ancestry pins
    // The test-created raw immutable JAR may exist even after refusal: that
    // is current kernel behavior, not a shipping cleanup claim. For success,
    // the sealed closed witness already proved Job0 before we reach here.
    let raw=profile.join("downloads/extension-jars").join(format!("{}.jar",spec.sha));
    if !matches!(case,Case::BeforeCancel){assert_eq!(sha(&fs::read(&raw).unwrap()),spec.sha);}
    if !matches!(case,Case::Success){assert_eq!(fs::read_dir(&owned_sources).unwrap().count(),0,"no factory stage after cancel/decline");}else{
        let entries=fs::read_dir(&owned_sources).unwrap().map(|r|r.unwrap().path()).collect::<Vec<_>>();assert_eq!(entries.len(),2,"one final source generation and one low data tree");
        let copied=entries.iter().find(|p|p.file_name().unwrap().to_string_lossy().starts_with("g-")).unwrap();
        assert_eq!(sha(&fs::read(copied.join(format!("{}.jar",spec.sha))).unwrap()),spec.sha);
        assert!(entries.iter().any(|p|p.file_name().unwrap().to_string_lossy().starts_with("d-")));
    }
    assert_eq!(fs::read_to_string(&marker).unwrap(),token,"exact owned case marker");
    let mut budget=(0,0);safe_owned_tree(&dir,&mut budget,64*1024*1024);fs::remove_dir_all(&dir).unwrap();assert!(!dir.exists());
    assert_eq!(fs::read(parent.join("unrelated-sentinel")).unwrap(),b"unchanged sibling");
    eprintln!("GENERIC_FIXTURE_DISPOSABLE_CASE_CLEANED case={label}");
}
#[test]
#[ignore="requires exact immutable official code distributions and no-egress ordinary hosted Windows standard account"]
fn actual_generic_signed_factory_comparative(){
    let runtime_root=std::path::PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_RUNTIME_QA_ROOT").unwrap());
    let fixture=std::path::PathBuf::from(std::env::var_os("TSUGI_GENERIC_FACTORY_FIXTURE_ROOT").unwrap());
    let index=bounded(&fixture,"index.json",1891428);assert_eq!(index.len(),1891428);assert_eq!(sha(&index),INDEX_SHA);
    // Exclusive worker TEMP fixed path allows parent to firewall copied Java
    // before startup. Shared trusted runtime prepared once; cases isolated.
    let parent=std::env::temp_dir().join("tsugi-generic-factory-qa");fs::create_dir(&parent).unwrap();
    let user=CurrentUser::get().unwrap();let owned_runtime=parent.join("reader-runtime");user.create_root(&owned_runtime).unwrap();user.verify(&owned_runtime,true).unwrap();
    use std::io::Write;let mut f=fs::OpenOptions::new().write(true).create_new(true).open(parent.join("unrelated-sentinel")).unwrap();f.write_all(b"unchanged sibling").unwrap();drop(f);
    let runtime=Rc::new(TrustedRuntime::open_or_prepare(&runtime_root,&owned_runtime).unwrap());
    // Independent hosted standard worker per fixed sample. A linkage or
    // unreaped process failure in one lane cannot prevent the other lane.
    let selected=std::env::var("TSUGI_GENERIC_FACTORY_SAMPLE").expect("fixed QA matrix sample");
    let spec=match selected.as_str(){"mangadex"=>&MANGADEX,"comicgrowl"=>&GROWL,_=>panic!("unknown authored QA sample")};
    run_case(&parent,&fixture,&index,runtime.clone(),spec,"pre-cancel",Case::BeforeCancel);
    run_case(&parent,&fixture,&index,runtime.clone(),spec,"decline",Case::Decline);
    run_case(&parent,&fixture,&index,runtime.clone(),spec,"cancel-after-consent",Case::AfterConsentCancel);
    run_case(&parent,&fixture,&index,runtime.clone(),spec,spec.key,Case::Success);
    drop(runtime);assert_eq!(fs::read(parent.join("unrelated-sentinel")).unwrap(),b"unchanged sibling");
    // Exact worker-owned runtime root has protected current-user ACLs; clean
    // under this same ordinary standard token only after all closed witnesses.
    // Do not require parent admin to widen/take ownership of the protected tree.
    let mut budget=(0,0);safe_owned_tree(&owned_runtime,&mut budget,512*1024*1024);
    fs::remove_dir_all(&owned_runtime).unwrap();assert!(!owned_runtime.exists());
    assert_eq!(fs::read(parent.join("unrelated-sentinel")).unwrap(),b"unchanged sibling");
    let remaining=fs::read_dir(&parent).unwrap().map(|r|r.unwrap().file_name()).collect::<Vec<_>>();
    assert_eq!(remaining,vec![std::ffi::OsString::from("unrelated-sentinel")]);
    fs::remove_file(parent.join("unrelated-sentinel")).unwrap();fs::remove_dir(&parent).unwrap();assert!(!parent.exists());
    eprintln!("GENERIC_FIXTURE_SHARED_RUNTIME_AND_ROOT_CLEANED");
    eprintln!("GENERIC_FIXTURE_SELECTED_CLOSED_FACTORY_AND_NO_ACTIVATION_PASSED package={}",spec.key);
}

#[path="read_native_generic_selected_fixture.rs"]
mod selected_fixture;

#[path="read_native_generic_cohort_fixture.rs"]
mod cohort_fixture;
