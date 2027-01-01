
/*! Production native Reader actor. One selected admitted source, shared immutable
runtime, native SQLite state, verified local/offline bytes and bounded Work.
No Suwayomi start, HTTP bridge, renderer path or provider fallback. */
use crate::{
    bridge::ReadAction,
    read_tracker_provider::{TrackerActor,provider_from_id},
    read_native_state::updates::NativeLibraryUpdate,
    read_native_host_runtime::{NativePolicyCatalog,TrustedRuntime,NativeContainedHost},
    read_native_host_transport::{Op,UNREAPED,broker_lab::{BrokerPlan,Target,MangaTarget,ChapterTarget}},
    read_native_state::{NativeReaderState,NativeMihonImportReview,MangaInput,ChapterInput,ChapterManifest,HostChapterTarget,
        offline::{self,local::LocalImportReview,cleanup::NativeDownloadCleanupReview,worker::{NativeDownloadWorker,DownloadTransport,DownloadManifest,DownloadTick}},
        registry::artifact::production::{ActiveArtifact,PendingAdmission}},
    read_native_state_dispatch::{dispatch,open_private_reader},
    read_runtime::{PageImage,private_storage::CurrentUser},
    read_source_broker::{manifest::{PolicyDescriptor,ManifestSourceBroker,MediaOriginReview},profiles::StoredPageLocator},
};
use serde_json::{Value,json};
use sha2::{Sha256,Digest};
use std::{path::{Path,PathBuf},rc::Rc,sync::{Arc,atomic::{AtomicBool,Ordering}},time::{Instant,Duration},cell::RefCell};
const INVALID:&str="Reader returned invalid source metadata.";
const UNAVAILABLE:&str="This source has no current reviewed native request policy.";
const REVIEW:&str="Review this source's permissions before using it.";
const UNSUPPORTED:&str="This action is not supported by the native Reader yet.";
const CHANGED:&str="Reading session changed. Open the chapter again.";
type Result<T>=std::result::Result<T,&'static str>;
// Classify a closed set of native failures; never write arbitrary error text.
fn error_code(error:&str)->&'static str{
    match error{
        UNAVAILABLE|"This package/version/source set does not yet have a reviewed native source policy."|"The published JAR has no reviewed native source policy."|"The signer-verified JAR has no reviewed native source policy."=>"reviewed-policy",
        "This repository has no supported reviewed JAR. APK conversion is not available."=>"unsupported-jar",
        "This extension manifest exceeds native host identity limits."=>"identity-limit",
        "Reader extension artifact verification failed."=>"artifact-verification",
        "The repository signer is no longer approved."=>"repository-trust",
        "The Reader extension approval or source inventory changed. Review it again."=>"admission-changed",
        REVIEW|"Network origin requires review on a selected page."|"This page has no reviewed native media origin."=>"permission-or-origin-review",
        "Reader request cancelled."|"Extension acquisition cancelled."|"Extension installation cancelled."|"Media origin approval cancelled."=>"cancelled",
        CHANGED=>"session-changed",
        UNREAPED=>"unreaped-host",
        INVALID=>"invalid-metadata",
        "Native Reader host request failed."=>"host-request",
        "Reader image exceeded size limit."|"Reader image dimensions exceed limits."=>"image-limit",
        "Unsupported Reader image format."|"Animated Reader PNG is not supported."|"Animated Reader WebP is not supported."|"Animated Reader GIF is not supported."=>"image-format",
        "Invalid Reader PNG."|"Invalid Reader JPEG."|"Invalid Reader WebP."|"Invalid Reader GIF."|"Invalid Reader GIF dimensions."|"Reader GIF has no frames."|"Reader GIF decode failed."|"Reader image decode failed."=>"image-decode",
        _=>"native-failure",
    }
}
fn diagnose<T>(op:&'static str,stage:&'static str,result:Result<T>)->Result<T>{
    if let Err(error)=&result{
        let code=error_code(error);
        if code!="cancelled"{log::warn!("Native Reader op={} stage={} reason={}",op,stage,code);}
    }
    result
}
#[cfg(test)]
#[test]
fn diagnostic_codes_never_return_input(){
    assert_eq!(error_code(UNAVAILABLE),"reviewed-policy");
    assert_eq!(error_code(REVIEW),"permission-or-origin-review");
    assert_eq!(error_code("Invalid Reader PNG."),"image-decode");
    assert_eq!(error_code("authored unknown text containing private data"),"native-failure");
    assert_eq!(diagnose::<()>("authored-test","stage",Err(INVALID)),Err(INVALID));
}
fn selected_media_prompt(interactive:bool)->Result<()>{if interactive{Ok(())}else{Err("Network origin requires review on a selected page.")}}
fn check_stop(stop:&AtomicBool)->Result<()>{if stop.load(Ordering::Acquire){Err("Reader request cancelled.")}else{Ok(())}}
fn text<'a>(v:&'a Value,k:&str)->Result<&'a str>{v.get(k).and_then(Value::as_str).ok_or(INVALID)}
fn optional<'a>(v:&'a Value,k:&str)->Result<&'a str>{
    match v.get(k){None|Some(Value::Null)=>Ok(""),Some(Value::String(s))=>Ok(s),_=>Err(INVALID)}
}
fn parse_source(id:&str)->Result<i64>{
    let n=id.parse::<i64>().map_err(|_|INVALID)?;if n==0||n.to_string()!=id{Err(INVALID)}else{Ok(n)}
}
fn genre(v:&Value)->Result<Vec<&str>>{
    let s=optional(v,"genre")?;
    let result=s.split(',').map(str::trim).filter(|x|!x.is_empty()).collect::<Vec<_>>();
    if result.len()>128{return Err(INVALID)}Ok(result)
}
fn manga_input<'a>(source:&'a str,v:&'a Value,genres:&'a [&'a str])->Result<MangaInput<'a>>{
    Ok(MangaInput{source,locator:text(v,"url")?,title:text(v,"title")?,author:optional(v,"author")?,
        artist:optional(v,"artist")?,description:optional(v,"description")?,genres,raw:v.clone()})
}
fn chapter_input(v:&Value,order:usize)->Result<ChapterInput<'_>>{
    let number=match v.get("chapterNumber"){None|Some(Value::Null)=>None,Some(n)=>Some(n.as_f64().filter(|n|n.is_finite()).ok_or(INVALID)?)};
    let scanlator=optional(v,"scanlator")?;
    Ok(ChapterInput{locator:text(v,"url")?,name:text(v,"name")?,number,
        source_order:i32::try_from(order).map_err(|_|INVALID)?,scanlator:(!scanlator.is_empty()).then_some(scanlator),raw:v.clone()})
}

