//! Exact dormant live-QA policy, compiled only in tests. No production registry
//! or manifest grammar changes. Provider is David Revoy's CC BY 4.0 official
//! Pepper&Carrot site; test scope English Episode 1 only. No live call is run
//! by closed fixture tests. No query search, dynamic URL, user prompt or grant.
use super::*;
use crate::read_scancore_parent::factory::peppercarrot_qa::{PepperAuthority,SOURCE,BASE};
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
use std::collections::{BTreeMap,BTreeSet};
const HOST:&str="www.peppercarrot.com";
const LAST:&str="/0_sources/last_updated.txt";
const EPISODES:&str="/0_sources/episodes.json";
const LANGS:&str="/0_sources/langs.json";
const MANGA:&str="en";
const LIST:&str="/en/webcomics/peppercarrot.html";
pub(crate) const CHAPTER:&str="/en/webcomic/ep01_Potion-of-Flight.html";
const COVER:&str="/0_sources/0ther/artworks/low-res/2016-02-24_vertical-cover_remake_by-David-Revoy.jpg";
pub(crate) const OPTIONAL:&str="https://framagit.org/search?project_id=76196&search=core/mod-header.php:4";
const MEDIA:[&str;6]=[
    "/0_sources/ep01_Potion-of-Flight/low-res/en_Pepper-and-Carrot_by-David-Revoy_E01.jpg",
    "/0_sources/ep01_Potion-of-Flight/low-res/en_Pepper-and-Carrot_by-David-Revoy_E01P00.jpg",
    "/0_sources/ep01_Potion-of-Flight/low-res/en_Pepper-and-Carrot_by-David-Revoy_E01P01.jpg",
    "/0_sources/ep01_Potion-of-Flight/low-res/en_Pepper-and-Carrot_by-David-Revoy_E01P02.jpg",
    "/0_sources/ep01_Potion-of-Flight/low-res/en_Pepper-and-Carrot_by-David-Revoy_E01P03.jpg",
    "/0_sources/ep01_Potion-of-Flight/low-res/en_Pepper-and-Carrot_by-David-Revoy_E01P04.jpg",
];
const SHARED:[&str;3]=[LAST,EPISODES,LANGS];
fn mime(path:&str)->Option<(&'static str,usize,Kind)>{
    Some(match path{LAST=>("text/plain",1024,Kind::Document),EPISODES|LANGS=>("application/json",262144,Kind::Document),
        LIST|CHAPTER=>("text/html",262144,Kind::Document),COVER=>("image/jpeg",4*1024*1024,Kind::Image),
        path if MEDIA.contains(&path)=>("image/jpeg",4*1024*1024,Kind::Image),_=>return None})
}
fn no_query(u:&Url)->bool{u.query().is_none()}
fn route(path:&str)->Result<Route,Failure>{let (_,max_response,kind)=mime(path).ok_or(Failure::Rejected)?;Ok(Route{host:HOST.into(),path:path.into(),methods:&[Method::Get],query_keys:&[],post_keys:&[],kind,max_response,referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:Some(no_query),expected_query:Some(BTreeMap::new())})}
fn absolute(path:&str)->String{format!("{BASE}{path}")}
fn digest_value(v:&Value)->Result<[u8;32],Failure>{let bytes=serde_json::to_vec(v).map_err(|_|Failure::Rejected)?;if bytes.is_empty()||bytes.len()>2*1024*1024{return Err(Failure::TooLarge)}Ok(Sha256::digest(bytes).into())}
fn exact_row(v:&Value)->bool{v.get("url").and_then(Value::as_str)==Some(MANGA)&&v.get("title").and_then(Value::as_str)==Some("Pepper&Carrot")&&v.get("cover").and_then(Value::as_str)==Some(absolute(COVER).as_str())}
fn jpeg(bytes:&[u8])->bool{bytes.starts_with(&[0xff,0xd8,0xff])}
fn optional_shape(req:&WireRequest)->bool{
    let mut names=BTreeSet::new();req.url==OPTIONAL&&req.method==Method::Get&&req.body_len==0&&req.headers.len()<=12&&req.headers.iter().all(|h|{
        names.insert(h.name.as_str())&&!h.value.is_empty()&&h.value.len()<=2048&&h.value.bytes().all(|b|matches!(b,b' '..=b'~'))&&match h.name.as_str(){
            "accept"|"accept-language"|"accept-encoding"|"user-agent"=>true,
            "x-requested-with"=>h.value=="XMLHttpRequest",
            "referer"=>matches!(h.value.as_str(),"https://www.peppercarrot.com/"|"https://framagit.org/"),_=>false,
        }
    })
}
#[derive(Clone)]
pub(crate) struct PageReceipt{pub(crate) session:u64,pub(crate) digest:[u8;32],pub(crate) rows:Vec<Value>}
#[derive(Default)]
struct Stored{catalogue:Option<Value>,cover:Option<[u8;32]>,chapter:Option<Value>,manifest:Option<PageReceipt>,next_session:u64}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum Target{Popular{page:u32},Details,Chapters,Pages,Cover,Image{session:u64,digest:[u8;32],slot:usize}}
impl Target{
    pub(crate) fn op(self)->ReaderOp{match self{Self::Popular{..}=>ReaderOp::Catalogue,Self::Details|Self::Chapters=>ReaderOp::Details,Self::Pages=>ReaderOp::Pages,Self::Cover=>ReaderOp::Cover,Self::Image{..}=>ReaderOp::Image}}
    fn metadata(self)->bool{matches!(self,Self::Popular{..}|Self::Details|Self::Chapters)}
    fn routes(self)->Result<Vec<Route>,Failure>{let mut paths=Vec::new();match self{
        Self::Popular{page:1}|Self::Details=>paths.extend(SHARED),
        Self::Chapters=>{paths.extend(SHARED);paths.push(LIST)},Self::Pages=>paths.push(CHAPTER),Self::Cover=>paths.push(COVER),
        Self::Image{slot,..}=>paths.push(*MEDIA.get(slot).ok_or(Failure::Rejected)?),_=>return Err(Failure::Rejected),
    }paths.into_iter().map(route).collect()}
}
pub(crate) struct PepperBroker{authority:PepperAuthority,broker:SourceBroker,stored:Mutex<Stored>,optional_denials:std::sync::atomic::AtomicU64}
impl PepperBroker{
    pub(crate) fn new(authority:PepperAuthority)->Result<Self,Failure>{
        let b=authority.binding();if b.source!=SOURCE||b.generation==0||b.package_sha256==[0;32]{return Err(Failure::Rejected)}
        let routes=SHARED.into_iter().chain([LIST,CHAPTER,COVER]).chain(MEDIA).map(route).collect::<Result<Vec<_>,_>>()?;
        let policy=Policy::new(&SOURCE.to_string(),routes,vec![HOST.into()],Duration::from_secs(2))?;let rate=SourceRate::new(&policy);
        // No generic approved routes or generic begin: only exact typed targets below.
        let broker=SourceBroker{source:SOURCE,package_sha256:b.package_sha256,approved:vec![],policy,rate,active:AtomicBool::new(false)};
        Ok(Self{authority,broker,stored:Mutex::new(Stored::default()),optional_denials:std::sync::atomic::AtomicU64::new(0)})
    }
    pub(crate) fn binding(&self)->&ActorBinding{self.authority.binding()}
    pub(crate) fn optional_denials(&self)->u64{self.optional_denials.load(Ordering::Acquire)}
    pub(crate) fn cover_url(&self)->Result<String,Failure>{let s=self.stored.lock().map_err(|_|Failure::Busy)?;if s.catalogue.is_none()||s.cover.is_none(){return Err(Failure::Rejected)}Ok(absolute(COVER))}
    pub(crate) fn chapter_name(&self)->Result<String,Failure>{self.stored.lock().map_err(|_|Failure::Busy)?.chapter.as_ref().and_then(|v|v.get("name")).and_then(Value::as_str).map(str::to_owned).ok_or(Failure::Rejected)}
    pub(crate) fn manifest(&self)->Result<PageReceipt,Failure>{self.stored.lock().map_err(|_|Failure::Busy)?.manifest.clone().ok_or(Failure::Rejected)}
    pub(crate) fn close_manifest(&self)->Result<(),Failure>{
        if self.broker.active.compare_exchange(false,true,Ordering::AcqRel,Ordering::Acquire).is_err(){return Err(Failure::Busy)}
        let result=self.stored.lock().map_err(|_|Failure::Busy).map(|mut s|s.manifest=None);
        self.broker.active.store(false,Ordering::Release);result
    }
    pub(crate) fn begin(&self,actor:&ActorBinding,seq:u64,target:Target,deadline:Instant)->Result<PepperOperation<'_>,Failure>{
        if actor!=self.binding(){return Err(Failure::Rejected)}
        let op=self.broker.begin_routes_mode(actor.clone(),seq,target.op(),None,deadline,target.routes()?,true)?;
        let mut s=self.stored.lock().map_err(|_|Failure::Busy)?;
        match target{
            Target::Popular{page:1}=>{let next=s.next_session;*s=Stored{next_session:next,..Stored::default()};},
            Target::Details if s.catalogue.is_some()=>s.cover=None,
            Target::Chapters if s.catalogue.is_some()=>{s.chapter=None;s.manifest=None;},
            Target::Pages if s.chapter.is_some()=>s.manifest=None,
            Target::Cover if s.catalogue.is_some()&&s.cover.is_some()=>{},
            Target::Image{session,digest,slot} if s.manifest.as_ref().is_some_and(|p|p.session==session&&p.digest==digest&&slot<p.rows.len())=>{},
            _=>return Err(Failure::Rejected),
        }
        drop(s);Ok(PepperOperation{owner:self,op,target,seen:BTreeSet::new(),optional:false})
    }
}
pub(crate) enum PepperCallback{Success(Vec<u8>),OptionalDenied(Vec<u8>)}
pub(crate) struct PepperOperation<'a>{owner:&'a PepperBroker,op:BrokerOperation<'a>,target:Target,seen:BTreeSet<String>,optional:bool}
impl PepperOperation<'_>{
    /// Real transport only after factory's exact actual held runtime/JAR proof.
    /// Existing public_agent enforces public DNS/IP/TLS, no private or redirect.
    /// Closed unit witnesses are categorically refused. Not called by tests here.
    pub(crate) fn callback_live(&mut self,frame:&[u8],cancel:&AtomicBool)->Result<PepperCallback,Failure>{
        if !self.owner.authority.verified_live(){return Err(Failure::Rejected)}
        let deadline=self.op.broker.deadline;
        self.callback_with(frame,cancel,|a,m,b,t|cancellable_send(public_agent(&a.route.host,t,a.route.max_response),a,m,b,cancel,deadline))
    }
    fn callback_with(&mut self,frame:&[u8],cancel:&AtomicBool,send:impl Fn(&Admitted<'_>,Method,&[u8],Duration)->Result<Hop,Failure>)->Result<PepperCallback,Failure>{
        let target=self.target;let seen=&self.seen;let mut wire_url=String::new();let mut optional_exact=false;
        // Existing callback_execute preserves exact V2 binding, outer/nested
        // sequence and ordinary status0 refusal. execute_with_send performs the
        // real policy/rate/active checks before our exact final request shape.
        let result=self.op.callback_execute(self.owner.binding(),frame,cancel,|meta,body|{
            let req:WireRequest=serde_json::from_slice(meta).map_err(|_|Failure::Rejected)?;
            wire_url=req.url.clone();optional_exact=optional_shape(&req);
            self.op.broker.execute_with_send(meta,body,cancel,|a,m,b,t|{
                let expected=absolute(&a.route.path);let (kind_mime,cap,_)=mime(&a.route.path).ok_or(Failure::Rejected)?;
                if req.url!=expected||a.url.as_str()!=expected||m!=Method::Get||!b.is_empty()||seen.contains(&a.route.path){return Err(Failure::Rejected)}
                match send(a,m,b,t)?{
                    Hop::Reply{status:200,mime:Some(v),body} if v==kind_mime&&!body.is_empty()&&body.len()<=cap&& (v!="image/jpeg"||jpeg(&body))=>Ok(Hop::Reply{status:200,mime:Some(v),body}),
                    _=>Err(Failure::UnsupportedContent),
                }
            })
        })?;
        if let Some(reason)=result.refusal{
            if reason==Failure::Rejected&&target.metadata()&&!self.optional&&optional_exact{self.optional=true;self.owner.optional_denials.fetch_add(1,Ordering::AcqRel);return Ok(PepperCallback::OptionalDenied(result.bytes))}
            return Err(reason)
        }
        let path=wire_url.strip_prefix(BASE).ok_or(Failure::Rejected)?;
        if mime(path).is_none()||!self.seen.insert(path.into()){return Err(Failure::Rejected)}
        Ok(PepperCallback::Success(result.bytes))
    }
    fn shared_complete(&self,initial:bool)->bool{
        let first=self.seen.contains(LAST);let full=self.seen.contains(EPISODES)&&self.seen.contains(LANGS);
        first&&(full||(!initial&&!self.seen.contains(EPISODES)&&!self.seen.contains(LANGS)&&!self.optional))
    }
    /// Only actual typed operation result can establish this source-qualified
    /// row/manifest witness. Closed tests explicitly use synthetic results with
    /// their non-live authority. No DB or renderer authority is fabricated.
    pub(crate) fn finish_metadata(self,result:&Value)->Result<(),Failure>{
        let mut s=self.owner.stored.lock().map_err(|_|Failure::Busy)?;
        match self.target{
            Target::Popular{page:1} if self.shared_complete(true)=>{
                if result.get("hasNextPage")!=Some(&Value::Bool(false)){return Err(Failure::Rejected)}
                let rows=result.get("items").and_then(Value::as_array).filter(|v|v.len()<=256).ok_or(Failure::Rejected)?;
                let mut en=rows.iter().filter(|v|v.get("url").and_then(Value::as_str)==Some(MANGA));let r=en.next().filter(|v|exact_row(v)).ok_or(Failure::Rejected)?;
                if en.next().is_some(){return Err(Failure::Rejected)}s.cover=Some(digest_value(r)?);s.catalogue=Some(r.clone());
            },
            Target::Details if self.shared_complete(false)=>{
                let row=s.catalogue.as_ref().filter(|r|exact_row(r)).ok_or(Failure::Rejected)?;
                if result.get("title").and_then(Value::as_str)!=Some("Pepper&Carrot")||result.get("cover").and_then(Value::as_str)!=Some(absolute(COVER).as_str())||result.get("author").and_then(Value::as_str)!=Some("David Revoy"){return Err(Failure::Rejected)}
                s.cover=Some(digest_value(&json!({"row":row,"details":result}))?);
            },
            Target::Chapters if self.shared_complete(false)&&self.seen.contains(LIST)=>{
                let rows=result.as_array().filter(|r|r.len()<=1000).ok_or(Failure::Rejected)?;
                let mut exact=rows.iter().filter(|r|r.get("url").and_then(Value::as_str)==Some(CHAPTER));let row=exact.next().ok_or(Failure::Rejected)?;
                if exact.next().is_some()||row.get("name").and_then(Value::as_str).is_none_or(|n|n.is_empty()||n.len()>512||n.chars().any(char::is_control)){return Err(Failure::Rejected)}s.chapter=Some(row.clone());
            },
            Target::Pages if self.seen.len()==1&&self.seen.contains(CHAPTER)=>{
                let rows=result.as_array().filter(|v|v.len()==6).ok_or(Failure::Rejected)?;
                for (i,p) in rows.iter().enumerate(){if p!=&json!({"index":i,"url":"","imageUrl":absolute(MEDIA[i])}){return Err(Failure::Rejected)}}
                s.next_session=s.next_session.checked_add(1).ok_or(Failure::Rejected)?;
                let sha=self.owner.binding().package_sha256.iter().map(|b|format!("{b:02x}")).collect::<String>();
                let digest=digest_value(&json!({"package":sha,"source":SOURCE.to_string(),"manga":MANGA,"chapter":CHAPTER,"pages":rows}))?;
                s.manifest=Some(PageReceipt{session:s.next_session,digest,rows:rows.clone()});
            },_=>return Err(Failure::Rejected),
        }Ok(())
    }
    pub(crate) fn finish_media(self,mime:&str,bytes:Vec<u8>)->Result<Vec<u8>,Failure>{
        let path=match self.target{Target::Cover=>COVER,Target::Image{slot,..}=>*MEDIA.get(slot).ok_or(Failure::Rejected)?,_=>return Err(Failure::Rejected)};
        if self.seen.len()!=1||!self.seen.contains(path)||mime!="image/jpeg"||bytes.len()>4*1024*1024||!jpeg(&bytes){return Err(Failure::Rejected)}Ok(bytes)
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    use std::cell::Cell;
    fn frame(op:ReaderOp,outer:u64,nested:u64,url:&str,method:&str,headers:Value)->Vec<u8>{
        let meta=serde_json::to_vec(&json!({"version":1,"seq":nested,"source":SOURCE.to_string(),"method":method,"url":url,"headers":headers,"body_len":0})).unwrap();
        let mut f=vec![2,CALLBACK_OP];f.extend(outer.to_be_bytes());f.extend(SOURCE.to_be_bytes());f.extend([4,1,op as u8]);f.extend(nested.to_be_bytes());f.extend((meta.len() as u32).to_be_bytes());f.extend([0;4]);f.extend(meta);f
    }
    fn profile()->PepperBroker{PepperBroker::new(PepperAuthority::closed_fixture()).unwrap()}
    fn deadline()->Instant{Instant::now()+Duration::from_secs(20)}
    fn send(n:&Cell<usize>,a:&Admitted<'_>,m:Method,b:&[u8])->Result<Hop,Failure>{
        n.set(n.get()+1);assert!(m==Method::Get&&b.is_empty());
        let (mime,_,kind)=super::mime(&a.route.path).unwrap();
        let accept=if kind==Kind::Image{"image/png,image/jpeg,image/webp,image/gif,image/avif"}else{"application/json,text/html,text/plain,application/xhtml+xml"};
        assert_eq!(a.headers,[("accept".into(),accept.into())]);
        Ok(Hop::Reply{status:200,mime:Some(mime.into()),body:if kind==Kind::Image{vec![0xff,0xd8,0xff,0xd9]}else{b"authored closed fixture".to_vec()}})
    }
    fn cb(op:&mut PepperOperation<'_>,outer:u64,nested:u64,path:&str,n:&Cell<usize>)->Result<PepperCallback,Failure>{
        let url=if path.starts_with("https://"){path.to_owned()}else{absolute(path)};
        let f=frame(op.target.op(),outer,nested,&url,"GET",json!([]));op.callback_with(&f,&AtomicBool::new(false),|a,m,b,_|send(n,a,m,b))
    }
    #[test]
    fn pepper_exact_closed_metadata_and_optional_denial_then_current_cover_chapter_pages(){
        let p=profile();let n=Cell::new(0);let b=p.binding().clone();let mut op=p.begin(&b,1,Target::Popular{page:1},deadline()).unwrap();
        assert!(matches!(cb(&mut op,1,1,LAST,&n).unwrap(),PepperCallback::Success(_)));
        assert!(matches!(cb(&mut op,1,2,EPISODES,&n).unwrap(),PepperCallback::Success(_)));
        assert!(matches!(cb(&mut op,1,3,LANGS,&n).unwrap(),PepperCallback::Success(_)));assert_eq!(p.optional_denials(),0);
        let row=json!({"url":"en","title":"Pepper&Carrot","cover":absolute(COVER)});op.finish_metadata(&json!({"items":[row],"hasNextPage":false})).unwrap();
        let mut op=p.begin(&b,2,Target::Cover,deadline()).unwrap();assert!(matches!(cb(&mut op,2,1,COVER,&n).unwrap(),PepperCallback::Success(_)));assert!(op.finish_media("image/jpeg",vec![0xff,0xd8,0xff,0xd9]).is_ok());
        let mut op=p.begin(&b,3,Target::Details,deadline()).unwrap();cb(&mut op,3,1,LAST,&n).unwrap();op.finish_metadata(&json!({"title":"Pepper&Carrot","cover":absolute(COVER),"author":"David Revoy"})).unwrap();
        let mut op=p.begin(&b,4,Target::Chapters,deadline()).unwrap();cb(&mut op,4,1,LAST,&n).unwrap();cb(&mut op,4,2,LIST,&n).unwrap();op.finish_metadata(&json!([{"url":CHAPTER,"name":"Episode 1 authored locator"}])).unwrap();assert_eq!(p.chapter_name().unwrap(),"Episode 1 authored locator");
        let mut op=p.begin(&b,5,Target::Pages,deadline()).unwrap();cb(&mut op,5,1,CHAPTER,&n).unwrap();let rows=MEDIA.iter().enumerate().map(|(i,path)|json!({"index":i,"url":"","imageUrl":absolute(path)})).collect::<Vec<_>>();op.finish_metadata(&json!(rows)).unwrap();
        let receipt=p.manifest().unwrap();let mut op=p.begin(&b,6,Target::Image{session:receipt.session,digest:receipt.digest,slot:3},deadline()).unwrap();cb(&mut op,6,1,MEDIA[3],&n).unwrap();op.finish_media("image/jpeg",vec![0xff,0xd8,0xff,0xd9]).unwrap();
        p.close_manifest().unwrap();assert!(p.begin(&b,7,Target::Image{session:receipt.session,digest:receipt.digest,slot:3},deadline()).is_err());assert_eq!(n.get(),9);
    }
    #[test]
    fn pepper_closed_refuses_wrong_scope_url_method_headers_and_live_without_factory(){
        for (url,method,headers) in [
            (absolute(COVER),"GET",json!([])),(absolute(CHAPTER),"GET",json!([])),(absolute(LIST),"GET",json!([])),
            (format!("{}?",absolute(LAST)),"GET",json!([])),(format!("{}?a=b",absolute(LAST)),"GET",json!([])),
            (format!("https://peppercarrot.com{LAST}"),"GET",json!([])),(format!("https://WWW.peppercarrot.com{LAST}"),"GET",json!([])),
            (format!("https://www.peppercarrot.com:443{LAST}"),"GET",json!([])),(format!("https://u@www.peppercarrot.com{LAST}"),"GET",json!([])),
            (absolute(LAST),"HEAD",json!([])),(absolute(LAST),"POST",json!([])),(absolute(LAST),"GET",json!([{"name":"cookie","value":"x"}])),
            (OPTIONAL.to_owned(),"GET",json!([{"name":"authorization","value":"x"}])),(OPTIONAL.replace("project_id=76196","project_id=1"),"GET",json!([])),
        ]{let p=profile();let mut op=p.begin(p.binding(),1,Target::Popular{page:1},deadline()).unwrap();let n=Cell::new(0);
            let f=frame(ReaderOp::Catalogue,1,1,&url,method,headers);assert!(op.callback_with(&f,&AtomicBool::new(false),|a,m,b,_|send(&n,a,m,b)).is_err(),"wrong request was not refused");assert_eq!(n.get(),0);
        }
        let optional_profile=profile();let mut optional=optional_profile.begin(optional_profile.binding(),1,Target::Popular{page:1},deadline()).unwrap();let calls=Cell::new(0);
        assert!(matches!(cb(&mut optional,1,1,OPTIONAL,&calls).unwrap(),PepperCallback::OptionalDenied(_)));assert_eq!(calls.get(),0);assert_eq!(optional_profile.optional_denials(),1);
        assert!(matches!(cb(&mut optional,1,2,LAST,&calls).unwrap(),PepperCallback::Success(_)));assert_eq!(calls.get(),1);
        let p=profile();let b=p.binding().clone();assert!(p.begin(&b,1,Target::Popular{page:2},deadline()).is_err());assert!(p.begin(&b,1,Target::Cover,deadline()).is_err());assert!(p.begin(&b,1,Target::Pages,deadline()).is_err());
        let mut wrong=b.clone();wrong.generation+=1;assert!(p.begin(&wrong,1,Target::Popular{page:1},deadline()).is_err());
        let mut op=p.begin(&b,1,Target::Popular{page:1},deadline()).unwrap();assert!(p.begin(&b,2,Target::Popular{page:1},deadline()).is_err());
        let f=frame(ReaderOp::Catalogue,1,1,&absolute(LAST),"GET",json!([]));assert!(op.callback_live(&f,&AtomicBool::new(false)).is_err());
        let n=Cell::new(0);assert!(op.callback_with(&f,&AtomicBool::new(false),|_,_,_,_|{n.set(n.get()+1);Ok(Hop::Redirect("/other".into()))}).is_err());assert_eq!(n.get(),1);
    }
}
