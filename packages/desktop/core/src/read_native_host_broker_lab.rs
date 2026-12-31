//! Typed native operation plan carried by one existing V2 pipe Work item.
//! No bridge deserialization, no package activation, no URL from renderer.
//! The actor must derive this plan only after verified registry admission and
//! matching current process generation, DB handle relationship and manifest.
use super::{Op,FAILED};
use crate::read_source_broker::{ActorBinding,BrokerOperation,Failure,ReaderOp};
use crate::read_source_broker::manifest::ManifestSourceBroker;
#[cfg(all(feature="native-reader",target_os="windows"))]
use crate::read_source_broker::manifest::MediaOriginReview;
#[cfg(all(feature="native-reader",target_os="windows"))]
use crate::read_native_state::registry::artifact::production::NativeMediaOriginApproval;
use crate::read_source_broker::profiles::{ReviewedSourceBroker,CatalogueMode,CatalogueTarget,
    StoredMangaTarget,StoredChapterTarget,StoredPageLocator};
use serde_json::Value;
use std::sync::{Arc,atomic::AtomicBool};
use std::time::Instant;

pub(crate) struct MangaTarget {pub(crate) handle:i32,pub(crate) locator:String}
pub(crate) struct ChapterTarget {pub(crate) manga:MangaTarget,pub(crate) handle:i32,pub(crate) locator:String}
#[cfg(all(test,windows,feature="native-reader"))]
#[derive(Clone)]
pub(crate) enum ReplayFixture { BaeToon, ComicGrowl, Cohort(Arc<crate::read_source_broker::cohort_fixture::CohortReplay>) }
pub(crate) enum Target {
    Catalogue{page:u32,search:Option<String>},
    Details(MangaTarget),
    Pages(ChapterTarget),
    Image{chapter:ChapterTarget,manifest_digest:[u8;32],pages:Vec<Value>,slot:usize},
    #[cfg(all(feature="native-reader",target_os="windows"))]
    DynamicImage{review:MediaOriginReview,approval:NativeMediaOriginApproval},
    // Ephemeral test-owned approval; cannot be compiled into production.
    #[cfg(all(test,windows,feature="native-reader"))]
    ReplayImage{review:MediaOriginReview,origin:String},
}
pub(crate) enum BrokerPlan {
    Reviewed{profile:Arc<ReviewedSourceBroker>,binding:ActorBinding,target:Target},
    Manifest{profile:Arc<ManifestSourceBroker>,binding:ActorBinding,target:Target,
        #[cfg(all(test,windows,feature="native-reader"))] replay:Option<ReplayFixture>},
    #[cfg(any(test,feature="native-reader-contained-fixture"))]
    Authored{broker:Arc<crate::read_source_broker::SourceBroker>,binding:ActorBinding},
}
pub(crate) struct Scope<'a>{
    binding:&'a ActorBinding,
    op:Op,
    operation:Option<BrokerOperation<'a>>,
    authored:bool,
    #[cfg(all(test,windows,feature="native-reader"))] replay:Option<ReplayFixture>,
}
impl MangaTarget{
    fn stored<'a>(&'a self,b:&ActorBinding)->StoredMangaTarget<'a>{
        StoredMangaTarget{source:b.source,package_sha256:b.package_sha256,generation:b.generation,
            manga_handle:self.handle,manga_locator:&self.locator}
    }
}
impl ChapterTarget{
    fn stored<'a>(&'a self,b:&ActorBinding)->StoredChapterTarget<'a>{
        StoredChapterTarget{manga:self.manga.stored(b),chapter_handle:self.handle,chapter_locator:&self.locator}
    }
}
impl BrokerPlan{
    pub(crate) fn matches_binding(&self,expected:&ActorBinding)->bool{
        let b=match self{Self::Reviewed{binding,..}|Self::Manifest{binding,..}=>binding,
            #[cfg(any(test,feature="native-reader-contained-fixture"))]
            Self::Authored{binding,..}=>binding};
        b.source==expected.source&&b.package_sha256==expected.package_sha256&&b.generation==expected.generation
    }
    pub(crate) fn begin(&self,op:Op,source:i64,seq:u64,deadline:Instant)->Result<Scope<'_>,&'static str>{
        match self{
            Self::Reviewed{profile,binding,target}=>{
                if binding.source!=source{return Err(FAILED)}
                let operation=match (op,target){
                    (Op::Catalogue,Target::Catalogue{page,search})=>
                        profile.begin_catalogue(binding.clone(),seq,CatalogueTarget{
                            mode:search.as_deref().map_or(CatalogueMode::Popular,CatalogueMode::Search),page:*page},deadline),
                    (Op::Manga,Target::Details(manga))=>profile.begin_details(binding.clone(),seq,manga.stored(binding),deadline),
                    (Op::Chapter,Target::Pages(chapter))=>profile.begin_pages(binding.clone(),seq,chapter.stored(binding),deadline),
                    (Op::Page,Target::Image{chapter,manifest_digest,pages,slot})=>
                        profile.begin_exact_page_image(binding.clone(),seq,StoredPageLocator{
                            source:binding.source,package_sha256:binding.package_sha256,generation:binding.generation,
                            manga_handle:chapter.manga.handle,chapter_handle:chapter.handle,manga_locator:&chapter.manga.locator,
                            chapter_locator:&chapter.locator,manifest_digest:*manifest_digest,pages,slot:*slot},deadline),
                    _=>return Err(FAILED),
                }.map_err(|failure|{log::warn!("Native Reader op={:?} stage=broker-operation reason={:?}",op,failure);FAILED})?;
                Ok(Scope{binding,op,operation:Some(operation),authored:false,
                    #[cfg(all(test,windows,feature="native-reader"))] replay:None})
            },
            Self::Manifest{profile,binding,target,
                #[cfg(all(test,windows,feature="native-reader"))] replay}=>{
                if binding.source!=source{return Err(FAILED)}
                if let (Op::Catalogue,Target::Catalogue{page,search})=(op,target){
                    let t=CatalogueTarget{mode:search.as_deref().map_or(CatalogueMode::Popular,CatalogueMode::Search),page:*page};
                    if profile.no_callback_catalogue(binding,t).map_err(|_|FAILED)?{
                        if seq==0||seq>i64::MAX as u64||deadline<=Instant::now(){return Err(FAILED)}
                        return Ok(Scope{binding,op,operation:None,authored:false,
                            #[cfg(all(test,windows,feature="native-reader"))] replay:replay.clone()})
                    }
                }
                let operation=match (op,target){
                    (Op::Catalogue,Target::Catalogue{page,search})=>
                        profile.begin_catalogue(binding.clone(),seq,CatalogueTarget{
                            mode:search.as_deref().map_or(CatalogueMode::Popular,CatalogueMode::Search),page:*page},deadline),
                    (Op::Manga,Target::Details(manga))=>profile.begin_details(binding.clone(),seq,manga.stored(binding),deadline),
                    (Op::Chapter,Target::Pages(chapter))=>profile.begin_pages(binding.clone(),seq,chapter.stored(binding),deadline),
                    (Op::Page,Target::Image{chapter,manifest_digest,pages,slot})=>
                        profile.begin_exact_page_image(binding.clone(),seq,StoredPageLocator{
                            source:binding.source,package_sha256:binding.package_sha256,generation:binding.generation,
                            manga_handle:chapter.manga.handle,chapter_handle:chapter.handle,manga_locator:&chapter.manga.locator,
                            chapter_locator:&chapter.locator,manifest_digest:*manifest_digest,pages,slot:*slot},deadline),
                    #[cfg(all(feature="native-reader",target_os="windows"))]
                    (Op::Page,Target::DynamicImage{review,approval})=>
                        profile.begin_reviewed_page_image(binding.clone(),seq,review,approval.as_broker_approval(),deadline),
                    #[cfg(all(test,windows,feature="native-reader"))]
                    (Op::Page,Target::ReplayImage{review,origin}) if matches!(replay,Some(ReplayFixture::ComicGrowl|ReplayFixture::Cohort(_)))=>
                        profile.begin_reviewed_page_image(binding.clone(),seq,review,crate::read_source_broker::manifest::MediaOriginApproval{
                            source:binding.source,package_sha256:binding.package_sha256,catalog_digest:review.catalog_digest(),origin},deadline),
                    _=>return Err(FAILED),
                }.map_err(|failure|{log::warn!("Native Reader op={:?} stage=broker-operation reason={:?}",op,failure);FAILED})?;
                Ok(Scope{binding,op,operation:Some(operation),authored:false,
                    #[cfg(all(test,windows,feature="native-reader"))] replay:replay.clone()})
            },
            #[cfg(any(test,feature="native-reader-contained-fixture"))]
            Self::Authored{broker,binding}=>{
                if !cfg!(test)&&!super::authored_mode(){return Err(FAILED)}
                if source!=binding.source||!matches!(op,Op::Catalogue){return Err(FAILED)}
                let operation=broker.begin(binding.clone(),seq,ReaderOp::Catalogue,deadline).map_err(|_|FAILED)?;
                Ok(Scope{binding,op,operation:Some(operation),authored:true,
                    #[cfg(all(test,windows,feature="native-reader"))] replay:None})
            }
        }
    }
}
impl Scope<'_>{
    pub(crate) fn callback(&self,frame:&[u8],cancel:&AtomicBool)->Result<Vec<u8>,&'static str>{
        let Some(operation)=self.operation.as_ref() else {
            #[cfg(all(test,windows,feature="native-reader"))]
            if let Some(ReplayFixture::Cohort(replay))=self.replay.as_ref(){replay.note_unexpected_callback();}
            return Err(FAILED)
        };
        #[cfg(any(test,feature="native-reader-contained-fixture"))]
        if self.authored{
            let reply=operation.callback_authored(self.binding,frame,cancel).map_err(|_|FAILED)?;
            if reply.refusal.is_none(){log::info!("Native Reader authored contained catalogue callback accepted");}
            return Ok(reply.bytes)
        }
        #[cfg(all(test,windows,feature="native-reader"))]
        if let Some(replay)=self.replay.as_ref() {
            // Run real framing, source binding, operation/path and header policies.
            // Owned fixture response is the only transport, never production network.
            let reply=match replay {
                ReplayFixture::BaeToon=>crate::read_source_broker::baetoon_fixture::callback(operation,self.binding,frame,cancel),
                ReplayFixture::ComicGrowl=>crate::read_source_broker::comicgrowl_fixture::callback(operation,self.binding,frame,cancel),
                ReplayFixture::Cohort(replay)=>replay.callback(operation,self.binding,frame,cancel),
            }
                .map_err(|failure|{eprintln!("REPLAY_FIXTURE_SCOPE op={:?} reason={:?}",self.op,failure);FAILED})?;
            if let Some(failure)=reply.refusal{eprintln!("REPLAY_FIXTURE_POLICY op={:?} reason={:?}",self.op,failure);}
            return Ok(reply.bytes);
        }
        let reply=operation.callback(self.binding,frame,cancel).map_err(|failure|{
            if failure!=Failure::Cancelled{log::warn!("Native Reader op={:?} stage=source-callback reason={:?}",self.op,failure);}FAILED
        })?;
        if let Some(failure)=reply.refusal{log::warn!("Native Reader op={:?} stage=source-callback reason={:?}",self.op,failure);}
        Ok(reply.bytes)
    }
}

#[cfg(all(test,windows,feature="native-reader"))]
#[test]
fn reviewed_local_catalogue_scope_never_accepts_any_callback(){
    use crate::read_source_broker::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,POPULAR,SEARCH,DETAILS};
    use sha2::{Digest,Sha256};use std::collections::BTreeSet;
    let package="eu.kanade.tachiyomi.extension.en.authoredlocalcatalogue";let hash=[7;32];let ids=BTreeSet::from(["42".into()]);let origins=["https://fixture.example.com".to_owned()];
    let doc=serde_json::json!({"schema":1,"package":package,"version_code":106001,"package_sha256":"07".repeat(32),"sources":[{"id":"42","rate_ms":250,"manga_locator":"/manga/{id}","chapter_locator":null,"local_catalogue":["popular","search"],"routes":[{"mode":"details","origin":origins[0],"path":"/manga/{m0}","query":[]}],"media":[]}]});
    let load=|v:&Value|{let bytes=serde_json::to_vec(v).unwrap();load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),package,106001,hash,&ids)};
    for (path,value) in [("/sources/0/local_catalogue",serde_json::json!(["details"])),("/sources/0/local_catalogue",serde_json::json!(["popular","popular"])),("/sources/0/routes",serde_json::json!([]))]{let mut bad=doc.clone();*bad.pointer_mut(path).unwrap()=value;assert!(load(&bad).is_err());}
    let d=load(&doc).unwrap();let approved=|caps|SourceApproval{source:42,package,version_code:106001,package_sha256:hash,catalog_digest:d[0].catalog_digest(),metadata_origins:&origins,media_origins:&[],capabilities:caps};
    let mut missing=approved(POPULAR);missing.metadata_origins=&[];assert!(ManifestSourceBroker::from_approved(&d[0],missing).is_err());
    let denied_profile=Arc::new(ManifestSourceBroker::from_approved(&d[0],approved(DETAILS)).unwrap());
    let profile=Arc::new(ManifestSourceBroker::from_approved(&d[0],approved(POPULAR|SEARCH|DETAILS)).unwrap());
    let binding=ActorBinding{source:42,package_sha256:hash,generation:7};let deadline=Instant::now()+std::time::Duration::from_secs(8);let stop=AtomicBool::new(false);
    let no_cap=BrokerPlan::Manifest{profile:denied_profile,binding:binding.clone(),target:Target::Catalogue{page:1,search:None},replay:None};assert!(no_cap.begin(Op::Catalogue,42,1,deadline).is_err());
    for search in [None,Some("Owned test".into())]{let p=BrokerPlan::Manifest{profile:profile.clone(),binding:binding.clone(),target:Target::Catalogue{page:1,search},replay:None};
        assert!(p.begin(Op::Catalogue,42,0,deadline).is_err());assert!(p.begin(Op::Catalogue,42,(i64::MAX as u64)+1,deadline).is_err());assert!(p.begin(Op::Catalogue,42,1,Instant::now()).is_err());
        let scope=p.begin(Op::Catalogue,42,1,deadline).unwrap();assert!(scope.operation.is_none());assert!(scope.callback(b"any publisher callback",&stop).is_err());assert!(p.begin(Op::Manga,42,1,deadline).is_err());assert!(p.begin(Op::Catalogue,43,1,deadline).is_err());}
    let mut wrong=binding.clone();wrong.package_sha256=[8;32];
    let p=BrokerPlan::Manifest{profile:profile.clone(),binding:wrong,target:Target::Catalogue{page:1,search:None},replay:None};assert!(p.begin(Op::Catalogue,42,1,deadline).is_err());
    let d=BrokerPlan::Manifest{profile,binding,target:Target::Details(MangaTarget{handle:11,locator:"/manga/fixture".into()}),replay:None};assert!(d.begin(Op::Manga,42,2,deadline).unwrap().operation.is_some());
}
