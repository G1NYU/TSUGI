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
#[derive(Clone,Copy)]
pub(crate) enum ReplayFixture { BaeToon, ComicGrowl }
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
    operation:BrokerOperation<'a>,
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
                Ok(Scope{binding,op,operation,authored:false,
                    #[cfg(all(test,windows,feature="native-reader"))] replay:None})
            },
            Self::Manifest{profile,binding,target,
                #[cfg(all(test,windows,feature="native-reader"))] replay}=>{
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
                    #[cfg(all(feature="native-reader",target_os="windows"))]
                    (Op::Page,Target::DynamicImage{review,approval})=>
                        profile.begin_reviewed_page_image(binding.clone(),seq,review,approval.as_broker_approval(),deadline),
                    #[cfg(all(test,windows,feature="native-reader"))]
                    (Op::Page,Target::ReplayImage{review,origin}) if matches!(replay,Some(ReplayFixture::ComicGrowl))=>
                        profile.begin_reviewed_page_image(binding.clone(),seq,review,crate::read_source_broker::manifest::MediaOriginApproval{
                            source:binding.source,package_sha256:binding.package_sha256,catalog_digest:review.catalog_digest(),origin},deadline),
                    _=>return Err(FAILED),
                }.map_err(|failure|{log::warn!("Native Reader op={:?} stage=broker-operation reason={:?}",op,failure);FAILED})?;
                Ok(Scope{binding,op,operation,authored:false,
                    #[cfg(all(test,windows,feature="native-reader"))] replay:*replay})
            },
            #[cfg(any(test,feature="native-reader-contained-fixture"))]
            Self::Authored{broker,binding}=>{
                if !cfg!(test)&&!super::authored_mode(){return Err(FAILED)}
                if source!=binding.source||!matches!(op,Op::Catalogue){return Err(FAILED)}
                let operation=broker.begin(binding.clone(),seq,ReaderOp::Catalogue,deadline).map_err(|_|FAILED)?;
                Ok(Scope{binding,op,operation,authored:true,
                    #[cfg(all(test,windows,feature="native-reader"))] replay:None})
            }
        }
    }
}
impl Scope<'_>{
    pub(crate) fn callback(&self,frame:&[u8],cancel:&AtomicBool)->Result<Vec<u8>,&'static str>{
        #[cfg(any(test,feature="native-reader-contained-fixture"))]
        if self.authored{
            let reply=self.operation.callback_authored(self.binding,frame,cancel).map_err(|_|FAILED)?;
            if reply.refusal.is_none(){log::info!("Native Reader authored contained catalogue callback accepted");}
            return Ok(reply.bytes)
        }
        #[cfg(all(test,windows,feature="native-reader"))]
        if let Some(replay)=self.replay {
            // Run real framing, source binding, operation/path and header policies.
            // Owned fixture response is the only transport, never production network.
            let reply=match replay {
                ReplayFixture::BaeToon=>crate::read_source_broker::baetoon_fixture::callback(&self.operation,self.binding,frame,cancel),
                ReplayFixture::ComicGrowl=>crate::read_source_broker::comicgrowl_fixture::callback(&self.operation,self.binding,frame,cancel),
            }
                .map_err(|failure|{eprintln!("REPLAY_FIXTURE_SCOPE op={:?} reason={:?}",self.op,failure);FAILED})?;
            if let Some(failure)=reply.refusal{eprintln!("REPLAY_FIXTURE_POLICY op={:?} reason={:?}",self.op,failure);}
            return Ok(reply.bytes);
        }
        let reply=self.operation.callback(self.binding,frame,cancel).map_err(|failure|{
            if failure!=Failure::Cancelled{log::warn!("Native Reader op={:?} stage=source-callback reason={:?}",self.op,failure);}FAILED
        })?;
        if let Some(failure)=reply.refusal{log::warn!("Native Reader op={:?} stage=source-callback reason={:?}",self.op,failure);}
        Ok(reply.bytes)
    }
}
