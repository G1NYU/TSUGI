//! Native-owned ephemeral cover receipts, no renderer URL or production dispatch.
use super::{ScancoreRuntimeAdmission,CHANGED,UNAVAILABLE,CANCELLED,Result,Engine};
use crate::{read_native_host_transport::{Op,broker_lab::{Target,MangaTarget}},read_source_broker::{
    ActorBinding,ReaderOp,manifest::{ManifestSourceBroker,scancore_cover::{CoverGrant,CoverReceipt,CurrentRow}},profiles::StoredMangaTarget}};
use serde::Deserialize;
use serde_json::{Value,json};
use std::{collections::BTreeMap,io::Cursor,sync::{Arc,atomic::{AtomicBool,Ordering}}};
const MAX_RECEIPTS:usize=512;
const MAX_COVER:usize=4*1024*1024;
const MAX_PIXELS:u64=4_000_000;
const INVALID:&str="Invalid Reader cover image.";
#[derive(Debug,Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CoverRequest{manga:QualifiedManga,receipt:String}
#[derive(Debug,Deserialize)]
#[serde(deny_unknown_fields)]
struct QualifiedManga{engine:Engine,source:String,id:String,language:String}
fn hex(bytes:&[u8])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
impl CoverRequest{
    pub(crate) fn from_action(id:i32,source:String,language:String,receipt:String)->Result<Self>{
        if id<=0||source.parse::<i64>().ok().is_none_or(|s|s==0||s.to_string()!=source)||
            language.is_empty()||language.len()>32||!language.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')||
            receipt.len()!=64||receipt.bytes().all(|b|b==b'0')||
            !receipt.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')){return Err(CHANGED)}
        Ok(Self{manga:QualifiedManga{engine:Engine::Mihon,source,id:id.to_string(),language},receipt})
    }
    fn id(&self)->Result<i32>{
        let id=self.manga.id.parse::<i32>().map_err(|_|CHANGED)?;
        if id<=0||id.to_string()!=self.manga.id||!matches!(self.manga.engine,Engine::Mihon){return Err(CHANGED)}Ok(id)
    }
}
/// Construct only with current native runtime/registry/DB witness. The caller
/// must supply fresh current grant and row before AND after each actual I/O.
pub(crate) struct CurrentCoverSnapshot{
    binding:ActorBinding,language:String,runtime:[u8;32],manga:MangaTarget,row:Value,grant:Arc<CoverGrant>,
}
impl CurrentCoverSnapshot{
    pub(crate) fn from_native(admission:&ScancoreRuntimeAdmission,binding:ActorBinding,manga:MangaTarget,row:Value,grant:Arc<CoverGrant>)->Result<Self>{
        if !admission.matches(&binding,&admission.language)||manga.handle<=0||manga.locator.is_empty(){return Err(CHANGED)}
        Ok(Self{binding,language:admission.language.clone(),runtime:admission.runtime_sha,manga,row,grant})
    }
    /// Current native actor supplies held admission and CURRENT registry
    /// descriptor. Re-read actual source-qualified stored raw row.
    #[cfg(all(windows,feature="native-reader"))]
    pub(crate) fn from_database(state:&crate::read_native_state::NativeReaderState,
        descriptor:&crate::read_source_broker::manifest::PolicyDescriptor,admission:&ScancoreRuntimeAdmission,
        binding:ActorBinding,id:i32,grant:Arc<CoverGrant>)->Result<Self>{
        if descriptor.source()!=binding.source||descriptor.package_sha256()!=binding.package_sha256||
            state.load_source_permissions(descriptor)?.is_none()||id<=0{return Err(CHANGED)}
        let target=state.manga_target(id)?;
        if target.source!=binding.source.to_string(){return Err(CHANGED)}
        Self::from_native(admission,binding,MangaTarget{handle:id,locator:target.locator},target.raw,grant)
    }
    fn stored(&self)->CurrentRow<'_>{
        CurrentRow{manga:StoredMangaTarget{source:self.binding.source,package_sha256:self.binding.package_sha256,generation:self.binding.generation,
            manga_handle:self.manga.handle,manga_locator:&self.manga.locator},row:&self.row,language:&self.language,runtime:self.runtime}
    }
    fn owner_matches(&self,book:&CoverBook)->bool{
        self.binding==book.binding&&self.language==book.language&&self.runtime==book.runtime
    }
}
/// Native actor calls this for EVERY known Scancore-owned row before optional
/// receipt projection, even cached/library/revoked/no grant/no current worker.
/// Explicit null sentinel means the renderer must not consult legacy ID cache.
pub(crate) fn project_unavailable(row:&mut Value,id:i32,source:i64)->bool{
    let Some(object)=row.as_object_mut()else{return false};
    object.remove("scancoreCover");
    if id<=0||source==0||object.get("id").and_then(Value::as_i64)!=Some(i64::from(id))||
        object.get("sourceId").and_then(Value::as_str)!=Some(source.to_string().as_str()){return false}
    object.insert("scancoreCover".into(),Value::Null);true
}
struct Entry{receipt:CoverReceipt,tag:[u8;32],seq:u64}
pub(crate) struct CoverBook{
    binding:ActorBinding,language:String,runtime:[u8;32],last_metadata_seq:u64,seen_in_seq:std::collections::BTreeSet<i32>,
    rows:BTreeMap<i32,Entry>,closed:bool,
}
impl CoverBook{
    pub(crate) fn new(admission:&ScancoreRuntimeAdmission)->Result<Self>{
        if !admission.matches(&admission.binding,&admission.language){return Err(CHANGED)}
        Ok(Self{binding:admission.binding.clone(),language:admission.language.clone(),runtime:admission.runtime_sha,
            last_metadata_seq:0,seen_in_seq:Default::default(),rows:Default::default(),closed:false})
    }
    /// Called only on successful validated native metadata operation after its
    /// exact source-qualified DB upsert, not renderer or cached-only metadata.
    pub(crate) fn observe(&mut self,seq:u64,current:&CurrentCoverSnapshot,broker:&ManifestSourceBroker,op:ReaderOp,result:&Value)->Result<String>{
        if self.closed||!current.owner_matches(self)||seq==0||seq>i64::MAX as u64||seq<self.last_metadata_seq{return Err(CHANGED)}
        if seq>self.last_metadata_seq{self.last_metadata_seq=seq;self.seen_in_seq.clear();}
        let id=current.manga.handle;
        if self.seen_in_seq.len()>=256||!self.seen_in_seq.insert(id){return Err(CHANGED)}
        // A current changed row or invalid cover removes the previous proof,
        // never preserve a stale receipt for the same manga.
        self.rows.remove(&id);
        let mut tag=[0;32];getrandom::fill(&mut tag).map_err(|_|UNAVAILABLE)?;
        if tag==[0;32]||self.rows.values().any(|e|e.tag==tag){return Err(UNAVAILABLE)}
        let receipt=broker.accept_scancore_cover(&current.binding,&current.stored(),&current.grant,op,result,tag).map_err(|_|UNAVAILABLE)?;
        if self.rows.len()>=MAX_RECEIPTS{
            let evict=self.rows.iter().min_by_key(|(id,e)|(e.seq,**id)).map(|(id,_)|*id).ok_or(UNAVAILABLE)?;
            self.rows.remove(&evict);
        }
        self.rows.insert(id,Entry{receipt,tag,seq});Ok(hex(&tag))
    }
    pub(crate) fn clear(&mut self){self.rows.clear();self.closed=true;/* revoked book never remints */}
    pub(crate) fn forget(&mut self,id:i32){self.rows.remove(&id);}
    fn current(&self,id:i32,entry:&Entry,broker:&ManifestSourceBroker,snapshot:&CurrentCoverSnapshot)->Result<()>{
        if !snapshot.owner_matches(self)||snapshot.manga.handle!=id{return Err(CHANGED)}
        broker.verify_scancore_cover(&self.binding,&snapshot.stored(),&snapshot.grant,&entry.receipt,entry.tag).map_err(|_|CHANGED)
    }
    /// Native response projection only; legacy thumbnail field untouched.
    /// No receipt is ever projected from stale/cached-only/raw source data.
    pub(crate) fn project_row(&mut self,broker:&ManifestSourceBroker,snapshot:&CurrentCoverSnapshot,row:&mut Value)->bool{
        let id=snapshot.manga.handle;
        if !project_unavailable(row,id,self.binding.source)||self.closed{return false}
        let Some(entry)=self.rows.get(&id)else{return false};
        if self.current(id,entry,broker,snapshot).is_err(){self.rows.remove(&id);return false}
        row["scancoreCover"]=json!({"id":id,"source":self.binding.source.to_string(),
            "language":self.language,"receipt":hex(&entry.tag)});true
    }
    /// Native actor serializes grant/registry changes vs pending I/O; callback
    /// closure still re-reads current state every time. Any actual stale/error
    /// current snapshot irreversibly removes the matching receipt.
    pub(crate) fn fetch(&mut self,request:&CoverRequest,broker:&ManifestSourceBroker,stop:&AtomicBool,
        mut load:impl FnMut(i32)->Result<CurrentCoverSnapshot>,
        mut send:impl FnMut(&ActorBinding,Op,Value,Target)->Result<Vec<u8>>)->Result<DecodedCover>{
        if self.closed{return Err(CHANGED)}
        let id=request.id()?;
        if request.manga.source!=self.binding.source.to_string()||request.manga.language!=self.language{return Err(CHANGED)}
        let entry=self.rows.get(&id).ok_or(CHANGED)?;
        if request.receipt!=hex(&entry.tag){return Err(CHANGED)}
        if stop.load(Ordering::Acquire){return Err(CANCELLED)}
        let result=(||{
            let snapshot=load(id)?;self.current(id,entry,broker,&snapshot)?;
            if stop.load(Ordering::Acquire){return Err(CANCELLED)}
            let body=json!({"imageUrl":entry.receipt.image_url()});
            let target=Target::Cover{manga:snapshot.manga.clone(),row:snapshot.row.clone(),language:snapshot.language.clone(),
                runtime:snapshot.runtime,grant:snapshot.grant.clone(),receipt:entry.receipt.clone(),tag:entry.tag};
            let wire=send(&self.binding,Op::Cover,body,target)?;
            if stop.load(Ordering::Acquire){return Err(CANCELLED)}
            self.current(id,entry,broker,&load(id)?)?;
            let decoded=decode_cover_wire(wire)?;
            if stop.load(Ordering::Acquire){return Err(CANCELLED)}
            self.current(id,entry,broker,&load(id)?)?;
            Ok(decoded)
        })();
        if result.is_err(){self.rows.remove(&id);}
        result
    }
    pub(crate) fn fetch_qualified(&mut self,request:&CoverRequest,broker:&ManifestSourceBroker,stop:&AtomicBool,
        load:impl FnMut(i32)->Result<CurrentCoverSnapshot>,
        send:impl FnMut(&ActorBinding,Op,Value,Target)->Result<Vec<u8>>)->Result<CoverDelivery>{
        let id=request.id()?;
        let image=self.fetch(request,broker,stop,load,send)?;
        Ok(CoverDelivery{id,source:self.binding.source.to_string(),language:self.language.clone(),receipt:request.receipt.clone(),image})
    }
}
/// Keep exact native ownership with verified image until existing desktop
/// single-slot staging. Never returns a remote URL or path.
pub(crate) struct CoverDelivery{pub(crate) id:i32,pub(crate) source:String,pub(crate) language:String,pub(crate) receipt:String,pub(crate) image:DecodedCover}
impl CoverDelivery{
    pub(crate) fn identity(&self)->Value{json!({"mangaId":self.id,"source":self.source,"language":self.language,"receipt":self.receipt})}
}
/// Internal native relay frame only; source response is strict bounded JSON
/// outside this struct, no renderer-visible raw path or untrusted MIME.
pub(crate) fn cover_wire(mime:&str,bytes:Vec<u8>)->Result<Vec<u8>>{
    if !matches!(mime,"image/png"|"image/jpeg"|"image/gif"|"image/webp")||bytes.is_empty()||bytes.len()>MAX_COVER{return Err(INVALID)}
    let mut out=Vec::with_capacity(1+mime.len()+bytes.len());out.push(mime.len() as u8);out.extend(mime.as_bytes());out.extend(bytes);Ok(out)
}
pub(crate) struct DecodedCover{pub(crate) mime:String,pub(crate) bytes:Vec<u8>,pub(crate) width:u32,pub(crate) height:u32}
impl DecodedCover{
    pub(crate) fn mime_static(&self)->Result<&'static str>{match self.mime.as_str(){
        "image/png"=>Ok("image/png"),"image/jpeg"=>Ok("image/jpeg"),"image/webp"=>Ok("image/webp"),"image/gif"=>Ok("image/gif"),_=>Err(INVALID)
    }}
}
fn limits()->image::Limits{let mut l=image::Limits::default();l.max_image_width=Some(4096);l.max_image_height=Some(4096);l.max_alloc=Some(MAX_PIXELS*8);l}
fn dimensions(w:u32,h:u32)->Result<()>{
    if w==0||h==0||w>4096||h>4096||u64::from(w)*u64::from(h)>MAX_PIXELS{return Err(INVALID)}Ok(())
}
fn static_decode<D:image::ImageDecoder>(mut decoder:D)->Result<(u32,u32)>{
    decoder.set_limits(limits()).map_err(|_|INVALID)?;let (w,h)=decoder.dimensions();dimensions(w,h)?;
    let len=usize::try_from(decoder.total_bytes()).map_err(|_|INVALID)?;
    if len==0||len>MAX_PIXELS as usize*8{return Err(INVALID)}
    decoder.read_image(&mut vec![0;len]).map_err(|_|INVALID)?;Ok((w,h))
}
fn decode_cover_wire(wire:Vec<u8>)->Result<DecodedCover>{
    use image::{AnimationDecoder,ImageDecoder};
    let n=usize::from(*wire.first().ok_or(INVALID)?);
    let mime=std::str::from_utf8(wire.get(1..=n).ok_or(INVALID)?).map_err(|_|INVALID)?.to_owned();
    let bytes=wire.get(1+n..).ok_or(INVALID)?;
    if bytes.is_empty()||bytes.len()>MAX_COVER{return Err(INVALID)}
    let (width,height)=match mime.as_str(){
        "image/png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n")=>{
            let d=image::codecs::png::PngDecoder::with_limits(Cursor::new(bytes),limits()).map_err(|_|INVALID)?;
            if d.is_apng().map_err(|_|INVALID)?{return Err(INVALID)}static_decode(d)?},
        "image/jpeg" if bytes.starts_with(&[0xff,0xd8,0xff])=>static_decode(image::codecs::jpeg::JpegDecoder::new(Cursor::new(bytes)).map_err(|_|INVALID)?)?,
        "image/webp" if bytes.starts_with(b"RIFF")&&bytes.get(8..12)==Some(b"WEBP")=>{
            let d=image::codecs::webp::WebPDecoder::new(Cursor::new(bytes)).map_err(|_|INVALID)?;
            if d.has_animation(){return Err(INVALID)}static_decode(d)?},
        "image/gif" if bytes.starts_with(b"GIF87a")||bytes.starts_with(b"GIF89a")=>{
            let mut d=image::codecs::gif::GifDecoder::new(Cursor::new(bytes)).map_err(|_|INVALID)?;
            d.set_limits(limits()).map_err(|_|INVALID)?;let (w,h)=d.dimensions();dimensions(w,h)?;
            let mut frames=d.into_frames();let frame=frames.next().ok_or(INVALID)?.map_err(|_|INVALID)?;drop(frame);
            if frames.next().is_some(){return Err(INVALID)}(w,h)},
        _=>return Err(INVALID),
    };
    Ok(DecodedCover{mime,bytes:bytes.to_vec(),width,height})
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::read_source_broker::manifest::scancore_cover::tests::fixture_mode;
    use image::{DynamicImage,RgbImage,Rgb,ImageFormat,GenericImageView};
    fn authored(pixel:[u8;3])->Vec<u8>{let mut out=Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(RgbImage::from_pixel(2,3,Rgb(pixel))).write_to(&mut out,ImageFormat::Png).unwrap();out.into_inner()}
    fn row(id:i32)->Value{json!({"url":format!("/series/{id}"),"title":format!("Owned {id}"),"thumbnailUrl":format!("https://fixture.example.com/covers/{id}.png")})}
    fn current(admission:&ScancoreRuntimeAdmission,b:&ActorBinding,id:i32,row:Value,grant:Arc<CoverGrant>)->CurrentCoverSnapshot{
        CurrentCoverSnapshot::from_native(admission,b.clone(),MangaTarget{handle:id,locator:format!("/series/{id}")},row,grant).unwrap()
    }
    fn request(id:i32,tag:&str)->CoverRequest{serde_json::from_value(json!({"manga":{"engine":"mihon","source":"42","id":id.to_string(),"language":"en"},"receipt":tag})).unwrap()}
    #[test]
    fn product_projection_qualified_response_and_stale_refusal(){
        let(p,g,b)=fixture_mode(true);let g=Arc::new(g);
        let admission=ScancoreRuntimeAdmission{binding:b.clone(),language:"en".into(),runtime_sha:[5;32]};
        let mut book=CoverBook::new(&admission).unwrap();let stop=AtomicBool::new(false);
        let raw=row(1);let c=||current(&admission,&b,1,raw.clone(),g.clone());
        let result=json!({"manga":raw});
        let tag=book.observe(3,&c(),&p,ReaderOp::Details,&result).unwrap();
        let mut projected=json!({"id":1,"sourceId":"42","thumbnailUrl":null,"scancoreCover":{"forged":true}});
        assert!(book.project_row(&p,&c(),&mut projected));
        assert_eq!(projected,json!({"id":1,"sourceId":"42","thumbnailUrl":null,"scancoreCover":{"id":1,"source":"42","language":"en","receipt":tag}}));
        let mut wrong=json!({"id":2,"sourceId":"42","thumbnailUrl":"legacy","scancoreCover":{"forged":true}});
        assert!(!book.project_row(&p,&c(),&mut wrong));assert_eq!(wrong,json!({"id":2,"sourceId":"42","thumbnailUrl":"legacy"}));
        for (source,lang,token) in [("042","en",tag.as_str()),("42","en/../../",tag.as_str()),("42","en","https://bad.example.com/image"),("42","en","0")]{
            assert!(CoverRequest::from_action(1,source.into(),lang.into(),token.into()).is_err());
        }
        let req=CoverRequest::from_action(1,"42".into(),"en".into(),tag.clone()).unwrap();
        let png=authored([23,45,67]);let delivery=book.fetch_qualified(&req,&p,&stop,|_|Ok(c()),|_,_,_,_|cover_wire("image/png",png.clone())).unwrap();
        assert_eq!(delivery.identity(),json!({"mangaId":1,"source":"42","language":"en","receipt":tag}));
        assert_eq!(delivery.image.mime_static().unwrap(),"image/png");assert_eq!(delivery.image.bytes,png);
        let mut changed=c();changed.row["title"]=json!("Changed");
        assert!(!book.project_row(&p,&changed,&mut projected));assert_eq!(projected.get("scancoreCover"),Some(&Value::Null));
        assert!(!book.project_row(&p,&c(),&mut projected));assert_eq!(projected.get("scancoreCover"),Some(&Value::Null));
        let mut cached=json!({"id":1,"sourceId":"42","thumbnailUrl":"native-cover:1"});
        assert!(project_unavailable(&mut cached,1,42));assert_eq!(cached.get("scancoreCover"),Some(&Value::Null));
        assert_eq!(cached["thumbnailUrl"],"native-cover:1");
        book.clear();assert!(!book.project_row(&p,&c(),&mut cached));assert_eq!(cached.get("scancoreCover"),Some(&Value::Null));
        assert!(book.fetch_qualified(&req,&p,&stop,|_|panic!("stale DB"),|_,_,_,_|panic!("stale send")).is_err());
    }
    #[test]
    fn exact_parent_book_lifecycle_full_decode_and_revoke(){
        let(p,g,b)=fixture_mode(true);let g=Arc::new(g);
        let admission=ScancoreRuntimeAdmission{binding:b.clone(),language:"en".into(),runtime_sha:[5;32]};
        let mut book=CoverBook::new(&admission).unwrap();let stop=AtomicBool::new(false);
        let r1=row(1);let r2=row(2);let result=json!({"mangas":[r1,r2]});
        let c1=||current(&admission,&b,1,r1.clone(),g.clone());let c2=||current(&admission,&b,2,r2.clone(),g.clone());
        let t1=book.observe(3,&c1(),&p,ReaderOp::Catalogue,&result).unwrap();
        let t2=book.observe(3,&c2(),&p,ReaderOp::Catalogue,&result).unwrap();assert_ne!(t1,t2);
        assert!(book.observe(3,&c1(),&p,ReaderOp::Catalogue,&result).is_err());
        assert!(book.observe(2,&c1(),&p,ReaderOp::Catalogue,&result).is_err());
        assert!(book.fetch(&request(1,&t2),&p,&stop,|_|panic!("wrong manga DB"),|_,_,_,_|panic!("wrong manga send")).is_err());
        let mut wrong=request(1,&t1);wrong.manga.language="fr".into();
        assert!(book.fetch(&wrong,&p,&stop,|_|panic!("wrong language DB"),|_,_,_,_|panic!("wrong language send")).is_err());
        wrong.manga.language="en".into();wrong.manga.source="43".into();
        assert!(book.fetch(&wrong,&p,&stop,|_|panic!("wrong source DB"),|_,_,_,_|panic!("wrong source send")).is_err());
        assert!(serde_json::from_value::<CoverRequest>(json!({"manga":{"engine":"mihon","source":"42","id":"1","language":"en"},"receipt":t1,"url":"https://bad.example.com"})).is_err());
        let png1=authored([12,34,56]);let png2=authored([65,43,21]);
        for (i,(tag,png)) in [(&t1,&png1),(&t2,&png2)].iter().enumerate(){
            let id=i as i32+1;let mut calls=0;
            let decoded=book.fetch(&request(id,tag),&p,&stop,|got|{assert_eq!(got,id);calls+=1;Ok(if id==1{c1()}else{c2()})},|_,op,body,target|{
                assert_eq!(op,Op::Cover);assert_eq!(body,json!({"imageUrl":format!("https://fixture.example.com/covers/{id}.png")}));
                assert!(matches!(target,Target::Cover{..}));cover_wire("image/png",png.to_vec())
            }).unwrap();
            assert_eq!(calls,3);assert_eq!((decoded.width,decoded.height),(2,3));assert_eq!(decoded.mime,"image/png");assert_eq!(&decoded.bytes,*png);
            let image=image::load_from_memory(&decoded.bytes).unwrap();assert_eq!(&image.get_pixel(1,2).0[..3],if id==1{&[12,34,56]}else{&[65,43,21]});
        }
        // Actual native owner changes after I/O: discard bytes and permanently
        // remove exact receipt, even if prior row later reappears.
        let mut count=0;assert!(book.fetch(&request(1,&t1),&p,&stop,|_|{
            count+=1;let mut c=c1();if count==2{c.row["title"]=json!("changed")}Ok(c)
        },|_,_,_,_|cover_wire("image/png",png1.clone())).is_err());
        assert!(book.fetch(&request(1,&t1),&p,&stop,|_|panic!("stale DB"),|_,_,_,_|panic!("stale send")).is_err());
        let t3=book.observe(4,&c1(),&p,ReaderOp::Details,&json!({"manga":r1})).unwrap();assert_ne!(t1,t3);
        assert!(book.fetch(&request(1,&t3),&p,&stop,|_|Ok(c1()),|_,_,_,_|{stop.store(true,Ordering::Release);cover_wire("image/png",png1.clone())}).is_err());
        stop.store(false,Ordering::Release);
        assert!(book.fetch(&request(1,&t3),&p,&stop,|_|panic!("cancelled stale DB"),|_,_,_,_|panic!("cancelled stale send")).is_err());
        assert!(book.fetch(&request(2,&t2),&p,&stop,|_|Ok(c2()),|_,_,_,_|cover_wire("image/jpeg",png2.clone())).is_err());
        book.clear();assert!(book.observe(5,&c2(),&p,ReaderOp::Catalogue,&result).is_err());
        assert!(decode_cover_wire(cover_wire("image/png",vec![1,2,3]).unwrap()).is_err());
        assert!(cover_wire("image/png",vec![0;MAX_COVER+1]).is_err());
        assert!(cover_wire("image/avif",png1).is_err());
    }
}
