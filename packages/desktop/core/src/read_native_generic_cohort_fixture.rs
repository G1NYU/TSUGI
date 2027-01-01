//! Test-only selected-source cohort. One source per isolated no-egress process.
//! No production activation; no provider content. Every success requires actual host and database.
use super::*;
use crate::{read_native_host_runtime::NativeContainedHost,
    read_native_host_transport::{Op,broker_lab::{BrokerPlan,Target,MangaTarget,ChapterTarget,ReplayFixture}},
    read_source_broker::{cohort_fixture::{self as f,CasePin,Fixture,CohortReplay},manifest::{load_reviewed_policy,ManifestSourceBroker,PolicyDescriptor,SourceApproval,MediaOriginApproval,POPULAR},profiles::{StoredPageLocator,CatalogueMode,CatalogueTarget}},
    read_native_state::{MangaInput,ChapterInput,ChapterManifest,HostChapterTarget,offline::{validate_image,worker::DownloadManifest}}};
use std::sync::Arc;
use sha2::{Digest,Sha256};
type R<T>=std::result::Result<T,&'static str>;
const STAGES:&[&str]=&["signed_artifact","closed_full_factory","selected_source","test_metadata_approval","catalogue_scope_verified","search_exact_unique_title_locator","details_and_chapter_list","exact_manifest","first_native_decode","middle_native_decode","saved_partial_not_finished","unavailable_exact_no_media","first_host_reaped","reopened_host_reaped","fresh_reopen_exact_middle","no_activation_or_durable_grant"];
fn check(ok:bool,reason:&'static str)->R<()>{if ok{Ok(())}else{Err(reason)}}
fn stage(v:&mut Value,k:&str){v["stages"][k]=json!(true);}
fn txt<'a>(v:&'a Value,k:&str)->R<&'a str>{v[k].as_str().ok_or("host field")}
fn optional<'a>(v:&'a Value,k:&str)->&'a str{v[k].as_str().unwrap_or("")}
fn request(host:&mut NativeContainedHost,broker:&Arc<ManifestSourceBroker>,replay:&Arc<CohortReplay>,op:Op,body:Value,target:Target,stop:&AtomicBool)->R<Vec<u8>>{
    let plan=BrokerPlan::Manifest{profile:broker.clone(),binding:host.actor_binding(),target,replay:Some(ReplayFixture::Cohort(replay.clone()))};
    host.request(op,serde_json::to_vec(&body).map_err(|_|"host request")?,stop,Some(plan))
}
fn parsed(bytes:Vec<u8>)->R<Value>{serde_json::from_slice(&bytes).map_err(|_|"host JSON")}
fn approval<'a>(d:&'a PolicyDescriptor,origins:&'a [String])->SourceApproval<'a>{SourceApproval{source:d.source(),package:d.package(),version_code:d.version_code(),package_sha256:d.package_sha256(),catalog_digest:d.catalog_digest(),metadata_origins:origins,media_origins:d.media_origins(),capabilities:d.capabilities()}}
fn manga_target(m:&str,id:i32)->MangaTarget{MangaTarget{handle:id,locator:m.into()}}
fn chapter_target(m:&str,mid:i32,c:&str,cid:i32)->ChapterTarget{ChapterTarget{manga:manga_target(m,mid),handle:cid,locator:c.into()}}
fn choose<'a>(rows:&'a Value,title:&str,locator:&str)->R<&'a Value>{
    let mut matched=rows.as_array().ok_or("catalogue rows")?.iter().filter(|v|v["title"]==title&&v["url"]==locator);
    let row=matched.next().ok_or("exact title and locator missing")?;
    check(matched.next().is_none(),"ambiguous exact catalogue identity")?;Ok(row)
}
fn choose_chapter<'a>(rows:&'a Value,locator:&str)->R<&'a Value>{
    let mut matched=rows.as_array().ok_or("chapter rows")?.iter().filter(|v|v["url"]==locator);
    let row=matched.next().ok_or("exact chapter missing")?;check(matched.next().is_none(),"ambiguous chapter identity")?;Ok(row)
}
fn manifest(host:&mut NativeContainedHost,broker:&Arc<ManifestSourceBroker>,replay:&Arc<CohortReplay>,pin:&CasePin,t:&HostChapterTarget,mid:i32,cid:i32,stop:&AtomicBool)->R<DownloadManifest>{
    let v=parsed(request(host,broker,replay,Op::Chapter,json!({"chapter":t.raw}),Target::Pages(chapter_target(&t.manga_locator,mid,&t.chapter_locator,cid)),stop)?)?;
    let pages=v["pages"].as_array().ok_or("manifest rows")?.clone();
    check(pages.len()==replay.fixture.assertions.exact_page_count&&pages.iter().enumerate().all(|(i,p)|p["index"]==i as u64&&p["imageUrl"]==replay.fixture.assertions.ordered_page_urls[i]),"manifest exact order")?;
    let digest=Sha256::digest(serde_json::to_vec(&json!({"package":pin.jar_sha,"source":t.source,"manga":t.manga_locator,"chapter":t.chapter_locator,"pages":pages})).map_err(|_|"manifest digest")?).into();
    let m=DownloadManifest{source:t.source.clone(),manga_locator:t.manga_locator.clone(),chapter_locator:t.chapter_locator.clone(),pages,digest};m.validate(t)?;Ok(m)
}
fn decode(host:&mut NativeContainedHost,broker:&Arc<ManifestSourceBroker>,replay:&Arc<CohortReplay>,d:&PolicyDescriptor,m:&DownloadManifest,mid:i32,cid:i32,slot:usize,stop:&AtomicBool)->R<()>{
    let b=host.actor_binding();let location=|slot|StoredPageLocator{source:b.source,package_sha256:b.package_sha256,generation:b.generation,manga_handle:mid,chapter_handle:cid,manga_locator:&m.manga_locator,chapter_locator:&m.chapter_locator,manifest_digest:m.digest,pages:&m.pages,slot};
    let review=broker.review_media_origin(&b,location(slot)).map_err(|_|"media review")?;
    check(review.slot()==slot&&review.origin()==replay.fixture.declared_media_origin,"exact media origin")?;
    check(broker.review_media_origin(&b,location(m.pages.len())).is_err(),"past-end slot not refused")?;
    let mut wrong=b.clone();wrong.source=if b.source==1{2}else{1};check(broker.review_media_origin(&wrong,location(slot)).is_err(),"wrong source not refused")?;
    wrong=b.clone();wrong.generation=b.generation.checked_add(1).unwrap_or(1);check(broker.review_media_origin(&wrong,location(slot)).is_err(),"wrong generation not refused")?;
    let denied=MediaOriginApproval{source:b.source,package_sha256:b.package_sha256,catalog_digest:d.catalog_digest(),origin:"https://wrong.example.com"};
    check(broker.begin_reviewed_page_image(b,999,&review,denied,std::time::Instant::now()+Duration::from_secs(2)).is_err(),"wrong origin not refused")?;
    let bytes=request(host,broker,replay,Op::Page,json!({"page":m.pages[slot]}),Target::ReplayImage{review,origin:replay.fixture.declared_media_origin.clone()},stop)?;
    let im=validate_image(&bytes)?;let expected=replay.fixture.image(slot);
    check((im.width,im.height,im.mime)==(2,1,"image/png")&&bytes==expected.bytes(),"actual native exact decode")?;
    let rgb=image::load_from_memory_with_format(&bytes,image::ImageFormat::Png).map_err(|_|"decode RGB")?.to_rgb8();
    check(rgb.pixels().all(|p|Some(p.0)==expected.expected_rgb),"actual RGB")
}
fn open(state:&mut NativeReaderState,id:i32,m:&DownloadManifest)->R<Value>{
    state.open_chapter(id,ChapterManifest{source:&m.source,manga_locator:&m.manga_locator,chapter_locator:&m.chapter_locator,pages:m.pages.len(),digest:m.digest})
}
fn spec(p:&'static CasePin)->Spec{Spec{key:p.source,package:p.package,version:p.version,code:p.code,count:p.count,ids_sha:p.ids_sha,tag:p.tag,release_id:p.release_id,asset_id:p.asset_id,filename:p.filename,sha:p.jar_sha,size:p.size}}

// Acquire signed bytes and closed full-factory witness, then explicitly select one ID.
// Every closure returns the host only after exact witness; failure reaps before returning.
fn with_selected<T>(state:&mut NativeReaderState,runtime:Rc<TrustedRuntime>,sources:&Path,fixture:&Path,pin:&'static CasePin,data:&Arc<Fixture>,v:&mut Value,first:bool,work:impl FnOnce(&mut NativeReaderState,&mut NativeContainedHost,&Arc<ManifestSourceBroker>,&Arc<CohortReplay>,&PolicyDescriptor,&AtomicBool,&mut Value)->R<T>)->R<T>{
    let spec=spec(pin);let catalog=runtime.catalog().ok_or("runtime catalogue")?;
    let action=ReadAction::InstallExtension{package:pin.package.into()};let reviewed=state.review_jar_target(&action)?;
    target(catalog,&reviewed.target)?;
    check(reviewed.target.ids==data.source_ids&&reviewed.target.signer==SIGNER&&reviewed.target.code==pin.code&&reviewed.target.metadata.version==pin.version&&reviewed.target.metadata.jar_url.as_deref()==Some(format!("https://github.com/keiyoushi/extensions/releases/download/{}/{}",pin.tag,pin.filename).as_str()),"exact registry identity")?;
    let bytes=asset(fixture,&spec);
    let published=PublishedAsset{owner:state.instance,target:reviewed.target.clone(),sha:pin.jar_sha.into(),size:pin.size,evidence:DigestEvidence::Published};check_published(&reviewed,Some(&published))?;
    let tool=PassiveVerifier{java:runtime.passive_verifier_java().to_owned(),classpath:runtime.passive_verifier_classpath().to_owned()};
    let mut passive=state.passive_jar_bytes(&action,reviewed,Some(published),&bytes,&tool)?;drop(bytes);
    passive.verify_retained()?;
    check(!confirm_candidate(state,catalog,&passive.candidate,|_|false)?,"decline accepted")?;
    check(confirm_candidate(state,catalog,&passive.candidate,|t|t.contains(pin.jar_sha)&&t.contains(pin.package))?,"exact test approval")?;
    if first{stage(v,"signed_artifact");}
    let c=&passive.candidate;let stop=AtomicBool::new(false);
    let mut identity=LaunchIdentity{generation:review_token()?,package:c.offer.package.clone(),signer:c.offer.signer.clone(),sha:c.offer.sha.clone(),size:c.size,version:c.offer.metadata.version.clone(),code:c.offer.code,entrypoint:passive.entrypoint.clone(),source_ids:c.offer.ids.clone(),requested_source:None};
    if first{
        let proof=NativeLaunchProof{id:&identity,path:&passive.path,file:&passive.jar};
        let (host,witness)=runtime.clone().launch_source(&proof,sources,&stop)?;
        if let Some(host)=host {host.close()?;return Err("unexpected open factory")}
        check(witness.is_closed_admission(),"closed full factory")?;check_factory(&proof,&witness)?;stage(v,"closed_full_factory");
    }
    passive.verify_retained()?;candidate(state,catalog,&passive.candidate)?;runtime.verify_retained()?;
    identity.generation=review_token()?;identity.requested_source=Some(pin.source.into());
    let proof=NativeLaunchProof{id:&identity,path:&passive.path,file:&passive.jar};
    let (host,witness)=runtime.clone().launch_source(&proof,sources,&stop)?;
    let mut host=host.ok_or("selected host missing")?;
    let result=(||->R<T>{
        check(!witness.is_closed_admission(),"selected host closed")?;check_factory(&proof,&witness)?;
        check(host.source().to_string()==pin.source&&host.jar_sha()==pin.jar_sha,"host source binding")?;
        if first{stage(v,"selected_source");}
        let descriptors=load_reviewed_policy(pin.policy,f::hex32(pin.policy_sha),pin.package,pin.code,f::hex32(pin.jar_sha),&identity.source_ids).map_err(|_|"exact policy descriptor")?;
        check(descriptors.len()==1,"selected policy cardinality")?;let d=&descriptors[0];
        check(d.source().to_string()==pin.source&&d.metadata_origins()==&[data.metadata_origin.clone()]&&d.media_origins().is_empty(),"test-only policy exact source")?;
        check(ManifestSourceBroker::from_approved(d,approval(d,&[])).is_err(),"metadata denial")?;
        let broker=Arc::new(ManifestSourceBroker::from_approved(d,approval(d,d.metadata_origins())).map_err(|_|"metadata approval")?);
        let replay=Arc::new(CohortReplay::new(data.clone(),host.actor_binding(),pin)?);
        if first{stage(v,"test_metadata_approval");}
        let result=work(state,&mut host,&broker,&replay,d,&stop,v);
        let stats=replay.stats();v[if first{"first_callbacks"}else{"reopen_callbacks"}]=json!({"attempts":stats.attempts,"unexpected_denied":stats.denied,"expected_access_refusals":stats.expected_access_refusals,"admitted":stats.admitted});
        result
    })();
    host.close()?;stage(v,if first{"first_host_reaped"}else{"reopened_host_reaped"});
    drop(passive);no_activation(state);result
}
struct Saved{mid:i32,cid:i32,token:String,digest:[u8;32],generation:u64}
fn first(state:&mut NativeReaderState,host:&mut NativeContainedHost,b:&Arc<ManifestSourceBroker>,r:&Arc<CohortReplay>,d:&PolicyDescriptor,stop:&AtomicBool,v:&mut Value,pin:&CasePin)->R<Saved>{
    let c=&r.fixture.catalogue;let a=&r.fixture.assertions;
    if r.fixture.search_only(){
        check(d.capabilities()&POPULAR==0,"search-only policy unexpectedly allows popular")?;
        check(b.begin_catalogue(host.actor_binding(),999,CatalogueTarget{mode:CatalogueMode::Popular,page:1},std::time::Instant::now()+Duration::from_secs(2)).is_err(),"search-only popular not refused")?;
        check(r.stats().attempts==0,"search-only made a popular callback")?;
    }else{
        let popular=parsed(request(host,b,r,Op::Catalogue,json!({"mode":"popular","page":1}),Target::Catalogue{page:1,search:None},stop)?)?;
        let _=choose(&popular["mangas"],&c.expected_catalogue_title,&c.exact_manga_locator)?;
        if r.fixture.queryless_shared(){
            let other=c.queryless_distractor.as_ref().ok_or("queryless distractor missing")?;
            check(popular["mangas"].as_array().is_some_and(|rows|rows.len()==2),"queryless Popular exact two rows")?;
            let _=choose(&popular["mangas"],&other.title,&other.locator)?;
        }
        v["popular_executed"]=json!(true);
    }
    stage(v,"catalogue_scope_verified");
    let search=parsed(request(host,b,r,Op::Catalogue,json!({"mode":"search","page":1,"query":c.query}),Target::Catalogue{page:1,search:Some(c.query.clone())},stop)?)?;
    let manga=choose(&search["mangas"],&c.expected_catalogue_title,&c.exact_manga_locator)?;
    if r.fixture.queryless_shared(){
        let other=c.queryless_distractor.as_ref().ok_or("queryless distractor missing")?;
        check(search["mangas"].as_array().is_some_and(|rows|rows.len()==1)&&choose(&search["mangas"],&other.title,&other.locator).is_err(),"queryless real source returned distractor")?;
    }
    check(r.stats().attempts==r.fixture.expected_catalogue()&&r.hits("Catalogue",200)==r.fixture.expected_catalogue(),"catalogue callback cardinality")?;
    stage(v,"search_exact_unique_title_locator");
    let locator=&c.exact_manga_locator;
    let mid=state.upsert_manga(MangaInput{source:pin.source,locator,title:txt(manga,"title")?,author:optional(manga,"author"),artist:optional(manga,"artist"),description:optional(manga,"description"),genres:&[],raw:manga.clone()})?;
    let details=parsed(request(host,b,r,Op::Manga,json!({"manga":manga,"chapters":[],"fetchDetails":true,"fetchChapters":true}),Target::Details(manga_target(locator,mid)),stop)?)?;
    check(r.hits("Details",200)==r.fixture.expected_details(),"detail callback missing")?;
    let rows=details["chapters"].as_array().ok_or("details chapter rows")?;
    check(rows.len()==2,"chapter count")?;
    let free=choose_chapter(&details["chapters"],&a.unlocked_chapter)?;
    let unavailable=choose_chapter(&details["chapters"],&a.unavailable_chapter)?;
    let inputs=rows.iter().enumerate().map(|(i,x)|Ok(ChapterInput{locator:txt(x,"url")?,name:txt(x,"name")?,number:x["chapterNumber"].as_f64(),source_order:i as i32,scanlator:x["scanlator"].as_str(),raw:x.clone()})).collect::<R<Vec<_>>>()?;
    let ids=state.upsert_chapters(mid,pin.source,locator,&inputs)?;
    let free_index=rows.iter().position(|row|row["url"]==a.unlocked_chapter).ok_or("free index")?;
    let unavailable_index=rows.iter().position(|row|row["url"]==a.unavailable_chapter).ok_or("unavailable index")?;
    let cid=*ids.get(free_index).ok_or("native chapter ID")?;let unavailable_id=*ids.get(unavailable_index).ok_or("unavailable ID")?;
    let t=state.chapter_target(cid)?;check(&t.raw==free&&t.chapter_locator==a.unlocked_chapter&&t.manga_locator==locator.as_str()&&t.source==pin.source,"stored chapter binding")?;stage(v,"details_and_chapter_list");
    let m=manifest(host,b,r,pin,&t,mid,cid,stop)?;stage(v,"exact_manifest");
    let session=open(state,cid,&m)?;let token=txt(&session,"session")?.to_owned();check(session["lastPageRead"]==0&&session["isRead"]==false,"fresh chapter state")?;
    for (slot,key) in [(0,"first_native_decode"),(1,"middle_native_decode")]{state.verify_current_page(cid,&token,m.digest,slot)?;decode(host,b,r,d,&m,mid,cid,slot,stop)?;state.record_verified_page(cid,&token,m.digest,slot)?;stage(v,key);}
    check(r.hits("Image",200)==2&&r.image_hits(0)==1&&r.image_hits(1)==1&&r.stats().denied==0,"first image cardinality")?;
    check(state.save_progress(cid,&token,m.digest,2,false).is_err()&&state.save_progress(cid,&token,m.digest,1,true).is_err(),"unverified or false completion accepted")?;
    state.save_progress(cid,&token,m.digest,1,false)?;check(state.close_chapter(cid,&token)?["closed"]==true,"native close")?;stage(v,"saved_partial_not_finished");
    let denied_target=state.chapter_target(unavailable_id)?;
    check(&denied_target.raw==unavailable&&denied_target.source==pin.source&&denied_target.manga_locator==locator.as_str()&&denied_target.chapter_locator==a.unavailable_chapter,"exact unavailable stored identity")?;
    let before=r.hits("Image",200);let response=request(host,b,r,Op::Chapter,json!({"chapter":denied_target.raw}),Target::Pages(chapter_target(locator,mid,&denied_target.chapter_locator,unavailable_id)),stop);
    if r.fixture.locked_metadata(){
        // Exact memberOnlyFree source code throws on needsLogin. An ordinary
        // empty successful manifest does not prove that specific lock refusal.
        check(response.is_err(),"locked member-only request did not refuse")?;
    }else if let Ok(bytes)=response{let parsed=parsed(bytes)?;check(parsed["pages"].as_array().is_none_or(|p|p.is_empty()),"unavailable produced pages")?;}
    if r.fixture.locked_metadata(){
        check(r.locked_metadata_hits()==1&&r.hits("Pages",403)==0&&r.hits("Pages",200)==2&&r.stats().expected_access_refusals==0,"exact Comici locked metadata refusal")?;
    }else{
        check(r.hits("Pages",403)==1&&r.hits("Pages",200)==1&&r.stats().expected_access_refusals==1,"explicit unavailable 403 refusal")?;
    }
    check(r.hits("Image",200)==before&&r.stats().denied==0&&r.stats().admitted.iter().enumerate().all(|(i,n)|*n==r.fixture.expected_first_route_hits(i)),"unavailable or exact per-route callback cardinality")?;
    stage(v,"unavailable_exact_no_media");
    Ok(Saved{mid,cid,token,digest:m.digest,generation:host.actor_binding().generation})
}
fn reopen(state:&mut NativeReaderState,host:&mut NativeContainedHost,b:&Arc<ManifestSourceBroker>,r:&Arc<CohortReplay>,d:&PolicyDescriptor,stop:&AtomicBool,v:&mut Value,pin:&CasePin,s:&Saved)->R<()>{
    check(host.actor_binding().generation!=s.generation,"fresh host generation")?;
    let t=state.chapter_target(s.cid)?;
    check(t.source==pin.source&&t.manga_locator==r.fixture.catalogue.exact_manga_locator&&t.chapter_locator==r.fixture.assertions.unlocked_chapter,"fresh stored identity")?;
    let m=manifest(host,b,r,pin,&t,s.mid,s.cid,stop)?;
    check(m.digest==s.digest,"reopened manifest changed")?;
    let mut changed=m.digest;changed[0]^=1;check(state.open_chapter(s.cid,ChapterManifest{source:&m.source,manga_locator:&m.manga_locator,chapter_locator:&m.chapter_locator,pages:m.pages.len(),digest:changed}).is_err(),"wrong manifest accepted")?;
    let session=open(state,s.cid,&m)?;let token=txt(&session,"session")?;
    check(token!=s.token&&session["lastPageRead"]==1&&session["isRead"]==false,"resume exact partial index")?;
    check(state.verify_current_page(s.cid,&s.token,m.digest,1).is_err(),"expired native session accepted")?;
    state.verify_current_page(s.cid,token,m.digest,1)?;decode(host,b,r,d,&m,s.mid,s.cid,1,stop)?;state.record_verified_page(s.cid,token,m.digest,1)?;
    check(r.hits("Image",200)==1&&r.image_hits(0)==0&&r.image_hits(1)==1&&r.hits("Pages",200)==1&&r.locked_metadata_hits()==0&&r.stats().denied==0&&r.stats().expected_access_refusals==0&&state.save_progress(s.cid,token,m.digest,1,true).is_err(),"reopen exact image only")?;
    check(state.close_chapter(s.cid,token)?["closed"]==true,"reopen close")?;stage(v,"fresh_reopen_exact_middle");Ok(())
}
#[test]
#[ignore="requires exact immutable signed distribution, ordinary hosted Windows and independently verified no-egress firewall"]
fn actual_generic_cohort_selected_source(){
    let key=std::env::var("TSUGI_COHORT_SOURCE").expect("exact source ID");
    let pin=f::RETRY_CASES.iter().find(|p|p.source==key).expect("exact admitted authored case");
    let mut receipt=json!({"source":pin.source,"family":pin.family,"package":pin.package,"version":pin.version,"asset_id":pin.asset_id,"jar_size":pin.size,"jar_sha256":pin.jar_sha,"fixture_sha256":pin.fixture_sha,"policy_sha256":pin.policy_sha,"live_provider":false,"rendered_ui":false,"activated":false,"popular_executed":false,"catalogue_mode":"unassigned","unavailable_mode":"unassigned","stages":{"signed_artifact":false,"closed_full_factory":false,"selected_source":false,"test_metadata_approval":false,"catalogue_scope_verified":false,"search_exact_unique_title_locator":false,"details_and_chapter_list":false,"exact_manifest":false,"first_native_decode":false,"middle_native_decode":false,"saved_partial_not_finished":false,"unavailable_exact_no_media":false,"first_host_reaped":false,"reopened_host_reaped":false,"fresh_reopen_exact_middle":false,"no_activation_or_durable_grant":false},"cleanup":false});
    let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||->R<()>{
        let data=Arc::new(Fixture::load(pin)?);
        receipt["catalogue_mode"]=json!(if data.search_only(){"search_only"}else if data.queryless_shared(){"queryless_shared_catalogue"}else{"popular_and_search"});
        receipt["unavailable_mode"]=json!(if data.locked_metadata(){"locked_metadata_refusal"}else{"http403"});
        let fixture=PathBuf::from(std::env::var_os("TSUGI_GENERIC_FACTORY_FIXTURE_ROOT").ok_or("fixture root")?);
        let runtime_root=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_RUNTIME_QA_ROOT").ok_or("runtime root")?);
        let index=bounded(&fixture,"index.json",1891428);check(index.len()==1891428&&sha(&index)==INDEX_SHA,"exact index")?;
        let parent=std::env::temp_dir().join("tsugi-generic-factory-qa");fs::create_dir(&parent).map_err(|_|"exclusive disposable root")?;
        let user=CurrentUser::get()?;let owned_runtime=parent.join("reader-runtime");user.create_root(&owned_runtime)?;user.verify(&owned_runtime,true)?;
        use std::io::Write;
        let marker=parent.join("owned-test-marker");let token=review_token()?;
        let mut mf=fs::OpenOptions::new().write(true).create_new(true).open(&marker).map_err(|_|"owned marker")?;mf.write_all(token.as_bytes()).map_err(|_|"owned marker")?;drop(mf);
        let sentinel=parent.join("unrelated-sentinel");let mut sf=fs::OpenOptions::new().write(true).create_new(true).open(&sentinel).map_err(|_|"owned sentinel")?;sf.write_all(b"unchanged sibling").map_err(|_|"owned sentinel")?;drop(sf);
        let profile=parent.join("reading-native");let (mut state,_)=crate::read_native_state_dispatch::open_private_reader(&profile)?;
        let sources=profile.join("reader-sources");user.create_root(&sources)?;user.verify(&sources,true)?;
        let runtime=Rc::new(TrustedRuntime::open_or_prepare(&runtime_root,&owned_runtime)?);
        let review=state.review_repository(REPO,&index)?;check(review.signer.as_deref()==Some(SIGNER),"exact signer")?;let consent=review.id().to_owned();state.commit_repository(review,&consent,true)?;
        let first_result=with_selected(&mut state,runtime.clone(),&sources,&fixture,pin,&data,&mut receipt,true,|state,h,b,r,d,stop,v|first(state,h,b,r,d,stop,v,pin));
        no_activation(&state);drop(state);
        let outcome=match first_result{
            Ok(saved)=>{
                let (mut state,_)=crate::read_native_state_dispatch::open_private_reader(&profile)?;
                let result=with_selected(&mut state,runtime.clone(),&sources,&fixture,pin,&data,&mut receipt,false,|state,h,b,r,d,stop,v|reopen(state,h,b,r,d,stop,v,pin,&saved));
                no_activation(&state);drop(state);result
            }
            Err(e)=>Err(e)
        };
        // Any launch or cleanup uncertainty quarantines the exclusive root.
        check(receipt["stages"]["first_host_reaped"]==true&&(receipt["stages"]["saved_partial_not_finished"]!=true||receipt["stages"]["unavailable_exact_no_media"]!=true||receipt["stages"]["reopened_host_reaped"]==true),"host cleanup uncertain")?;
        drop(runtime);
        check(fs::read_to_string(&marker).ok().as_deref()==Some(token.as_str())&&fs::read(&sentinel).ok().as_deref()==Some(b"unchanged sibling".as_slice()),"owned sentinel before cleanup")?;
        let mut budget=(0,0);safe_owned_tree(&profile,&mut budget,64*1024*1024);fs::remove_dir_all(&profile).map_err(|_|"profile cleanup")?;
        let mut budget=(0,0);safe_owned_tree(&owned_runtime,&mut budget,512*1024*1024);fs::remove_dir_all(&owned_runtime).map_err(|_|"runtime cleanup")?;
        check(fs::read_to_string(&marker).ok().as_deref()==Some(token.as_str())&&fs::read(&sentinel).ok().as_deref()==Some(b"unchanged sibling".as_slice()),"owned sentinel after cleanup")?;
        let mut budget=(0,0);safe_owned_tree(&parent,&mut budget,1024*1024);fs::remove_file(marker).map_err(|_|"marker cleanup")?;fs::remove_file(sentinel).map_err(|_|"sentinel cleanup")?;fs::remove_dir(&parent).map_err(|_|"exclusive root cleanup")?;
        check(!parent.exists(),"root remains")?;receipt["cleanup"]=json!(true);stage(&mut receipt,"no_activation_or_durable_grant");outcome
    }));
    let status=matches!(&result,Ok(Ok(())))&&receipt["cleanup"]==true&&receipt["stages"].as_object().is_some_and(|s|s.len()==STAGES.len()&&STAGES.iter().all(|key|s.get(*key).is_some_and(|v|v==true)));receipt["passed"]=json!(status);
    receipt["failure"]=json!(match result{Ok(Ok(())) if status=>None,Ok(Ok(()))=>Some("missing required stage"),Ok(Err(e))=>Some(e),Err(_)=>Some("panic; quarantine unless exact cleanup proven")});
    eprintln!("TSUGI_COHORT_RESULT {}",receipt);assert!(status,"selected cohort case failed");
}
#[test]
fn exact_catalogue_selection_refuses_duplicate_match(){
    let rows=json!([{"title":"Alias","url":"same"},{"title":"Chosen","url":"same"},{"title":"Chosen","url":"other"}]);
    assert_eq!(choose(&rows,"Chosen","same").unwrap()["url"],"same");
    assert!(choose(&json!([rows[1],rows[1]]),"Chosen","same").is_err());
    assert!(choose(&rows,"Chosen","different").is_err());
}