struct ActiveHost{
    artifact:ActiveArtifact,
    descriptor:PolicyDescriptor,
    host:NativeContainedHost,
    broker:Arc<ManifestSourceBroker>,
}
enum ImagePlan{Static(Target),Dynamic(MediaOriginReview)}
struct NativeTransport{
    package_root:PathBuf,owned_runtime:PathBuf,owned_sources:PathBuf,
    catalog:Option<Rc<NativePolicyCatalog>>,runtime:Option<Rc<TrustedRuntime>>,
    active:Option<ActiveHost>,last_used:Instant,switch_blocked:bool,
    #[cfg(test)] actor101_fixture:Option<(Arc<crate::read_source_broker::actor_fixture::ActorReplay>,PathBuf)>,
}
impl NativeTransport{
    fn catalog(&self)->Result<Rc<NativePolicyCatalog>>{self.catalog.clone().ok_or(UNAVAILABLE)}
    fn runtime(&mut self,stop:&AtomicBool)->Result<Rc<TrustedRuntime>>{
        check_stop(stop)?;
        if let Some(runtime)=self.runtime.as_ref(){runtime.verify_retained()?;return Ok(runtime.clone())}
        let runtime=Rc::new(TrustedRuntime::open_or_prepare(&self.package_root,&self.owned_runtime)?);
        self.runtime=Some(runtime.clone());check_stop(stop)?;Ok(runtime)
    }
    fn close(&mut self)->Result<()>{
        if let Some(active)=self.active.take(){if active.host.close().is_err(){self.switch_blocked=true;return Err("Reader source did not confirm shutdown. Reopen Tsugi before using another source.")}}
        if self.switch_blocked{return Err("Reader source did not confirm shutdown. Reopen Tsugi before using another source.")}
        Ok(())
    }
    fn close_if_source(&mut self,id:&str)->Result<()>{
        if self.active.as_ref().is_some_and(|a|a.host.source().to_string()==id){self.close()?}Ok(())
    }
    fn descriptor(&self,state:&NativeReaderState,source:&str)->Result<PolicyDescriptor>{
        state.descriptor_for_source(self.catalog()?.as_ref(),source)?.ok_or(UNAVAILABLE)
    }
    fn ensure(&mut self,state:&NativeReaderState,source:&str,stop:&AtomicBool)->Result<()>{
        check_stop(stop)?;if self.switch_blocked{return Err("Reader source did not confirm shutdown. Reopen Tsugi before using another source.")}
        let id=parse_source(source)?;
        let descriptor=match self.descriptor(state,source){Ok(d)=>d,Err(e)=>{let _=self.close();return Err(e)}};
        let reuse=self.active.as_ref().is_some_and(|a|a.host.source()==id&&
            state.validate_active_permission(&a.artifact,&descriptor).is_ok());
        if reuse{return Ok(())}
        self.close()?;
        let approval=state.load_source_permissions(&descriptor)?.ok_or(REVIEW)?;
        let mut artifact=state.active_artifact_for_source(approval)?;
        let runtime=self.runtime(stop)?;
        let (host,witness)=match runtime.launch_source(&artifact.launch_proof()?,&self.owned_sources,stop){Ok(v)=>v,Err(e)=>{if e==UNREAPED{self.switch_blocked=true;}return Err(e)}};
        let host=host.ok_or(INVALID)?;
        let validated=(||{
            state.validate_active_factory(&mut artifact,&witness)?;
            state.validate_active_permission(&artifact,&descriptor)?;
            ManifestSourceBroker::from_approved(&descriptor,artifact.policy_approval().as_broker_approval()).map(Arc::new).map_err(|_|UNAVAILABLE)
        })();
        let broker=match validated{Ok(b)=>b,Err(e)=>{if host.close().is_err(){self.switch_blocked=true;return Err(UNREAPED)}return Err(e)}};
        self.active=Some(ActiveHost{artifact,descriptor,host,broker});self.last_used=Instant::now();Ok(())
    }
    fn request(&mut self,state:&NativeReaderState,source:&str,op:Op,body:Value,target:Target,stop:&AtomicBool)->Result<Vec<u8>>{
        self.ensure(state,source,stop)?;
        let result=(||{
            let active=self.active.as_mut().ok_or(INVALID)?;
            // Revalidate exact current native DB source approval and current
            // catalog descriptor for every actual operation, including downloads.
            state.validate_active_permission(&active.artifact,&active.descriptor)?;
            let plan=BrokerPlan::Manifest{profile:active.broker.clone(),binding:active.host.actor_binding(),target,#[cfg(test)] replay:self.actor101_fixture.as_ref().map(|(r,_)|r.clone())};
            let bytes=serde_json::to_vec(&body).map_err(|_|INVALID)?;
            active.host.request(op,bytes,stop,Some(plan))
        })();
        self.last_used=Instant::now();
        if result.is_err(){let _=self.close();}
        result
    }
    fn metadata(&mut self,state:&NativeReaderState,source:&str,op:Op,body:Value,target:Target,stop:&AtomicBool)->Result<Value>{
        let bytes=self.request(state,source,op,body,target,stop)?;
        match serde_json::from_slice(&bytes){Ok(v)=>Ok(v),Err(_)=>{let _=self.close();Err(INVALID)}}
    }
    fn bound_chapter(state:&NativeReaderState,id:i32,target:&HostChapterTarget)->Result<ChapterTarget>{
        let current=state.chapter_target(id)?;
        if current.source!=target.source||current.manga_locator!=target.manga_locator||current.chapter_locator!=target.chapter_locator||current.raw!=target.raw{return Err(CHANGED)}
        let manga=state.chapter_manga_id(id)?;
        let m=state.manga_target(manga)?;
        if m.source!=target.source||m.locator!=target.manga_locator{return Err(CHANGED)}
        if matches!(target.source.as_str(),"2327480808438768017"|"3924688286823005722"){
            let (parent,chapter)=target.chapter_locator.split_once('/').ok_or(CHANGED)?;
            if parent!=m.locator||chapter.is_empty()||chapter.contains('/'){return Err(CHANGED)}
        }
        Ok(ChapterTarget{manga:MangaTarget{handle:manga,locator:m.locator},handle:id,locator:target.chapter_locator.clone()})
    }
    fn digest(&self,target:&HostChapterTarget,pages:&[Value])->Result<[u8;32]>{
        let active=self.active.as_ref().filter(|a|a.host.source().to_string()==target.source).ok_or(CHANGED)?;
        let bytes=serde_json::to_vec(&json!({"package":active.host.jar_sha(),"source":target.source,
            "manga":target.manga_locator,"chapter":target.chapter_locator,"pages":pages})).map_err(|_|INVALID)?;
        Ok(Sha256::digest(&bytes).into())
    }
    fn manifest(&mut self,state:&NativeReaderState,id:i32,target:&HostChapterTarget,stop:&AtomicBool)->Result<DownloadManifest>{
        let bound=Self::bound_chapter(state,id,target)?;
        let value=diagnose("chapter","manifest-request",self.metadata(state,&target.source,Op::Chapter,json!({"chapter":target.raw}),Target::Pages(bound),stop))?;
        let pages=diagnose("chapter","manifest-shape",value["pages"].as_array().ok_or(INVALID))?.clone();
        let digest=self.digest(target,&pages)?;
        let result=DownloadManifest{source:target.source.clone(),manga_locator:target.manga_locator.clone(),
            chapter_locator:target.chapter_locator.clone(),pages,digest};
        diagnose("chapter","manifest-validation",result.validate(target))?;Ok(result)
    }
    fn prepare_page(&mut self,state:&NativeReaderState,id:i32,manifest:&DownloadManifest,index:usize,stop:&AtomicBool)->Result<(Value,ImagePlan)>{
        let target=state.chapter_target(id)?;
        if target.source!=manifest.source||target.manga_locator!=manifest.manga_locator||target.chapter_locator!=manifest.chapter_locator{return Err(CHANGED)}
        manifest.validate(&target)?;
        self.ensure(state,&target.source,stop)?;
        if self.digest(&target,&manifest.pages)?!=manifest.digest{return Err(CHANGED)}
        let bound=Self::bound_chapter(state,id,&target)?;
        let page=manifest.pages.get(index).ok_or(CHANGED)?.clone();
        let active=self.active.as_ref().ok_or(CHANGED)?;
        state.validate_active_permission(&active.artifact,&active.descriptor)?;
        if active.descriptor.reviewable_media(){
            let binding=active.host.actor_binding();
            let review=active.broker.review_media_origin(&binding,StoredPageLocator{
                source:binding.source,package_sha256:binding.package_sha256,generation:binding.generation,
                manga_handle:bound.manga.handle,chapter_handle:bound.handle,manga_locator:&bound.manga.locator,
                chapter_locator:&bound.locator,manifest_digest:manifest.digest,pages:&manifest.pages,slot:index,
            }).map_err(|_|"This page has no reviewed native media origin.")?;
            Ok((json!({"page":page}),ImagePlan::Dynamic(review)))
        }else{
            Ok((json!({"page":page}),ImagePlan::Static(Target::Image{chapter:bound,manifest_digest:manifest.digest,pages:manifest.pages.clone(),slot:index})))
        }
    }

}
impl DownloadTransport for NativeTransport{
    // Production is always state-aware; the shared worker's legacy-style
    // helper methods cannot authorize a native source request.
    fn fetch_manifest(&mut self,_:&HostChapterTarget,_:&AtomicBool)->Result<DownloadManifest>{Err(UNSUPPORTED)}
    fn fetch_page(&mut self,_:&DownloadManifest,_:usize,_:&AtomicBool)->Result<Vec<u8>>{Err(UNSUPPORTED)}
    fn fetch_manifest_for(&mut self,state:&NativeReaderState,id:i32,target:&HostChapterTarget,stop:&AtomicBool)->Result<DownloadManifest>{
        self.manifest(state,id,target,stop)
    }
    fn fetch_page_for(&mut self,state:&NativeReaderState,id:i32,manifest:&DownloadManifest,index:usize,stop:&AtomicBool)->Result<Vec<u8>>{
        let (body,plan)=self.prepare_page(state,id,manifest,index,stop)?;
        let target=match plan{ImagePlan::Static(target)=>target,ImagePlan::Dynamic(review)=>{
            let active=self.active.as_ref().ok_or(CHANGED)?;
            let approval=state.load_manifest_media_origin(&active.descriptor,&review)?.ok_or("Open the chapter and approve its media origin before downloading.")?;
            state.validate_manifest_media_approval(&active.descriptor,&review,&approval)?;
            Target::DynamicImage{review,approval}
        }};
        self.request(state,&manifest.source,Op::Page,body,target,stop)
    }
}

#[derive(Debug)]
pub struct DeliveredPage{pub chapter_id:i32,pub token:String,pub digest:[u8;32],pub index:usize}
pub enum NativeReaderResponse{Data{value:Value,clear_image:bool},Cover(PageImage),Page{image:PageImage,delivery:DeliveredPage}}
fn data(value:Value)->Result<NativeReaderResponse>{Ok(NativeReaderResponse::Data{value,clear_image:false})}
struct OpenSession{id:i32,source:String,token:String,digest:[u8;32],manifest:Option<DownloadManifest>,page_count:usize}
pub struct NativeReaderActor{
    state:NativeReaderState,transport:NativeTransport,downloads:PathBuf,profile:PathBuf,tracker:Option<TrackerActor>,updates:NativeLibraryUpdate,
    session:Option<OpenSession>,worker:NativeDownloadWorker,download_pending:bool,download_blocked:bool,
    local_review:Option<LocalImportReview>,cleanup_review:Option<NativeDownloadCleanupReview>,pending_mihon:Option<NativeMihonImportReview>,pending_admission:Option<PendingAdmission>,download_error:Option<&'static str>,
}
impl NativeReaderActor{
    pub fn open(package_root:&Path,profile:&Path)->Result<Self>{
        let (mut state,downloads)=open_private_reader(profile)?;
        let cleanup_recovery_error=state.recover_cleanup_intents(&downloads).err();
        // Existing explicitly enabled automatic tracker work may resume, but
        // merely opening a local Reader never creates an account or network call.
        let tracker=if std::fs::symlink_metadata(profile.join(".tsugi-tracker-v1.dpapi")).is_ok(){
            match TrackerActor::open(profile){Ok(v)=>Some(v),Err(_)=>{log::warn!("Native tracker storage unavailable");None}}
        }else{None};
        let owned_runtime=profile.join("reader-runtime");let owned_sources=profile.join("reader-sources");
        let user=CurrentUser::get()?;for root in [&owned_runtime,&owned_sources]{user.create_root(root)?;user.verify(root,true)?;}
        let catalog_root=package_root.parent().ok_or(UNAVAILABLE)?.join("reader-policies");
        // Invalid source catalog cannot disable local/offline reading. It
        // leaves all unproved packages unavailable and no source can launch.
        let catalog=match NativePolicyCatalog::load(&catalog_root){Ok(v)=>v.map(Rc::new),Err(_)=>{log::warn!("Reader reviewed source policy catalog refused");None}};
        Ok(Self{state,transport:NativeTransport{package_root:package_root.to_owned(),owned_runtime,owned_sources,
            catalog,runtime:None,active:None,last_used:Instant::now(),switch_blocked:false,#[cfg(test)] actor101_fixture:None},downloads,profile:profile.to_owned(),tracker,updates:NativeLibraryUpdate::default(),session:None,worker:NativeDownloadWorker::new(),
            download_pending:true,download_blocked:false,local_review:None,cleanup_review:None,pending_mihon:None,pending_admission:None,download_error:cleanup_recovery_error})
    }
 pub fn review_local(&mut self,path:&Path,stop:&AtomicBool)->Result<Value>{
  self.local_review=None;
  if self.has_open_chapter(){return Err("Close the current Reader chapter before importing a comic.")}
  let review=self.state.review_local_import_with_stop(&self.downloads,path,stop)?;
  let preview=review.preview();self.local_review=Some(review);Ok(preview)
 }
 pub fn clear_local_review(&mut self){self.local_review=None;}
 pub fn cancel_local(&mut self,id:String)->Result<Value>{
  if id.len()!=32||!id.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')){return Err(CHANGED)}
  let cancelled=self.local_review.as_ref().is_some_and(|r|r.id()==id);
  if cancelled{self.local_review=None;}
  Ok(json!({"reviewId":id,"cancelled":cancelled}))
 }
 pub fn apply_local(&mut self,id:String,stop:&AtomicBool,confirm:impl FnOnce(&str)->bool)->Result<Value>{
  if self.has_open_chapter(){return Err("Close the current Reader chapter before importing a comic.")}
  if !self.local_review.as_ref().is_some_and(|r|r.id()==id){return Err("The CBZ import review expired or changed. Choose the archive again.")}
  let review=self.local_review.take().ok_or(CHANGED)?;
  if !confirm(review.description()){return Ok(json!({"reviewId":id,"status":"cancelled"}))}
  if stop.load(Ordering::Acquire){return Err("Reader request cancelled.")}
  self.state.apply_local_import_with_stop(&self.downloads,review,&id,stop)
 }
    pub fn has_open_chapter(&self)->bool{self.session.is_some()}
    pub fn has_download_work(&self)->bool{self.cleanup_review.is_none()&&self.download_pending&&!self.session.as_ref().is_some_and(|s|s.manifest.is_some())}
    pub fn close_for_other_engine(&mut self)->Result<()>{
        if self.has_open_chapter(){return Err("Close the current Reader chapter first.")}
        self.transport.close()
    }
    fn invalidate_session(&mut self){
        if let Some(s)=self.session.take(){let _=self.state.close_chapter(s.id,&s.token);}
    }
    fn ensure_tracker(&mut self)->Result<()>{
        if self.tracker.is_none(){self.tracker=Some(TrackerActor::open(&self.profile)?);}
        Ok(())
    }
    fn tracker_guard(&self)->Result<()>{if let Some(t)=self.tracker.as_ref(){t.guard_change()?;}Ok(())}
    fn idle_metadata_mutation(&self)->Result<()>{
        if self.session.is_some()||self.updates.running()||self.state.download_status()?["queue"].as_array().is_some_and(|q|!q.is_empty()){
            return Err("Close the current chapter and finish or cancel Reader downloads and library updates first.")
        }
        self.tracker_guard()
    }
    pub fn shutdown_for_update(&mut self)->Result<()>{
        self.tracker_guard()?;
        if self.has_open_chapter(){return Err("Close the current Reader chapter before installing the update.")}
        if self.state.download_status()?["state"]=="STARTED"{return Err("Pause or finish Reader downloads before installing the update.")}
        self.transport.close()
    }
    pub fn tick(&mut self,stop:&AtomicBool){
        if self.cleanup_review.as_ref().is_some_and(NativeDownloadCleanupReview::expired){self.cleanup_review=None;}
        if self.cleanup_review.is_some(){return}
        if self.has_download_work(){
            let r=self.worker.tick(&mut self.state,&self.downloads,&mut self.transport,stop);
            self.download_pending=match r{
                Ok(DownloadTick::Idle|DownloadTick::Paused|DownloadTick::Stopped)=>false,
                Ok(DownloadTick::Failed{message,..})=>{self.download_error=Some(message);true},Ok(_)=>true,
                Err(e)=>{self.download_error=Some(e);self.download_blocked=true;false}
            };
        }
        else if self.session.is_none()&&!self.download_pending&&!stop.load(Ordering::Acquire){
            if let Some(id)=self.updates.next(){
                let success=(||->Result<bool>{
                    self.tracker_guard()?;
                    let v=self.state.cached_manga(id)?;
                    if v["manga"]["inLibrary"]!=true||self.state.is_local_manga(id)?{return Ok(false)}
                    let target=self.state.manga_target(id)?;
                    let d=self.transport.descriptor(&self.state,&target.source)?;
                    let Some(p)=self.state.load_source_permissions(&d)? else{return Ok(false)};
                    if p.capabilities()&4==0{return Ok(false)}
                    match self.manga(id,stop)?{NativeReaderResponse::Data{value,..}=>Ok(value["cachedOnly"]!=true),_=>Ok(false)}
                })().unwrap_or(false);
                if self.updates.finish(id,success).is_err(){log::warn!("Native library update queue changed");}
            }
        }
        if let Some(t)=self.tracker.as_mut(){t.native_tick(&self.state);}
        if self.session.is_none()&&!self.download_pending&&!self.updates.running()&&self.transport.last_used.elapsed()>=Duration::from_secs(30){let _=self.transport.close();}
    }
    fn guard_source(&self,source:&str)->Result<()>{
        if self.session.as_ref().is_some_and(|s|s.manifest.is_some()&&s.source!=source){Err("Close the current Reader chapter before switching sources.")}else{Ok(())}
    }
    fn catalogue(&mut self,source:String,page:u32,mode:String,query:Option<String>,stop:&AtomicBool)->Result<NativeReaderResponse>{
        if source=="0"{return data(self.state.local_catalogue(page,&mode,query.as_deref())?)}
        self.guard_source(&source)?;
        let query=query.unwrap_or_default();
        if !(1..=1000).contains(&page)||!matches!(mode.as_str(),"popular"|"search")||query.len()>1200||
            query.chars().count()>300||query.chars().any(char::is_control)||(mode=="search"&&query.is_empty())||(mode=="popular"&&!query.is_empty()){return Err(UNSUPPORTED)}
        let target=Target::Catalogue{page,search:(mode=="search").then(||query.clone())};
        let v=self.transport.metadata(&self.state,&source,Op::Catalogue,json!({"mode":mode,"page":page,"query":query}),target,stop)?;
        let rows=v["mangas"].as_array().filter(|r|r.len()<=256).ok_or(INVALID)?;
        let genres=rows.iter().map(genre).collect::<Result<Vec<_>>>()?;
        let inputs=rows.iter().zip(&genres).map(|(r,g)|manga_input(&source,r,g)).collect::<Result<Vec<_>>>()?;
        let ids=self.state.upsert_mangas(&source,&inputs)?;
        data(self.state.catalogue(&source,&ids,v["hasNextPage"].as_bool().ok_or(INVALID)?)?)
    }
    fn manga(&mut self,id:i32,stop:&AtomicBool)->Result<NativeReaderResponse>{
        if self.state.is_local_manga(id)?{return data(self.state.cached_manga(id)?)}
        let target=self.state.manga_target(id)?;self.guard_source(&target.source)?;
        let descriptor=self.transport.descriptor(&self.state,&target.source);
        if descriptor.as_ref().ok().and_then(|d|self.state.load_source_permissions(d).ok().flatten()).is_none(){
            let _=self.transport.close_if_source(&target.source);
            let mut cached=self.state.cached_manga(id)?;cached["cachedOnly"]=json!(true);
            cached["sourceUnavailable"]=json!("Source permission or current reviewed route is unavailable.");return data(cached)
        }
        let v=self.transport.metadata(&self.state,&target.source,Op::Manga,json!({"manga":target.raw,"chapters":[],"fetchDetails":true,"fetchChapters":true}),
            Target::Details(MangaTarget{handle:id,locator:target.locator.clone()}),stop)?;
        let m=v.get("manga").ok_or(INVALID)?;
        if text(m,"url")?!=target.locator{return Err(INVALID)}
        let genres=genre(m)?;let input=manga_input(&target.source,m,&genres)?;
        let chapters=v["chapters"].as_array().filter(|a|a.len()<=100000).ok_or(INVALID)?;
        let rows=chapters.iter().enumerate().map(|(i,c)|chapter_input(c,i)).collect::<Result<Vec<_>>>()?;
        self.tracker_guard()?;
        if self.state.upsert_manga(input)?!=id{return Err(INVALID)}
        self.state.upsert_chapters_observed(id,&target.source,&target.locator,&rows)?;
        data(self.state.cached_manga(id)?)
    }
    fn chapter(&mut self,id:i32,stop:&AtomicBool)->Result<NativeReaderResponse>{
        if self.has_open_chapter(){return Err("Close the current Reader chapter first.")}
        if self.state.is_local_chapter(id)?{
            let _=self.transport.close();
            let (value,digest)=self.state.open_local_chapter_with_manifest(&self.downloads,id)?;
            let count=value["pageCount"].as_u64().and_then(|v|usize::try_from(v).ok()).filter(|v|*v>0).ok_or(INVALID)?;
            let token=text(&value,"session")?.to_owned();
            self.session=Some(OpenSession{id,source:"0".into(),token,digest,manifest:None,page_count:count});
            return Ok(NativeReaderResponse::Data{value,clear_image:true})
        }
        let target=self.state.chapter_target(id)?;
        let (count,digest,manifest)=if self.state.has_archive_receipt(id)?{
            let _=self.transport.close();
            if !self.state.has_completed_archive(id)?{return Err("Downloaded chapter needs repair. Retry it in Downloads.")}
            let (count,hash)=self.state.offline_pages(&self.downloads,id)?;(count,hash,None)
        }else{
            let m=self.transport.manifest(&self.state,id,&target,stop)?;(m.pages.len(),m.digest,Some(m))
        };
        let value=self.state.open_chapter(id,ChapterManifest{source:&target.source,manga_locator:&target.manga_locator,chapter_locator:&target.chapter_locator,pages:count,digest})?;
        let token=text(&value,"session")?.to_owned();
        self.session=Some(OpenSession{id,source:target.source,token,digest,manifest,page_count:count});
        Ok(NativeReaderResponse::Data{value,clear_image:true})
    }
    fn page(&mut self,id:i32,index:usize,interactive:bool,stop:&AtomicBool,confirm:&mut impl FnMut(&str,&str)->bool)->Result<NativeReaderResponse>{
        let s=self.session.as_ref().filter(|s|s.id==id&&index<s.page_count).ok_or(CHANGED)?;
        let token=s.token.clone();let digest=s.digest;
        self.state.verify_current_page(id,&token,digest,index)?;
        let remote=s.manifest.is_some();
        let bytes=if let Some(manifest)=s.manifest.as_ref(){
            let (body,plan)=diagnose("page","prepare-image",self.transport.prepare_page(&self.state,id,manifest,index,stop))?;
            let target=match plan{ImagePlan::Static(target)=>target,ImagePlan::Dynamic(review)=>{
                let active=self.transport.active.as_ref().ok_or(CHANGED)?;
                let approval=match self.state.load_manifest_media_origin(&active.descriptor,&review)?{
                    Some(approved)=>approved,
                    None=>{
                        selected_media_prompt(interactive)?;
                        self.state.approve_manifest_media_origin(&active.descriptor,&review,|description|{
                            confirm("Tsugi source media origin",description)&&!stop.load(Ordering::Acquire)
                        })?.ok_or("Media origin approval cancelled.")?
                    }
                };
                self.state.verify_current_page(id,&token,digest,index)?;
                self.state.validate_manifest_media_approval(&active.descriptor,&review,&approval)?;
                Target::DynamicImage{review,approval}
            }};
            self.transport.request(&self.state,&manifest.source,Op::Page,body,target,stop)?
        }else{self.state.offline_page(&self.downloads,id,index)?};
        let decoded=if remote{diagnose("page","native-image-decode",offline::validate_image(&bytes))?}else{offline::validate_image(&bytes)?};
        Ok(NativeReaderResponse::Page{image:PageImage{mime:decoded.mime,bytes},delivery:DeliveredPage{chapter_id:id,token,digest,index}})
    }
    fn cover(&mut self,id:i32)->Result<NativeReaderResponse>{
        if !self.state.is_local_manga(id)?{return Err("This source has no reviewed native cover request.")}
        let bytes=self.state.local_cover(&self.downloads,id)?;let decoded=offline::validate_image(&bytes)?;
        Ok(NativeReaderResponse::Cover(PageImage{mime:decoded.mime,bytes}))
    }
    pub fn record_delivered(&mut self,del:DeliveredPage)->Result<()>{
        self.state.record_verified_page(del.chapter_id,&del.token,del.digest,del.index)
    }
    fn install(&mut self,action:&ReadAction,stop:&AtomicBool,confirm:&mut impl FnMut(&str,&str)->bool)->Result<NativeReaderResponse>{
        if self.has_open_chapter(){return Err("Close the current Reader chapter before changing extensions.")}
        let (package,is_update)=match action{ReadAction::InstallExtension{package}=>(package,false),ReadAction::UpdateExtension{package}=>(package,true),_=>return Err(INVALID)};
        if self.pending_admission.as_ref().is_some_and(|p|p.package()==package&&p.is_update()==is_update){
            self.transport.close()?;check_stop(stop)?;
            let value=diagnose("extension","atomic-activation",self.pending_admission.as_mut().ok_or(INVALID)?.commit(&mut self.state))?;
            self.pending_admission=None;return data(value)
        }
        self.pending_admission=None;
        self.transport.close()?;
        let catalog=self.transport.catalog()?;let runtime=self.transport.runtime(stop)?;
        #[cfg(test)]
        let acquired=if let Some((replay,root))=self.transport.actor101_fixture.as_ref(){
            if is_update||package.as_str()!=replay.pin().package{Err(INVALID)}
            else{self.state.acquire_actor101_fixture(root,&runtime,&catalog,replay.pin())}
        }else{self.state.acquire_keiyoushi_passive(action,&runtime,&catalog,stop)};
        #[cfg(not(test))]
        let acquired=self.state.acquire_keiyoushi_passive(action,&runtime,&catalog,stop);
        let (passive,descriptors)=diagnose("extension","passive-acquisition",acquired)?;
        let mut approved=self.state.approve_install(passive,&catalog,&descriptors,|description|confirm("Tsugi extension installation",description)&&!stop.load(Ordering::Acquire))?.ok_or("Extension installation cancelled.")?;
        self.transport.close()?;check_stop(stop)?;
        let (host,witness)=match runtime.launch_source(&approved.launch_proof()?,&self.transport.owned_sources,stop){Ok(v)=>v,Err(e)=>{if e==UNREAPED{self.transport.switch_blocked=true;}return Err(e)}};
        if host.is_some()||!witness.is_closed_admission(){return Err(INVALID)}
        let pending=diagnose("extension","factory-witness",self.state.pair_contained(approved,&catalog,&descriptors,&witness))?;
        check_stop(stop)?;self.pending_admission=Some(pending);
        let value=diagnose("extension","atomic-activation",self.pending_admission.as_mut().ok_or(INVALID)?.commit(&mut self.state))?;
        self.pending_admission=None;data(value)
    }
    fn source_permissions(&mut self,source:String,review:bool,stop:&AtomicBool,confirm:&mut impl FnMut(&str,&str)->bool)->Result<NativeReaderResponse>{
        let descriptor=match self.transport.catalog.as_ref(){
            Some(c)=>self.state.descriptor_for_source(c,&source)?,
            None=>None,
        };
        let Some(descriptor)=descriptor else{return data(self.state.source_permission_unavailable(&source)?)};
        if !review{return data(self.state.source_permission_status(&descriptor)?)}
        if self.has_open_chapter(){return Err("Close the current Reader chapter before changing source permissions.")}
        self.transport.close_if_source(&source)?;
        let confirm=RefCell::new(confirm);
        self.state.approve_source_permissions(&descriptor,
            |description|confirm.borrow_mut()("Tsugi source metadata access",description)&&!stop.load(Ordering::Acquire),
            |description|confirm.borrow_mut()("Tsugi source media access",description)&&!stop.load(Ordering::Acquire))?;
        data(self.state.source_permission_status(&descriptor)?)
    }
    pub fn execute_with_confirm(&mut self,action:ReadAction,stop:&AtomicBool,mut confirm:impl FnMut(&str,&str)->bool)->Result<NativeReaderResponse>{
        check_stop(stop)?;
        if self.cleanup_review.as_ref().is_some_and(NativeDownloadCleanupReview::expired){self.cleanup_review=None;}
        // Mutations which can invalidate a pending cleanup or tracker proof
        // must not race an automatic queued write or archive review.
        if matches!(&action,ReadAction::SetLibrary{..}|ReadAction::ChapterFlags{..}|ReadAction::RestoreMangaProgress{..}|ReadAction::ApplyMihonImport{..}|ReadAction::DeviceSyncPair{..}|ReadAction::DeviceSyncNow|ReadAction::DeviceSyncDisconnect|ReadAction::InstallExtension{..}|ReadAction::UpdateExtension{..}|ReadAction::UninstallExtension{..}|ReadAction::TrackerBind{..}|ReadAction::TrackerUnbind{..}|ReadAction::TrackerLogout{..}){
            self.tracker_guard()?;
        }
        if matches!(&action,ReadAction::Chapter{..}|ReadAction::SetLibrary{..}|ReadAction::ChapterFlags{..}|ReadAction::EnqueueDownloads{..}|ReadAction::RetryDownloads{..}|ReadAction::StartLibraryUpdate|ReadAction::UninstallExtension{..}|ReadAction::DeviceSyncNow|ReadAction::ApplyMihonImport{..}|ReadAction::RestoreMangaProgress{..}){self.cleanup_review=None;}
        let monitored=match &action{
            ReadAction::Catalogue{..}|ReadAction::GlobalCatalogue{..}=>Some("catalogue"),
            ReadAction::Extensions{..}|ReadAction::RefreshExtensions=>Some("extension-catalogue"),
            ReadAction::InstallExtension{..}|ReadAction::UpdateExtension{..}=>Some("extension"),
            ReadAction::Manga{..}=>Some("details"),ReadAction::Chapter{..}=>Some("chapter"),
            ReadAction::Page{..}=>Some("page"),_=>None,
        };
        let result=self.execute_inner(action,stop,&mut confirm);
        let result=if let Some(op)=monitored{diagnose(op,"operation",result)}else{result};
        if self.transport.active.is_none()&&self.session.as_ref().is_some_and(|s|s.manifest.is_some()){self.invalidate_session()}
        result
    }
    fn execute_inner(&mut self,action:ReadAction,stop:&AtomicBool,confirm:&mut impl FnMut(&str,&str)->bool)->Result<NativeReaderResponse>{
        match action{
            ReadAction::Prepare=>data(json!({"ready":true})),
            ReadAction::Status=>data(json!({"version":"native-reader","nativeReaderRegistry":true,"nativeReaderDeviceSync":true,"nativeReaderTracking":true,"nativeReaderLibraryUpdates":true})),
            ReadAction::DeviceSyncStatus=>data(self.state.device_sync_status()?),
            ReadAction::DeviceSyncPair{server,token}=>{
                self.idle_metadata_mutation()?;self.transport.close()?;
                data(self.state.pair_device_sync(&server,token.into_inner(),stop,|m|confirm("Tsugi reading device sync",m))?)
            },
            ReadAction::DeviceSyncNow=>{
                self.idle_metadata_mutation()?;self.transport.close()?;
                data(self.state.sync_device_now(stop)?)
            },
            ReadAction::DeviceSyncDisconnect=>{
                self.idle_metadata_mutation()?;
                if !confirm("Tsugi reading device sync","Disconnect the stored device key? Reading data and remote account contents remain."){return data(json!({"status":"cancelled"}))}
                check_stop(stop)?;self.transport.close()?;data(self.state.disconnect_device_sync()?)
            },
            ReadAction::Updates=>data(self.state.library_updates()?),
            ReadAction::LibraryUpdateStatus=>data(self.updates.status()),
            ReadAction::StartLibraryUpdate=>data(self.updates.start(&self.state)?),
            ReadAction::TrackRecords{manga_id}=>data(self.state.tracker_native_records(manga_id)?),
            ReadAction::Trackers=>{self.ensure_tracker()?;data(self.tracker.as_ref().ok_or(UNSUPPORTED)?.native_trackers())},
            ReadAction::AutoTrackerStatus{manga_id}=>{self.ensure_tracker()?;data(self.tracker.as_ref().ok_or(UNSUPPORTED)?.status(manga_id))},
            ReadAction::TrackerSearch{id,query}=>{self.ensure_tracker()?;data(self.tracker.as_ref().ok_or(UNSUPPORTED)?.native_search(provider_from_id(id)?,&query)?)},
            ReadAction::TrackerBind{manga_id,id,remote_id}=>{
                let remote=remote_id.parse::<u32>().ok().filter(|v|*v>0&&v.to_string()==remote_id).ok_or("Invalid tracker title identity.")?;
                self.ensure_tracker()?;
                data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.native_bind_record(&mut self.state,manga_id,provider_from_id(id)?,remote,|m|confirm("Tsugi tracker link",m)&&!stop.load(Ordering::Acquire))?)
            },
            ReadAction::TrackerUnbind{manga_id,record_id}=>{
                self.ensure_tracker()?;data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.native_unbind_record(&mut self.state,manga_id,record_id)?)
            },
            ReadAction::AutoTrackerConnect{id,token}=>{
                self.ensure_tracker()?;data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.connect(provider_from_id(id)?,token.into_inner(),|m|confirm("Tsugi tracker account",m)&&!stop.load(Ordering::Acquire))?)
            },
            ReadAction::AutoTrackerEnable{id,enabled}=>{
                self.ensure_tracker()?;
                if enabled&&!confirm("Tsugi automatic tracker","Enable automatic updates of explicitly linked chapters for this account?"){return data(json!({"status":"cancelled"}))}
                check_stop(stop)?;data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.enable(provider_from_id(id)?,enabled)?)
            },
            ReadAction::AutoTrackerDisconnect{id}|ReadAction::TrackerLogout{id}=>{
                self.ensure_tracker()?;
                if !confirm("Tsugi tracker account","Disconnect this tracker account? Local reading data and remote list entries stay unchanged."){return data(json!({"status":"cancelled"}))}
                check_stop(stop)?;data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.disconnect(provider_from_id(id)?)?)
            },
            ReadAction::AutoTrackerBind{manga_id,record_id,id}=>{
                self.ensure_tracker()?;data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.native_bind_automatic(&self.state,manga_id,record_id,provider_from_id(id)?,|m|confirm("Tsugi automatic tracker",m)&&!stop.load(Ordering::Acquire))?)
            },
            ReadAction::AutoTrackerUnbind{manga_id,record_id}=>{
                self.ensure_tracker()?;data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.unbind(manga_id,record_id)?)
            },
            ReadAction::AutoTrackerRetry{id}=>{
                self.ensure_tracker()?;data(self.tracker.as_mut().ok_or(UNSUPPORTED)?.retry(provider_from_id(id)?)?)
            },
            ReadAction::TrackerLogin{..}=>Err("Native Reader uses an explicit tracker access token. Connect it in automatic tracking settings."),
            ReadAction::CopyTrackerBinding{..}|ReadAction::TrackerSync{..}=>Err("Native Reader does not guess or create remote tracker entries. Link the exact existing title instead."),
            ReadAction::Progress{chapter_id,session,index,finished}=>{
                let digest=self.session.as_ref().filter(|s|s.id==chapter_id&&s.token==session).map(|s|s.digest).ok_or(CHANGED)?;
                let mut value=self.state.save_progress(chapter_id,&session,digest,index,finished)?;
                if finished{if let Some(t)=self.tracker.as_mut(){if t.native_completed(&self.state,chapter_id,&session,digest,index).is_err(){value["trackingWarning"]=json!("Reading progress saved; automatic tracker could not queue this completion.");}}}
                data(value)
            },
            action@ReadAction::AddStore{..}=>{
                let confirm=RefCell::new(confirm);
                data(self.state.add_native_repository(&action,stop,
                    |description|confirm.borrow_mut()("Tsugi repository origin",description)&&!stop.load(Ordering::Acquire),
                    |description|confirm.borrow_mut()("Tsugi reading repository",description)&&!stop.load(Ordering::Acquire))?)
            },
            action@ReadAction::RefreshExtensions=>data(self.state.refresh_native_repositories(&action,stop)?),
            action@ReadAction::Extensions{..}=>data(self.state.extensions_with_catalog(action,self.transport.catalog.as_deref())?),
            ReadAction::Sources|ReadAction::SourceInventory=>{
                let mut value=self.state.inventory_with_catalog(self.transport.catalog.as_deref())?;
                if let Some(rows)=value["nodes"].as_array_mut(){for row in rows{row["supportsLatest"]=json!(false);row["isConfigurable"]=json!(false);}}
                data(value)
            },
            action@ReadAction::InstallExtension{..}|action@ReadAction::UpdateExtension{..}=>self.install(&action,stop,confirm),
            ReadAction::UninstallExtension{package}=>{
                if self.has_open_chapter(){return Err("Close the current Reader chapter before changing extensions.")}
                if !confirm("Tsugi extension removal",&format!("Deactivate {package}? Your library, reading progress and downloaded files are kept.")){return data(json!({"status":"cancelled"}))}
                check_stop(stop)?;self.transport.close()?;self.pending_admission=None;
                data(self.state.uninstall_native_extension(&ReadAction::UninstallExtension{package})?)
            },
            ReadAction::RemoveStore{index}=>{
                if self.has_open_chapter(){return Err("Close the current Reader chapter before changing repositories.")}
                self.transport.close()?;self.pending_admission=None;data(self.state.remove_repository(&index)?)
            },
            ReadAction::SourcePermissions{source}=>self.source_permissions(source,false,stop,confirm),
            ReadAction::ReviewSourcePermissions{source}=>self.source_permissions(source,true,stop,confirm),
            ReadAction::RevokeSourcePermissions{source}=>{
                let affected=self.session.as_ref().is_some_and(|s|s.source==source&&s.manifest.is_some());
                if affected{self.invalidate_session();}
                self.transport.close_if_source(&source)?;
                let revoked=self.state.revoke_source_permissions(&source)?;
                Ok(NativeReaderResponse::Data{value:json!({"source":source,"revoked":revoked}),clear_image:affected})
            },
            ReadAction::Catalogue{source,page,mode,query}=>self.catalogue(source,page,mode,query,stop),
            ReadAction::GlobalCatalogue{source,query}=>self.catalogue(source,1,"search".into(),Some(query),stop),
            ReadAction::Manga{id}=>self.manga(id,stop),
            ReadAction::Chapter{id}=>self.chapter(id,stop),
            ReadAction::Page{chapter_id,index,interactive}=>self.page(chapter_id,index,interactive,stop,confirm),
            ReadAction::Cover{id}=>self.cover(id),
            ReadAction::CloseChapter{chapter_id,session}=>{
                let value=self.state.close_chapter(chapter_id,&session)?;let closed=value["closed"]==true;
                if closed{self.session=None;}Ok(NativeReaderResponse::Data{value,clear_image:closed})
            },
            ReadAction::DownloadCleanupCandidates{offset}=>{
                if self.updates.running(){return Err("Finish the library update before cleanup.")}
                self.cleanup_review=None;
                data(self.state.cleanup_candidates(&self.downloads,offset)?)
            },
            ReadAction::ReviewDownloadCleanup{ids}=>{
                if self.updates.running(){return Err("Finish the library update before cleanup.")}
                self.cleanup_review=None;
                let review=self.state.review_cleanup(&self.downloads,&ids,stop)?;
                let preview=review.preview();self.cleanup_review=Some(review);data(preview)
            },
            ReadAction::CancelDownloadCleanup{review_id}=>{
                let cancelled=self.cleanup_review.as_ref().is_some_and(|r|r.id()==review_id);
                if cancelled{self.cleanup_review=None;}
                data(json!({"reviewId":review_id,"cancelled":cancelled}))
            },
            ReadAction::ApplyDownloadCleanup{review_id}=>{
                if self.updates.running(){return Err("Finish the library update before cleanup.")}
                if !self.cleanup_review.as_ref().is_some_and(|r|r.id()==review_id){return Err("The download cleanup review expired or changed. Review it again.")}
                let review=self.cleanup_review.take().ok_or(CHANGED)?;
                if !confirm("Tsugi download cleanup",&review.description()){return data(json!({"reviewId":review_id,"status":"cancelled"}))}
                check_stop(stop)?;data(self.state.apply_cleanup(review,stop)?)
            },
            ReadAction::RestoreMangaProgress{id,identity,changes}=>{
                if self.has_open_chapter(){return Err("Close the current Reader chapter before restoring progress.")}
                if !confirm("Tsugi reading progress restore",&format!("Merge reviewed read and bookmark flags for {} matched chapters? Unverified incoming partial page offsets will be skipped.",changes.len())){return data(json!({"status":"cancelled"}))}
                check_stop(stop)?;data(self.state.restore_manga_progress(id,&identity,&changes)?)
            },
            ReadAction::ReviewMihonImport{input}=>{
                if self.has_open_chapter(){return Err("Close the current Reader chapter before importing reading metadata.")}
                self.pending_mihon=None;
                let review=self.state.review_mihon_import(input)?;
                let preview=review.preview();self.pending_mihon=Some(review);data(preview)
            },
            ReadAction::CancelMihonImport{review_id}=>{
                let cancelled=self.pending_mihon.as_ref().is_some_and(|r|r.id()==review_id);
                if cancelled{self.pending_mihon=None;}
                data(json!({"reviewId":review_id,"cancelled":cancelled}))
            },
            ReadAction::ApplyMihonImport{review_id}=>{
                if self.has_open_chapter(){return Err("Close the current Reader chapter before importing reading metadata.")}
                let queue=self.state.download_status()?;
                if queue["state"]=="STARTED"||queue["queue"].as_array().is_some_and(|rows|rows.iter().any(|r|r["state"]=="DOWNLOADING")){return Err("Finish or cancel active Reader downloads before importing reading metadata.")}
                if !self.pending_mihon.as_ref().is_some_and(|r|r.id()==review_id){return Err("The native reading import review expired or changed. Review it again.")}
                let review=self.pending_mihon.take().ok_or(CHANGED)?;
                if !confirm("Tsugi reading metadata import",&review.description()){return data(json!({"reviewId":review_id,"status":"cancelled"}))}
                check_stop(stop)?;self.transport.close()?;
                data(self.state.apply_mihon_import(review)?)
            },
            ReadAction::DownloadStatus{}=>{
                let mut status=self.state.download_status()?;
                if self.download_blocked||self.download_pending&&self.session.as_ref().is_some_and(|s|s.manifest.is_some()){
                    status["state"]=json!("STOPPED");
                    if self.session.as_ref().is_some_and(|s|s.manifest.is_some()){status["blockedReason"]=json!("Close the current chapter to continue downloads.");}
                }
                if let Some(reason)=self.download_error{status["error"]=json!(reason);}
                data(status)
            },
            action=>{
                if let ReadAction::EnqueueDownloads{ids}|ReadAction::RetryDownloads{ids}=&action{
                    for id in ids{
                        let target=self.state.chapter_target(*id)?;
                        let descriptor=self.transport.descriptor(&self.state,&target.source)?;
                        let approval=self.state.load_source_permissions(&descriptor)?.ok_or(REVIEW)?;
                        if approval.capabilities()&8==0||(approval.capabilities()&16==0&&!descriptor.reviewable_media()){return Err("This source has no reviewed native page image route for downloads.")}
                    }
                }
                let wake=matches!(&action,ReadAction::EnqueueDownloads{..}|ReadAction::RetryDownloads{..}|ReadAction::CancelDownloads{..}|ReadAction::PauseDownloads{}|ReadAction::ResumeDownloads{});
                let digest=self.session.as_ref().map(|s|s.digest);
                match dispatch(&mut self.state,action,digest){
                    Ok(v)=>{let value=v?;if wake{self.download_blocked=false;self.download_pending=true;self.download_error=None;}data(value)},
                    Err(_)=>Err(UNSUPPORTED)
                }
            }
        }
    }
}

