//! Test only: exact previously accepted authored response bytes replayed through actual production actor.
//! Original fixture assertion flags describe prior no-activation run; new explicit actor plan separately proves consented disposable activation. Never production transport or live provider.
use super::*;
use sha2::{Digest,Sha256};
use std::collections::{BTreeMap,BTreeSet};
use std::sync::{Arc,Mutex};

#[derive(Clone,Copy)]
pub(crate) struct CasePin {
    pub source:&'static str,pub family:&'static str,pub package:&'static str,pub version:&'static str,
    pub code:i64,pub count:usize,pub ids_sha:&'static str,pub tag:&'static str,pub release_id:i64,
    pub asset_id:i64,pub filename:&'static str,pub jar_sha:&'static str,pub size:usize,
    pub fixture_sha:&'static str,pub policy_sha:&'static str,pub fixture:&'static [u8],pub policy:&'static [u8],
}
include!("actor101_fixture_pins.rs");
pub(crate) fn digest(b:&[u8])->String{Sha256::digest(b).iter().map(|x|format!("{x:02x}")).collect()}
pub(crate) fn hex32(s:&str)->[u8;32]{let mut b=[0;32];assert_eq!(s.len(),64);for (i,v) in b.iter_mut().enumerate(){*v=u8::from_str_radix(&s[i*2..i*2+2],16).unwrap();}b}
fn unhex(s:&str)->Option<Vec<u8>>{if !s.is_ascii()||s.len()%2!=0||s.len()>128*1024{return None} (0..s.len()).step_by(2).map(|i|u8::from_str_radix(&s[i..i+2],16).ok()).collect()}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Catalogue{pub query:String,pub expected_catalogue_title:String,pub exact_manga_locator:String,pub in_memory:bool,require_no_callback_if_in_memory:bool,#[serde(default)]pub queryless_distractor:Option<QuerylessDistractor>}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct QuerylessDistractor{pub title:String,pub locator:String}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Assertions{pub selected_series:String,pub unlocked_chapter:String,pub unavailable_chapter:String,pub exact_page_count:usize,pub ordered_page_urls:Vec<String>,
    read_first_middle:bool,fresh_close_reopen_exact_middle_slot:bool,no_third_page_or_false_completion:bool,no_unavailable_image_request:bool,no_external_provider_requests:bool,no_activation_or_durable_permission:bool,verify_wrong_source_generation_slot_and_changed_origin_denied:bool,no_claim_actual_provider_access_or_locked_source_feature:bool}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Route{operation:String,method:String,origin:String,path:String,decoded_query:BTreeMap<String,String>,status:u16,mime:String,body_hex:String,body_sha256:String,pub slot:Option<usize>,pub expected_rgb:Option<[u8;3]>}
