//! Private Scancore parent contract; not connected to bridge or activation.
use crate::{
    read_native_host_transport::{Op,broker_lab::{ChapterTarget,Target}},
    read_source_broker::{ActorBinding,manifest::ManifestSourceBroker,profiles::StoredPageLocator},
};
use serde::Deserialize;
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
use std::sync::atomic::{AtomicBool,Ordering};

#[path="read_scancore_factory.rs"]
pub(crate) mod factory;
#[path="read_scancore_relay.rs"]
pub(crate) mod relay;
#[path="read_scancore_cover.rs"]
pub(crate) mod cover;

const CHANGED:&str="Reading session changed. Open the chapter again.";
const UNAVAILABLE:&str="This page has no reviewed native media origin.";
const CANCELLED:&str="Reader request cancelled.";
type Result<T>=std::result::Result<T,&'static str>;

#[derive(Debug,Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
pub(crate) struct SessionPageRequest {chapter:QualifiedChapter,session:String,index:usize}
#[derive(Debug,Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct QualifiedChapter {engine:Engine,source:String,id:String,language:String}
#[derive(Debug,Deserialize)]
#[serde(rename_all="lowercase")]
enum Engine {Mihon}
impl SessionPageRequest {
    pub(crate) fn from_native(source:i64,chapter_id:i32,language:&str,session:&str,index:usize)->Result<Self>{
        if source==0||chapter_id<=0||language.is_empty()||language.len()>32||
            !language.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'){return Err(CHANGED)}
        Ok(Self{chapter:QualifiedChapter{engine:Engine::Mihon,source:source.to_string(),id:chapter_id.to_string(),language:language.into()},session:session.into(),index})
    }
    pub(crate) fn chapter_id(&self)->Result<i32>{
        let id=self.chapter.id.parse::<i32>().map_err(|_|CHANGED)?;
        if id<=0||id.to_string()!=self.chapter.id{return Err(CHANGED)} Ok(id)
    }
    pub(crate) fn source(&self)->Result<i64>{
        let source=self.chapter.source.parse::<i64>().map_err(|_|CHANGED)?;
        if source==0||source.to_string()!=self.chapter.source{return Err(CHANGED)} Ok(source)
    }
    pub(crate) fn index(&self)->usize{self.index}
    pub(crate) fn token(&self)->&str{&self.session}
    pub(crate) fn language(&self)->&str{&self.chapter.language}
}
/// No production constructor exists in this dormant patch. The future
/// contained Scancore launcher must mint this only after checking exact
/// pinned runtime identity and exact selected language from current stored
/// extension metadata against the actual signed factory inventory. The old
/// generic native worker cannot supply such a witness.
#[derive(Clone)]
pub(crate) struct ScancoreRuntimeAdmission {
    binding:ActorBinding, language:String, runtime_sha:[u8;32],
}
impl ScancoreRuntimeAdmission {
    pub(crate) fn language(&self)->&str{&self.language}
    pub(crate) fn runtime_sha(&self)->[u8;32]{self.runtime_sha}
    #[cfg(test)]
    pub(crate) fn authored_for_cover(binding:ActorBinding,language:&str,runtime_sha:[u8;32])->Self{Self{binding,language:language.into(),runtime_sha}}
    pub(crate) fn matches(&self,binding:&ActorBinding,language:&str)->bool{
        self.binding==*binding&&self.runtime_sha!=[0;32]&&self.language==language
            &&!language.is_empty()&&language.len()<=32&&language.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')
    }
}
pub(crate) struct ScancorePageSession<'a>{
    binding:ActorBinding,chapter:ChapterTarget,token:&'a str,digest:[u8;32],pages:&'a [Value],
}
impl<'a> ScancorePageSession<'a>{
    /// Native actor has already checked registry permission, DB and live owner.
    /// Use the same digest of the *unmodified* original ordered manifest.
    pub(crate) fn from_native(binding:ActorBinding,chapter:ChapterTarget,token:&'a str,digest:[u8;32],pages:&'a [Value])->Result<Self>{
        let nonce=token.strip_prefix("chapter-").ok_or(CHANGED)?.parse::<u64>().map_err(|_|CHANGED)?;
        if nonce==0||format!("chapter-{nonce}")!=token||binding.source==0||binding.package_sha256==[0;32]||binding.generation==0
            ||chapter.handle<=0||chapter.manga.handle<=0||chapter.locator.is_empty()||chapter.manga.locator.is_empty()
            ||pages.is_empty()||pages.len()>10000{return Err(CHANGED)}
        let sha=binding.package_sha256.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let serialized=serde_json::to_vec(&json!({"package":sha,"source":binding.source.to_string(),
            "manga":chapter.manga.locator,"chapter":chapter.locator,"pages":pages})).map_err(|_|CHANGED)?;
        if serialized.len()>2*1024*1024+64*1024||<[u8;32]>::from(Sha256::digest(serialized))!=digest{return Err(CHANGED)}
        let base=pages[0].get("index").and_then(Value::as_u64).filter(|n|*n<=1).ok_or(CHANGED)?;
        for (i,p) in pages.iter().enumerate(){
            if !p.is_object()||p.get("index").and_then(Value::as_u64)!=Some(base+i as u64)
                ||serde_json::to_vec(p).map_err(|_|CHANGED)?.len()>48*1024{return Err(CHANGED)}
        }
        Ok(Self{binding,chapter,token,digest,pages})
    }
    fn check(&self,request:&SessionPageRequest,current:&ActorBinding,admission:&ScancoreRuntimeAdmission,stop:&AtomicBool)->Result<()>{
        if stop.load(Ordering::Acquire){return Err(CANCELLED)}
        if !matches!(request.chapter.engine,Engine::Mihon)||request.source()?!=self.binding.source
            ||request.chapter_id()?!=self.chapter.handle||request.token()!=self.token||current!=&self.binding
            ||!admission.matches(current,&request.chapter.language)
            ||request.index>=self.pages.len(){return Err(CHANGED)} Ok(())
    }
    fn stored(&self,slot:usize)->StoredPageLocator<'_>{
        StoredPageLocator{source:self.binding.source,package_sha256:self.binding.package_sha256,generation:self.binding.generation,
            manga_handle:self.chapter.manga.handle,chapter_handle:self.chapter.handle,manga_locator:&self.chapter.manga.locator,
            chapter_locator:&self.chapter.locator,manifest_digest:self.digest,pages:self.pages,slot}
    }
    /// send revalidates registry and live host binding each time; verify checks
    /// SQLite current session before/after each operation. No prompt or fallback.
    pub(crate) fn fetch(&self,request:&SessionPageRequest,current:&ActorBinding,admission:&ScancoreRuntimeAdmission,broker:&ManifestSourceBroker,stop:&AtomicBool,
        mut verify:impl FnMut(i32,&str,[u8;32],usize)->Result<()>,
        mut send:impl FnMut(&ActorBinding,Op,Value,Target)->Result<Vec<u8>>)->Result<Vec<u8>>{
        let slot=request.index;
        let mut check=||{self.check(request,current,admission,stop)?;verify(self.chapter.handle,self.token,self.digest,slot)};
        check()?; let original=&self.pages[slot];
        let (body,target)=match original.get("imageUrl"){
            None|Some(Value::Null)|Some(Value::String(_)) if original.get("imageUrl").and_then(Value::as_str).is_none_or(str::is_empty)=>{
                let response=send(&self.binding,Op::ResolveImage,json!({"page":original,"slot":slot}),
                    Target::ResolvePage{chapter:self.chapter.clone(),manifest_digest:self.digest,pages:self.pages.to_vec(),slot})?;
                check()?;
                let receipt=broker.accept_scancore_resolved(&self.binding,self.stored(slot),&response).map_err(|_|UNAVAILABLE)?;
                (json!({"page":original,"slot":slot,"resolvedImageUrl":receipt.image_url()}),
                    Target::ResolvedImage{chapter:self.chapter.clone(),manifest_digest:self.digest,pages:self.pages.to_vec(),slot,receipt})
            },
            Some(Value::String(_))=>(json!({"page":original,"slot":slot}),
                Target::Image{chapter:self.chapter.clone(),manifest_digest:self.digest,pages:self.pages.to_vec(),slot}),
            _=>return Err(UNAVAILABLE),
        };
        check()?;let bytes=send(&self.binding,Op::Page,body,target)?;check()?;
        if bytes.is_empty()||bytes.len()>crate::read_native_host_transport::IMAGE_MAX{return Err(UNAVAILABLE)} Ok(bytes)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::{read_native_host_transport::{exchange,Work,VERSION,JSON,IMAGE},read_native_host_transport::broker_lab::{BrokerPlan,MangaTarget},read_source_broker::manifest::scancore_page::tests::{fixture,AUTHORED_PNG}};
    use std::{io::Cursor,sync::Arc,time::{Instant,Duration}};
    fn request(source:&str,session:&str,index:usize)->SessionPageRequest{serde_json::from_value(json!({"chapter":{"engine":"mihon","source":source,"id":"22","language":"en"},"session":session,"index":index})).unwrap()}
    #[test]
    fn native_session_page_immutable_and_bounded_v2(){
        let (broker,binding)=fixture();let broker=Arc::new(broker);
        let admission=ScancoreRuntimeAdmission{binding:binding.clone(),language:"en".into(),runtime_sha:[5;32]};
        let pages=[json!({"index":0,"url":"/page/0","imageUrl":"https://fixture.example.com/img/0.png"}),json!({"index":1,"url":"/page/1","imageUrl":null})];
        let chapter=ChapterTarget{manga:MangaTarget{handle:11,locator:"/series/1".into()},handle:22,locator:"/chapter/2".into()};
        let digest=Sha256::digest(serde_json::to_vec(&json!({"package":"07".repeat(32),"source":"42","manga":"/series/1","chapter":"/chapter/2","pages":pages})).unwrap()).into();
        let session=ScancorePageSession::from_native(binding.clone(),chapter.clone(),"chapter-1",digest,&pages).unwrap();
        let stop=AtomicBool::new(false);let mut count=0u64;let mut verifications=0;
        let bytes=session.fetch(&request("42","chapter-1",1),&binding,&admission,&broker,&stop,
            |id,token,d,i|{assert_eq!((id,token,d,i),(22,"chapter-1",digest,1));verifications+=1;Ok(())},
            |b,op,body,target|{
                assert!(*b==binding);count+=1;assert_eq!(body["page"],pages[1]);assert_eq!(body["slot"],1);
                let payload=serde_json::to_vec(&body).unwrap();let plan=BrokerPlan::Manifest{profile:broker.clone(),binding:b.clone(),target};
                let (kind,reply)=if count==1{assert_eq!(op,Op::ResolveImage);assert!(body.get("resolvedImageUrl").is_none());(JSON,br#"{"imageUrl":"https://fixture.example.com/img/1.png"}"#.to_vec())}else{
                    assert_eq!(op,Op::Page);assert_eq!(body["resolvedImageUrl"],"https://fixture.example.com/img/1.png");(IMAGE,AUTHORED_PNG.to_vec())};
                let mut wire=((19+reply.len()) as u32).to_be_bytes().to_vec();wire.extend([VERSION,op as u8]);wire.extend(count.to_be_bytes());wire.extend(b.source.to_be_bytes());wire.push(kind);wire.extend(&reply);
                let mut sent=vec![];let result=exchange(Work{op,seq:count,src:b.source,payload:payload.clone(),broker:Some(plan),cancel:Arc::new(AtomicBool::new(false)),deadline:Instant::now()+Duration::from_secs(8)},&mut sent,&mut Cursor::new(wire))?;
                assert_eq!(&sent[22..],payload);Ok(result)
            }).unwrap();
        assert_eq!(count,2);assert_eq!(verifications,4);assert_eq!(bytes,AUTHORED_PNG);assert_eq!(pages[1]["imageUrl"],Value::Null);
        let mut direct_calls=0;
        assert_eq!(session.fetch(&request("42","chapter-1",0),&binding,&admission,&broker,&stop,|_,_,_,_|Ok(()),|b,op,body,target|{
            assert_eq!(op,Op::Page);assert_eq!(body["page"],pages[0]);assert!(body.get("resolvedImageUrl").is_none());
            let plan=BrokerPlan::Manifest{profile:broker.clone(),binding:b.clone(),target};let _scope=plan.begin(op,b.source,3,Instant::now()+Duration::from_secs(8))?;
            direct_calls+=1;Ok(AUTHORED_PNG.to_vec())
        }).unwrap(),AUTHORED_PNG);assert_eq!(direct_calls,1);
        let mut wrong_lang=request("42","chapter-1",1);wrong_lang.chapter.language="fr".into();
        assert!(session.fetch(&wrong_lang,&binding,&admission,&broker,&stop,|_,_,_,_|panic!("wrong language"),|_,_,_,_|panic!("wrong language")).is_err());
        let no_runtime=ScancoreRuntimeAdmission{binding:binding.clone(),language:"en".into(),runtime_sha:[0;32]};
        assert!(session.fetch(&request("42","chapter-1",1),&binding,&no_runtime,&broker,&stop,|_,_,_,_|panic!("unproved runtime"),|_,_,_,_|panic!("unproved runtime")).is_err());
        let mut stale=binding.clone();stale.generation+=1;
        for (req,current) in [(request("43","chapter-1",1),&binding),(request("42","chapter-2",1),&binding),(request("42","chapter-1",2),&binding),(request("42","chapter-1",1),&stale)]{
            assert!(session.fetch(&req,current,&admission,&broker,&stop,|_,_,_,_|panic!("stale verify"),|_,_,_,_|panic!("stale send")).is_err());
        }
        assert!(session.fetch(&request("42","chapter-1",1),&binding,&admission,&broker,&stop,|_,_,_,_|Ok(()),|_,op,_,_|{
            assert_eq!(op,Op::ResolveImage);Ok(br#"{"imageUrl":"https://other.example.com/img/1.png"}"#.to_vec())
        }).is_err());
        assert!(session.fetch(&request("42","chapter-1",1),&binding,&admission,&broker,&stop,|_,_,_,_|Ok(()),|_,op,_,_|{
            assert_eq!(op,Op::ResolveImage);stop.store(true,Ordering::Release);Ok(br#"{"imageUrl":"https://fixture.example.com/img/1.png"}"#.to_vec())
        }).is_err());
        assert!(ScancorePageSession::from_native(binding,chapter,"chapter-1",[9;32],&pages).is_err());
        assert!(serde_json::from_value::<SessionPageRequest>(json!({"chapter":{"engine":"mihon","source":"42","id":"22","language":"en"},"session":"chapter-1","index":1,"url":"https://fixture.example.com/img/1.png"})).is_err());
    }
}