impl Drop for NativeReaderActor{fn drop(&mut self){self.invalidate_session();let _=self.transport.close();}}

#[cfg(test)]
mod tests{
    use super::*;
    use std::{fs,io::{Cursor,Write}};
    fn act(actor:&mut NativeReaderActor,value:Value,stop:&AtomicBool)->Value{
        match actor.execute_with_confirm(serde_json::from_value(value).unwrap(),stop,|_,_|panic!("local metadata must not prompt")).unwrap(){
            NativeReaderResponse::Data{value,..}=>value,_=>panic!("expected data"),
        }
    }
    #[test]fn visible_media_prompt_gate_is_not_background_authority(){
        assert_eq!(selected_media_prompt(false),Err("Network origin requires review on a selected page."));
        assert!(selected_media_prompt(true).is_ok());
    }
    #[test]fn actual_production_local_actor_restart_never_starts_runtime(){
        use image::{DynamicImage,ImageFormat,Rgba,RgbaImage};
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).unwrap();
        let parent=std::env::temp_dir().join(format!("tsugi-native-production-local-{}",u128::from_ne_bytes(nonce)));
        fs::create_dir(&parent).unwrap();
        let profile=parent.join("reading-native");let runtime=parent.join("install/reader-runtime");
        let archive=parent.join("Owned local QA.cbz");
        let mut images=Vec::new();
        let mut zip=zip::ZipWriter::new(fs::File::create(&archive).unwrap());
        for i in 0..3{
            let image=DynamicImage::ImageRgba8(RgbaImage::from_pixel(2,3,Rgba([i*40+1,60,90,255])));
            let mut bytes=Cursor::new(Vec::new());image.write_to(&mut bytes,ImageFormat::Png).unwrap();
            let bytes=bytes.into_inner();zip.start_file(format!("{}.png",i+1),zip::write::SimpleFileOptions::default()).unwrap();zip.write_all(&bytes).unwrap();images.push(bytes);
        }
        zip.finish().unwrap();let original=fs::read(&archive).unwrap();
        let stop=AtomicBool::new(false);let chapter;
        {
            let mut actor=NativeReaderActor::open(&runtime,&profile).unwrap();
            assert_eq!(act(&mut actor,json!({"kind":"status"}),&stop)["nativeReaderRegistry"],true);
            assert!(actor.transport.runtime.is_none()&&actor.transport.active.is_none());
            let preview=actor.review_local(&archive,&stop).unwrap();
            let review=preview["reviewId"].as_str().unwrap().to_owned();
            let result=actor.apply_local(review,&stop,|_|true).unwrap();
            let manga=result["mangaId"].as_i64().unwrap() as i32;
            let details=act(&mut actor,json!({"kind":"manga","id":manga}),&stop);
            chapter=details["chapters"][0]["id"].as_i64().unwrap() as i32;
            let opened=act(&mut actor,json!({"kind":"chapter","id":chapter}),&stop);
            let session=opened["session"].as_str().unwrap().to_owned();
            let page=actor.execute_with_confirm(ReadAction::Page{chapter_id:chapter,index:1,interactive:false},&stop,|_,_|panic!("no local prompt")).unwrap();
            match page{NativeReaderResponse::Page{image,delivery}=>{assert_eq!(image.bytes,images[1]);actor.record_delivered(delivery).unwrap();},_=>panic!("expected actual local page")}
            act(&mut actor,json!({"kind":"progress","chapterId":chapter,"session":session,"index":1,"finished":false}),&stop);
            act(&mut actor,json!({"kind":"close-chapter","chapterId":chapter,"session":session}),&stop);
            assert!(actor.transport.runtime.is_none()&&actor.transport.active.is_none());
        }
        {
            let mut actor=NativeReaderActor::open(&runtime,&profile).unwrap();
            let opened=act(&mut actor,json!({"kind":"chapter","id":chapter}),&stop);
            assert_eq!(opened["lastPageRead"],1);
            let page=actor.execute_with_confirm(ReadAction::Page{chapter_id:chapter,index:1,interactive:true},&stop,|_,_|panic!("no local prompt")).unwrap();
            match page{NativeReaderResponse::Page{image,..}=>assert_eq!(image.bytes,images[1]),_=>panic!("expected exact resumed local page")}
            assert!(actor.transport.runtime.is_none()&&actor.transport.active.is_none());
        }
        assert_eq!(fs::read(&archive).unwrap(),original);
        assert!(!parent.join("read-tools").exists());
        fs::remove_dir_all(parent).unwrap();
    }
    #[cfg(target_os="windows")]
    #[test]
    #[ignore="requires exact five receipt-proven signed distributions, genuine standard worker and blocked network"]
    fn actual_fixture101_production_actor(){
        use crate::read_source_broker::actor_fixture::{ActorReplay,ACTOR_CASES};
        let key=std::env::var("TSUGI_ACTOR101_CASE").expect("selected exact actor case");
        let pin=ACTOR_CASES.iter().find(|p|p.source==key).expect("exact actor pin");
        let replay=Arc::new(ActorReplay::new(pin).expect("exact previously accepted response fixture"));
        let f=&replay.fixture;let a=&f.assertions;
        let runtime=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_RUNTIME_QA_ROOT").expect("pinned runtime fixture"));
        let assets=PathBuf::from(std::env::var_os("TSUGI_ACTOR101_FIXTURE_ROOT").expect("pinned official publisher distribution fixture"));
        let parent=std::env::temp_dir().join("tsugi-family101-actor-qa");fs::create_dir(&parent).expect("exclusive owned disposable profile");
        let profile=parent.join("reading-native");let stop=AtomicBool::new(false);
        let marker=parent.join("owned-test-marker");let mut guard=fs::OpenOptions::new().write(true).create_new(true).open(&marker).unwrap();
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).unwrap();guard.write_all(&nonce).unwrap();drop(guard);
        fn safe_tree(path:&std::path::Path,budget:&mut(usize,u64)){
            use std::os::windows::fs::MetadataExt;
            let meta=fs::symlink_metadata(path).expect("owned fixture path");
            assert_eq!(meta.file_attributes()&0x400,0,"unexpected reparse point");
            budget.0+=1;assert!(budget.0<=4096);
            if meta.is_dir(){for entry in fs::read_dir(path).unwrap(){safe_tree(&entry.unwrap().path(),budget);}}
            else{assert!(meta.is_file());budget.1+=meta.len();assert!(budget.1<=512*1024*1024);
                let handle=fs::OpenOptions::new().read(true).open(path).unwrap();
                crate::read_native_state::storage::verify_file_handle(&handle,false).expect("ordinary single-link file");}
        }
        let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||{
            let (chapter,prior_digest,prior_session,prior_generation);
            let catalogue=|mode:&str,query:&str|serde_json::from_value::<ReadAction>(json!({"kind":"catalogue","source":pin.source,"mode":mode,"page":1,"query":query})).unwrap();
            {
                let mut actor=NativeReaderActor::open(&runtime,&profile).expect("private disposable test profile");
                actor.transport.actor101_fixture=Some((replay.clone(),assets.clone()));
                let catalog=actor.transport.catalog().expect("exact 101 policy catalog");
                assert_eq!(actor.state.registry_source_inventory().unwrap()["totalCount"],1);
                assert_eq!(catalog.source_fixture_popular(pin.package,pin.code,crate::read_source_broker::actor_fixture::hex32(pin.jar_sha),&f.source_ids,pin.source),Some(!f.search_only()));
                let install=||ReadAction::InstallExtension{package:pin.package.into()};
                let decline=actor.execute_with_confirm(install(),&stop,|title,description|{
                    assert_eq!(title,"Tsugi extension installation");assert!(description.contains(pin.jar_sha)&&description.contains(pin.source));false
                });
                assert!(matches!(decline,Err("Extension installation cancelled.")));
                assert_eq!(actor.state.registry_source_inventory().unwrap()["totalCount"],1);
                assert!(actor.transport.active.is_none()&&actor.pending_admission.is_none());assert_eq!(replay.stats().attempts,0);
                let installed=actor.execute_with_confirm(install(),&stop,|title,description|{
                    assert_eq!(title,"Tsugi extension installation");assert!(description.contains(pin.jar_sha)&&description.contains(pin.source));true
                }).expect("actual native install action, verified closed signed factory and atomic activation");
                match installed{NativeReaderResponse::Data{value,..}=>assert_eq!(value["status"],"installed"),_=>panic!("expected native install receipt")}
                assert!(actor.transport.active.is_none()&&actor.pending_admission.is_none());
                let inventory=actor.state.inventory_with_catalog(Some(&catalog)).unwrap();
                let rows=inventory["nodes"].as_array().unwrap();assert_eq!(rows.len(),2);
                let row=rows.iter().find(|r|r["id"]==pin.source).unwrap();
                assert_eq!(row["nativePageEvidence"],"authored-fixture");assert_eq!(row["nativePopularSupported"],!f.search_only());assert_eq!(row["permissionRecordedForVersion"],false);
                eprintln!("ACTOR101_DECLINE_AND_SIGNED_ATOMIC_DISPOSABLE_ACTIVATION");
                let denied=actor.execute_with_confirm(ReadAction::ReviewSourcePermissions{source:pin.source.into()},&stop,|title,description|{
                    assert_eq!(title,"Tsugi source metadata access");assert!(description.contains(&f.metadata_origin));false
                }).expect("metadata decline");
                match denied{NativeReaderResponse::Data{value,..}=>assert_eq!(value["status"],"review-required"),_=>panic!("expected denied data")}
                assert!(actor.execute_with_confirm(catalogue("search",&f.catalogue.query),&stop,|_,_|panic!("implicit permission")).is_err());
                assert_eq!(replay.stats().attempts,0);assert!(actor.transport.active.is_none());
                match actor.execute_with_confirm(ReadAction::ReviewSourcePermissions{source:pin.source.into()},&stop,|title,description|{
                    assert_eq!(title,"Tsugi source metadata access");assert!(description.contains(&f.metadata_origin));true
                }).expect("actual reviewed source permission"){
                    NativeReaderResponse::Data{value,..}=>assert_eq!(value["status"],"approved"),_=>panic!("expected data")
                }
                eprintln!("ACTOR101_METADATA_DECLINE_NO_CALLBACK_THEN_APPROVAL");
                let exact=|actor:&NativeReaderActor,listed:&Value,title:&str,locator:&str|{
                    listed["mangas"].as_array().unwrap().iter().filter_map(|row|{
                        let id=i32::try_from(row["id"].as_i64()?).ok()?;
                        let target=actor.state.manga_target(id).ok()?;
                        (row["title"]==title&&row["sourceId"]==pin.source&&target.locator==locator).then_some(id)
                    }).collect::<Vec<_>>()
                };
                let popular=actor.execute_with_confirm(catalogue("popular",""),&stop,|_,_|panic!("catalogue cannot grant permission"));
                if f.search_only(){assert!(popular.is_err());assert_eq!(replay.stats().attempts,0);}
                else{
                    let NativeReaderResponse::Data{value,..}=popular.expect("actual Popular") else{panic!("expected catalogue")};
                    assert_eq!(exact(&actor,&value,&f.catalogue.expected_catalogue_title,&f.catalogue.exact_manga_locator).len(),1);
                    if let Some(other)=&f.catalogue.queryless_distractor{
                        assert_eq!(value["mangas"].as_array().unwrap().len(),2);assert_eq!(exact(&actor,&value,&other.title,&other.locator).len(),1);
                    }
                }
                let listed=match actor.execute_with_confirm(catalogue("search",&f.catalogue.query),&stop,|_,_|panic!("search cannot grant permission")).expect("exact selected search"){
                    NativeReaderResponse::Data{value,..}=>value,_=>panic!("expected search data")
                };
                let matches=exact(&actor,&listed,&f.catalogue.expected_catalogue_title,&f.catalogue.exact_manga_locator);
                assert_eq!(matches.len(),1,"exact selected title and locator");
                if let Some(other)=&f.catalogue.queryless_distractor{
                    assert_eq!(listed["mangas"].as_array().unwrap().len(),1);assert!(exact(&actor,&listed,&other.title,&other.locator).is_empty());
                }
                assert_eq!(replay.stats().attempts,f.expected_catalogue());
                let manga=matches[0];
                let details=act(&mut actor,json!({"kind":"manga","id":manga}),&stop);
                assert_ne!(details["cachedOnly"],true);assert_eq!(replay.hits("Details",200),f.expected_details());
                let chapters=details["chapters"].as_array().unwrap();assert_eq!(chapters.len(),2);
                let exact_chapter=|locator:&str|{
                    let ids=chapters.iter().filter_map(|row|{
                        let id=i32::try_from(row["id"].as_i64()?).ok()?;
                        (actor.state.chapter_target(id).ok()?.chapter_locator==locator).then_some(id)
                    }).collect::<Vec<_>>();assert_eq!(ids.len(),1);ids[0]
                };
                chapter=exact_chapter(&a.unlocked_chapter);let locked=exact_chapter(&a.unavailable_chapter);
                let opened=act(&mut actor,json!({"kind":"chapter","id":chapter}),&stop);
                assert_eq!(opened["pageCount"],a.exact_page_count as u64);assert_eq!(opened["isRead"],false);
                let session=opened["session"].as_str().unwrap().to_owned();
                let manifest=actor.session.as_ref().unwrap().manifest.as_ref().unwrap();
                assert!(manifest.pages.iter().enumerate().all(|(i,p)|p["index"]==i as u64&&p["imageUrl"]==a.ordered_page_urls[i]));
                prior_digest=manifest.digest;prior_session=session.clone();
                prior_generation=actor.transport.active.as_ref().unwrap().host.actor_binding().generation;
                assert_eq!(replay.image_hits(0)+replay.image_hits(1),0);
                let background=actor.execute_with_confirm(ReadAction::Page{chapter_id:chapter,index:0,interactive:false},&stop,|_,_|panic!("background cannot prompt"));
                assert!(matches!(background,Err("Network origin requires review on a selected page.")));
                assert_eq!(replay.image_hits(0)+replay.image_hits(1),0);
                let refused=actor.execute_with_confirm(ReadAction::Page{chapter_id:chapter,index:0,interactive:true},&stop,|title,_|{assert_eq!(title,"Tsugi source media origin");false});
                assert!(matches!(refused,Err("Media origin approval cancelled.")));
                assert_eq!(replay.image_hits(0)+replay.image_hits(1),0);
                for i in [0,1]{
                    let page=actor.execute_with_confirm(ReadAction::Page{chapter_id:chapter,index:i,interactive:i==0},&stop,|title,description|{
                        assert_eq!(i,0);assert_eq!(title,"Tsugi source media origin");assert!(description.contains(&f.declared_media_origin));true
                    }).expect("actual selected authored page through production actor");
                    match page{NativeReaderResponse::Page{image,delivery}=>{
                        assert_eq!(image.mime,"image/png");assert_eq!(image.bytes,f.image(i).bytes());assert_eq!(delivery.index,i);
                        actor.record_delivered(delivery).expect("verified actual page receipt");
                    },_=>panic!("expected actual decoded image")}
                }
                assert_eq!(replay.image_hits(0),1);assert_eq!(replay.image_hits(1),1);
                for (index,finished) in [(2,false),(1,true)]{
                    assert!(actor.execute_with_confirm(serde_json::from_value(json!({"kind":"progress","chapterId":chapter,"session":session,"index":index,"finished":finished})).unwrap(),&stop,|_,_|panic!("progress cannot prompt")).is_err());
                }
                act(&mut actor,json!({"kind":"progress","chapterId":chapter,"session":session,"index":1,"finished":false}),&stop);
                act(&mut actor,json!({"kind":"close-chapter","chapterId":chapter,"session":session}),&stop);
                let before=replay.image_hits(0)+replay.image_hits(1);
                let locked_result=actor.execute_with_confirm(serde_json::from_value(json!({"kind":"chapter","id":locked})).unwrap(),&stop,|_,_|panic!("unavailable chapter must not grant access"));
                assert!(locked_result.is_err());assert_eq!(before,replay.image_hits(0)+replay.image_hits(1));assert!(!actor.has_open_chapter());
                if f.locked_metadata(){assert_eq!(replay.locked_metadata_hits(),1);assert_eq!(replay.stats().expected_access_refusals,0);}
                else{assert_eq!(replay.hits("Pages",403),1);assert_eq!(replay.stats().expected_access_refusals,1);}
                assert_eq!(replay.stats().denied,0);assert!(replay.stats().admitted.iter().enumerate().all(|(i,n)|*n==f.expected_first_route_hits(i)));
                actor.transport.close().expect("first actor host reaped");
                eprintln!("ACTOR101_EXACT_SEARCH_DETAILS_MANIFEST_FIRST_MIDDLE_LOCKED_REFUSAL");
            }
            let prior_stats=replay.stats();let prior_pages=replay.hits("Pages",200);
            {
                let mut actor=NativeReaderActor::open(&runtime,&profile).expect("fresh exact private test profile reopen");
                actor.transport.actor101_fixture=Some((replay.clone(),assets.clone()));
                let opened=act(&mut actor,json!({"kind":"chapter","id":chapter}),&stop);
                assert_eq!(opened["pageCount"],a.exact_page_count as u64);assert_eq!(opened["lastPageRead"],1);assert_eq!(opened["isRead"],false);
                let session=opened["session"].as_str().unwrap().to_owned();assert_ne!(session,prior_session);
                assert_eq!(actor.session.as_ref().unwrap().digest,prior_digest);
                assert_ne!(actor.transport.active.as_ref().unwrap().host.actor_binding().generation,prior_generation);
                let stale=actor.execute_with_confirm(serde_json::from_value(json!({"kind":"progress","chapterId":chapter,"session":prior_session,"index":1,"finished":false})).unwrap(),&stop,|_,_|panic!("stale session cannot prompt"));
                assert!(stale.is_err());
                assert_eq!(act(&mut actor,json!({"kind":"close-chapter","chapterId":chapter,"session":prior_session}),&stop)["closed"],false);
                assert_eq!(actor.session.as_ref().unwrap().token,session);
                let page=actor.execute_with_confirm(ReadAction::Page{chapter_id:chapter,index:1,interactive:false},&stop,|_,_|panic!("exact durable media permission changed")).expect("reopened page");
                match page{NativeReaderResponse::Page{image,delivery}=>{assert_eq!(image.bytes,f.image(1).bytes());assert_eq!(delivery.index,1);actor.record_delivered(delivery).unwrap();},_=>panic!("expected exact resumed page")}
                act(&mut actor,json!({"kind":"close-chapter","chapterId":chapter,"session":session}),&stop);
                actor.transport.close().expect("reopened actor host reaped");
                assert_eq!(replay.image_hits(0),1);assert_eq!(replay.image_hits(1),2);assert_eq!(replay.stats().denied,0);
                let after=replay.stats();assert_eq!(after.attempts,prior_stats.attempts+2);
                assert_eq!(after.expected_access_refusals,prior_stats.expected_access_refusals);
                assert_eq!(replay.hits("Pages",200),prior_pages+1);
                assert_eq!(after.admitted.iter().sum::<usize>(),prior_stats.admitted.iter().sum::<usize>()+2);
            }
            eprintln!("ACTOR101_FRESH_ACTOR_REOPEN_EXACT_UNFINISHED_MIDDLE");
        }));
        // On uncertainty, leave the exclusively owned fixture quarantined; no recursive removal until actual proof succeeds.
        result.expect("actual production actor stage failed; leave isolated root");
        assert_eq!(fs::read(&marker).unwrap(),nonce);safe_tree(&parent,&mut(0,0));fs::remove_dir_all(&parent).expect("disposable actor root removed");assert!(!parent.exists());
        eprintln!("ACTOR101_RESULT source={} policy={} fixture={} controlled_disposable_actor=true cleaned=true live_provider=false",pin.source,pin.policy_sha,pin.fixture_sha);
    }
}