#[derive(Clone,Copy,Default,PartialEq,serde::Deserialize)]
#[serde(rename_all="snake_case")]
enum CataloguePlanMode{#[default] PopularAndSearch,SearchOnly,QuerylessSharedCatalogue}
#[derive(Clone,Copy,Default,PartialEq,serde::Deserialize)]
#[serde(rename_all="snake_case")]
enum UnavailablePlanMode{#[default]Http403,LockedMetadataRefusal}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Fixture {
    schema:String,pub family:String,variant:String,pub source:String,pub package:String,version_code:i64,version_name:String,pub source_ids:BTreeSet<String>,jar_sha256:String,jar_bytes:usize,jar_asset_id:i64,jar_url:String,signer_sha256:String,source_code_provenance:serde_json::Value,pub metadata_origin:String,pub declared_media_origin:String,requires_independent_selected_page_media_confirmation:bool,test_scope:String,required_typed_capabilities:Vec<String>,#[serde(default)]catalogue_mode:CataloguePlanMode,#[serde(default)]unavailable_mode:UnavailablePlanMode,pub catalogue:Catalogue,pub routes:Vec<Route>,pub assertions:Assertions,
}
impl Route {pub(crate) fn bytes(&self)->Vec<u8>{unhex(&self.body_hex).expect("fixed validated fixture bytes")}}
impl Fixture {
    pub(crate) fn load(pin:&CasePin)->Result<Self,&'static str>{
        if pin.fixture.len()>65536||pin.policy.len()>65536||digest(pin.fixture)!=pin.fixture_sha||digest(pin.policy)!=pin.policy_sha{return Err("fixture pin")}
        let v:Self=serde_json::from_slice(pin.fixture).map_err(|_|"fixture shape")?;
        let a=&v.assertions;
        if v.schema!="test-only-family-replay-plan-v1"||v.family!=pin.family||v.source!=pin.source||v.package!=pin.package||v.version_name!=pin.version||v.version_code!=pin.code||v.jar_sha256!=pin.jar_sha||v.jar_bytes!=pin.size||v.jar_asset_id!=pin.asset_id||v.source_ids.len()!=pin.count||!v.source_ids.contains(pin.source)||digest(v.source_ids.iter().cloned().collect::<Vec<_>>().join(",").as_bytes())!=pin.ids_sha||
            v.jar_url!=format!("https://github.com/keiyoushi/extensions/releases/download/{}/{}",pin.tag,pin.filename)||v.signer_sha256!="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2"||
            !v.requires_independent_selected_page_media_confirmation||v.variant.is_empty()||v.source_code_provenance.as_object().is_none()||v.test_scope.is_empty()||v.required_typed_capabilities.is_empty()||
            a.selected_series!=v.catalogue.exact_manga_locator||a.unlocked_chapter==a.unavailable_chapter||a.exact_page_count!=3||a.ordered_page_urls.len()!=3||!a.read_first_middle||!a.fresh_close_reopen_exact_middle_slot||!a.no_third_page_or_false_completion||!a.no_unavailable_image_request||!a.no_external_provider_requests||!a.no_activation_or_durable_permission||!a.verify_wrong_source_generation_slot_and_changed_origin_denied||!a.no_claim_actual_provider_access_or_locked_source_feature||
            !v.catalogue.require_no_callback_if_in_memory||v.routes.len()>8{return Err("fixture identity")}
        // Closed reviewed family contracts; no arbitrary relaxation of prior cases.
        let comici=v.family=="comiciviewer";
        if comici!=(v.catalogue_mode==CataloguePlanMode::SearchOnly)||comici!=(v.unavailable_mode==UnavailablePlanMode::LockedMetadataRefusal)||comici&&v.catalogue.in_memory{return Err("fixture family mode")}
        if !matches!(v.family.as_str(),"mangacatalog"|"pizzareader"|"solomanga"|"mangathemesia"|"keyoapp"|"comiciviewer"|"standalone"|"standalone_direct"){return Err("fixture family unknown")}
        if v.queryless_shared(){
            let other=v.catalogue.queryless_distractor.as_ref().ok_or("queryless distractor")?;
            if v.family!="standalone"||!matches!(v.variant.as_str(),"queryless_shared_catalogue_html"|"queryless_shared_catalogue_json_suffix_decimal")||v.catalogue.in_memory||v.locked_metadata()||other.title==v.catalogue.expected_catalogue_title||other.locator==v.catalogue.exact_manga_locator||other.title.is_empty()||other.locator.is_empty(){return Err("queryless exact family mode")}
        }else if v.catalogue.queryless_distractor.is_some(){return Err("unexpected queryless distractor")}
        let mut keys=BTreeSet::new();let mut images=BTreeSet::new();let mut counts=BTreeMap::new();let mut refused=0;
        for r in &v.routes{
            let url=url::Url::parse(&format!("{}{}",r.origin,r.path)).map_err(|_|"route URL")?;
            if url.scheme()!="https"||url.origin().ascii_serialization()!=r.origin||url.path()!=r.path||url.query().is_some()||url.fragment().is_some()||!url.username().is_empty()||url.password().is_some()||r.method!="GET"||!keys.insert((&r.operation,&r.origin,&r.path,&r.decoded_query)){return Err("route identity")}
            let bytes=unhex(&r.body_hex).ok_or("route encoding")?;
            if digest(&bytes)!=r.body_sha256{return Err("route digest")}
            *counts.entry(r.operation.as_str()).or_insert(0)+=1;
            if r.operation=="Image"{
                let slot=r.slot.ok_or("image slot")?;
                if r.status!=200||r.mime!="image/png"||r.origin!=v.declared_media_origin||slot>1||!images.insert(slot)||!r.decoded_query.is_empty()||url.as_str()!=a.ordered_page_urls[slot]||r.expected_rgb.is_none(){return Err("image route")}
            }else{
                if r.origin!=v.metadata_origin||r.slot.is_some()||r.expected_rgb.is_some()||!matches!(r.operation.as_str(),"Catalogue"|"Details"|"Pages")||!matches!(r.mime.as_str(),"text/html"|"application/json"|"text/plain"){return Err("metadata route")}
                if r.status==403&&r.operation=="Pages"{refused+=1}else if r.status!=200{return Err("route status")}
            }
        }
        if images!=BTreeSet::from([0,1])||refused!=v.expected_access_refusals()||counts.get("Details")!=Some(&v.expected_details())||counts.get("Pages")!=Some(&2)||counts.get("Catalogue").copied().unwrap_or(0)!=v.expected_catalogue_routes(){return Err("fixture route count")}
        if v.queryless_shared()&&v.routes.iter().filter(|r|r.operation=="Catalogue").any(|r|!r.decoded_query.is_empty()||r.status!=200){return Err("queryless exact unique callback route")}
        if comici{
            let free=v.routes.iter().find(|r|r.operation=="Pages"&&r.path==format!("/api/episodes/{}",a.unlocked_chapter)&&r.status==200&&r.decoded_query.is_empty()).ok_or("Comici free exact route")?;
            let locked=v.routes.iter().find(|r|r.operation=="Pages"&&r.path==format!("/api/episodes/{}",a.unavailable_chapter)&&r.status==200&&r.decoded_query.is_empty()).ok_or("Comici locked exact route")?;
            let free:serde_json::Value=serde_json::from_slice(&free.bytes()).map_err(|_|"Comici free authored JSON")?;
            let locked:serde_json::Value=serde_json::from_slice(&locked.bytes()).map_err(|_|"Comici locked authored JSON")?;
            let content=free["episode"]["content"].as_array().ok_or("Comici free content")?;
            if free["episode"]["access"]["episodeId"]!=a.unlocked_chapter||free["episode"]["access"]["hasAccess"]!=true||free["episode"]["access"]["accessType"]!="free"||content.len()!=3||!content.iter().enumerate().all(|(i,row)|row["type"]=="image"&&row["viewerId"].is_null()&&row["url"]==a.ordered_page_urls[i])||
                locked["episode"]["access"]["episodeId"]!=a.unavailable_chapter||locked["episode"]["access"]["hasAccess"]!=false||locked["episode"]["access"]["accessType"]!="memberOnlyFree"||!locked["episode"]["content"].is_null(){return Err("Comici exact free/locked response")}
        }
        Ok(v)
    }
    pub(crate) fn search_only(&self)->bool{self.catalogue_mode==CataloguePlanMode::SearchOnly}
    pub(crate) fn queryless_shared(&self)->bool{self.catalogue_mode==CataloguePlanMode::QuerylessSharedCatalogue}
    pub(crate) fn locked_metadata(&self)->bool{self.unavailable_mode==UnavailablePlanMode::LockedMetadataRefusal}
    pub(crate) fn expected_catalogue(&self)->usize{if self.catalogue.in_memory{0}else if self.search_only(){1}else{2}}
    pub(crate) fn expected_catalogue_routes(&self)->usize{if self.queryless_shared(){1}else{self.expected_catalogue()}}
    pub(crate) fn expected_first_route_hits(&self,index:usize)->usize{if self.queryless_shared()&&self.routes[index].operation=="Catalogue"{2}else{1}}
    pub(crate) fn expected_details(&self)->usize{if self.family=="comiciviewer"||self.family=="keyoapp"&&self.variant=="v2_ajax_get"||self.family=="standalone"&&self.variant=="numbered_chapter_first100"||self.family=="standalone_direct"&&self.variant=="html_json_chapters_exact_parent"{2}else{1}}
    pub(crate) fn expected_access_refusals(&self)->usize{if self.locked_metadata(){0}else{1}}
    pub(crate) fn image(&self,slot:usize)->&Route{self.routes.iter().find(|r|r.slot==Some(slot)).expect("validated image slot")}
}
#[derive(Clone,Default)]
pub(crate) struct Stats{pub attempts:usize,pub denied:usize,pub expected_access_refusals:usize,pub admitted:Vec<usize>}
pub(crate) struct ActorReplay{pub fixture:Arc<Fixture>,pin:&'static CasePin,stats:Mutex<Stats>}
impl ActorReplay{
    pub(crate) fn new(pin:&'static CasePin)->Result<Self,&'static str>{
        if !ACTOR_CASES.iter().any(|p|std::ptr::eq(p,pin)){return Err("exact actor fixture pin")}
        let fixture=Arc::new(Fixture::load(pin)?);let n=fixture.routes.len();Ok(Self{fixture,pin,stats:Mutex::new(Stats{admitted:vec![0;n],..Stats::default()})})
    }
    pub(crate) fn pin(&self)->&'static CasePin{self.pin}
    pub(crate) fn stats(&self)->Stats{self.stats.lock().unwrap().clone()}
    pub(crate) fn note_unexpected_callback(&self){let mut s=self.stats.lock().unwrap();s.attempts+=1;s.denied+=1;}
    pub(crate) fn callback(&self,op:&BrokerOperation<'_>,binding:&ActorBinding,f:&[u8],cancel:&AtomicBool)->Result<CallbackReply,Failure>{
        {self.stats.lock().unwrap().attempts+=1;}
        if binding.source.to_string()!=self.pin.source||binding.package_sha256!=hex32(self.pin.jar_sha)||binding.generation==0{self.stats.lock().unwrap().denied+=1;return Err(Failure::Rejected)}
        let exact_refusal=std::cell::Cell::new(false);
        let reply=op.callback_execute(binding,f,cancel,|meta,body|{
            op.broker.execute_with_send(meta,body,cancel,|admitted,method,body,_|{
                if method!=Method::Get||!body.is_empty()||admitted.headers.iter().any(|(name,_)|["referer","origin","authorization","cookie"].iter().any(|h|name.eq_ignore_ascii_case(h))){return Err(Failure::Rejected)}
                let pairs=admitted.url.query_pairs().map(|(k,v)|(k.into_owned(),v.into_owned())).collect::<Vec<_>>();
                let query=pairs.iter().cloned().collect::<BTreeMap<_,_>>();if query.len()!=pairs.len(){return Err(Failure::Rejected)}
                let opname=format!("{:?}",op.op);let origin=admitted.url.origin().ascii_serialization();
                let (i,r)=self.fixture.routes.iter().enumerate().find(|(_,r)|r.operation==opname&&r.origin==origin&&r.path==admitted.url.path()&&r.decoded_query==query).ok_or(Failure::Rejected)?;
                self.stats.lock().unwrap().admitted[i]+=1;
                // Match the real transport: no 403 response body or headers reach the host.
                if r.status==403 {exact_refusal.set(true);return Err(Failure::AccessDenied)}
                Ok(Hop::Reply{status:r.status,mime:Some(r.mime.clone()),body:r.bytes()})
            })
        });
        match reply.as_ref(){
            Ok(r) if exact_refusal.get()&&r.refusal==Some(Failure::AccessDenied)=>{self.stats.lock().unwrap().expected_access_refusals+=1;},
            Ok(r) if !exact_refusal.get()&&r.refusal.is_none()=>{},
            _=>{self.stats.lock().unwrap().denied+=1;},
        }
        reply
    }
    pub(crate) fn locked_metadata_hits(&self)->usize{if !self.fixture.locked_metadata(){return 0}let path=format!("/api/episodes/{}",self.fixture.assertions.unavailable_chapter);let s=self.stats();
        self.fixture.routes.iter().enumerate().filter(|(_,r)|r.operation=="Pages"&&r.path==path&&r.status==200&&r.decoded_query.is_empty()).map(|(i,_)|s.admitted[i]).sum()
    }
    pub(crate) fn image_hits(&self,slot:usize)->usize{let s=self.stats();self.fixture.routes.iter().enumerate().filter(|(_,r)|r.slot==Some(slot)).map(|(i,_)|s.admitted[i]).sum()}
    pub(crate) fn hits(&self,operation:&str,status:u16)->usize{let s=self.stats();self.fixture.routes.iter().enumerate().filter(|(_,r)|r.operation==operation&&r.status==status).map(|(i,_)|s.admitted[i]).sum()}
}
#[test]
fn exact_actor101_fixture_pins_decode_owned_images(){
    let mut ids=BTreeSet::new();let mut images=BTreeSet::new();
    assert_eq!(ACTOR_CASES.len(),5);
    for pin in ACTOR_CASES{
        assert!(ids.insert(pin.source));let replay=ActorReplay::new(pin).unwrap();
        let mut bad=*pin;bad.fixture_sha="00";assert!(Fixture::load(&bad).is_err());
        bad=*pin;bad.policy_sha="00";assert!(Fixture::load(&bad).is_err());
        for slot in [0,1]{
            let r=replay.fixture.image(slot);assert!(images.insert(r.body_sha256.clone()));
            let image=image::load_from_memory_with_format(&r.bytes(),image::ImageFormat::Png).unwrap().to_rgb8();
            assert_eq!(image.dimensions(),(2,1));assert!(image.pixels().all(|p|p.0==r.expected_rgb.unwrap()));
        }
    }
}
