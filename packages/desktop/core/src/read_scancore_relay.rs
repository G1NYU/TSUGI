//! Dormant media-only bridge. Existing Work/BrokerPlan owns authority; no
//! production constructor, launch, network client or renderer route here.
use crate::{read_native_host_transport::{Op,Work,FAILED,REQUEST_MAX,CALLBACK_OP,broker_lab::{BrokerPlan,Target,Scope}},
    read_source_broker::ActorBinding};
use serde::{Deserialize,Deserializer,de::{self,MapAccess,Visitor}};
use serde_json::{json,Value};
use std::{collections::BTreeMap,io::{BufRead,Write},sync::atomic::{AtomicBool,Ordering},time::Instant};
const MAX_MEDIA:usize=4*1024*1024;
const MAX_DOCUMENT:usize=512*1024;
const MAX_LINE:usize=2*MAX_MEDIA+4096;
const MAX_META:usize=32*1024;
type Result<T>=std::result::Result<T,&'static str>;
struct Owner{binding:ActorBinding,package:String,jar:String,signer:String}
pub(crate) struct MediaRelay{owner:Owner,outer:u64,ask:u64,closed:bool}
#[derive(Deserialize)] #[serde(deny_unknown_fields)]
struct Ask{ask:u64,method:String,params:AskParams}
#[derive(Deserialize)] #[serde(deny_unknown_fields)]
struct AskParams{method:String,url:String,headers:Headers}
struct Headers(BTreeMap<String,String>);
impl<'de> Deserialize<'de> for Headers{
    fn deserialize<D:Deserializer<'de>>(d:D)->std::result::Result<Self,D::Error>{
        struct V;
        impl<'de> Visitor<'de> for V{
            type Value=Headers;
            fn expecting(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{f.write_str("bounded unique lowercase headers")}
            fn visit_map<M:MapAccess<'de>>(self,mut m:M)->std::result::Result<Headers,M::Error>{
                let mut out=BTreeMap::new();
                while let Some((name,value))=m.next_entry::<String,String>()?{
                    if out.len()>=12||!matches!(name.as_str(),"accept"|"accept-language"|"accept-encoding"|"user-agent"|"referer"|"origin"|"x-requested-with")
                        ||value.is_empty()||value.len()>2048||!value.bytes().all(|b|matches!(b,b' '..=b'~'))||out.insert(name,value).is_some(){
                        return Err(de::Error::custom("refused header"))
                    }
                }
                Ok(Headers(out))
            }
        }
        d.deserialize_map(V)
    }
}
#[derive(Deserialize)] #[serde(deny_unknown_fields)]
struct Response<T>{id:u64,result:T}
#[derive(Deserialize)] #[serde(deny_unknown_fields,rename_all="camelCase")]
struct Resolved{image_url:String}
#[derive(Deserialize)] #[serde(deny_unknown_fields,rename_all="camelCase")]
struct Media{mime:String,body_hex:String}
fn text(s:&str,cap:usize)->bool{!s.is_empty()&&s.len()<=cap&&!s.chars().any(|c|c.is_control())}
fn hex(s:&str,n:usize)->bool{s.len()==n&&s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn image(s:&str)->bool{matches!(s,"image/png"|"image/jpeg"|"image/webp"|"image/gif"|"image/avif")}
fn document(s:&str)->bool{matches!(s,"application/json"|"text/html"|"application/xhtml+xml"|"text/plain"|"application/xml"|"text/xml")}
fn alive(w:&Work)->Result<()>{if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{Err(FAILED)}else{Ok(())}}
fn read_line(r:&mut impl BufRead,limit:usize)->Result<Vec<u8>>{
    let mut out=Vec::new();
    loop{let b=r.fill_buf().map_err(|_|FAILED)?;if b.is_empty(){return Err(FAILED)}
        let end=b.iter().position(|v|*v==b'\n');let n=end.unwrap_or(b.len());
        if out.len().checked_add(n).filter(|v|*v<=limit).is_none(){return Err(FAILED)}
        out.extend_from_slice(&b[..n]);r.consume(n+usize::from(end.is_some()));if end.is_some(){break}
    }
    if out.last()==Some(&b'\r'){out.pop();}if out.is_empty(){return Err(FAILED)}Ok(out)
}
fn write_line(w:&mut impl Write,v:&Value)->Result<()>{
    let b=serde_json::to_vec(v).map_err(|_|FAILED)?;if b.len()>MAX_LINE{return Err(FAILED)}
    w.write_all(&b).map_err(|_|FAILED)?;w.write_all(b"\n").map_err(|_|FAILED)?;w.flush().map_err(|_|FAILED)
}
impl MediaRelay{
    // Test only. Future native held-runtime/registry/Job owner must mint
    // this exact source/generation/owned held JAR/signer, not arbitrary paths.
    #[cfg(test)]
    fn authored(binding:ActorBinding)->Self{Self{owner:Owner{binding,package:"com.tsugi.fixture.scancore".into(),
        jar:r"C:\owned\exact-held.jar".into(),signer:"03".repeat(32)},outer:0,ask:0,closed:false}}
    // Only the native held launcher can produce this identity. The
    // bootstrap consumes global ids 1/2; subsequent Work starts at 3.
    pub(in crate::read_scancore_parent) fn held(binding:ActorBinding,package:String,jar:String,signer:String)->Self{
        Self{owner:Owner{binding,package,jar,signer},outer:0,ask:0,closed:false}
    }
    pub(in crate::read_scancore_parent) fn bootstrap(&mut self,w:Work,input:&mut impl Write,output:&mut impl BufRead)->Result<Vec<u8>>{
        let result=(||{
            alive(&w)?;
            if self.closed||self.outer!=0||self.ask!=0||w.op!=Op::Inventory||w.seq!=2||
                w.src!=self.owner.binding.source||!w.payload.is_empty()||w.broker.is_some(){return Err(FAILED)}
            write_line(input,&json!({"id":1,"method":"hello","params":{}}))?;
            let hello:Response<Value>=serde_json::from_slice(&read_line(output,MAX_META)?).map_err(|_|FAILED)?;
            if hello.id!=1||hello.result["version"]!="21"{return Err(FAILED)}alive(&w)?;
            write_line(input,&json!({"id":2,"method":"load","params":{"pkg":self.owner.package,"apk":self.owner.jar,"signer":self.owner.signer}}))?;
            let inventory:Response<Value>=serde_json::from_slice(&read_line(output,MAX_DOCUMENT)?).map_err(|_|FAILED)?;
            if inventory.id!=2||inventory.result.as_array().is_none_or(|a|a.is_empty()||a.len()>128){return Err(FAILED)}
            alive(&w)?;self.outer=2;
            serde_json::to_vec(&json!({"version":"21","inventory":inventory.result})).map_err(|_|FAILED)
        })();if result.is_err(){self.closed=true}result
    }
    pub(in crate::read_scancore_parent) fn shutdown(&mut self,input:&mut impl Write,output:&mut impl BufRead)->Result<Vec<u8>>{
        if self.closed||self.outer<2{return Err(FAILED)}
        let seq=self.outer.checked_add(1).filter(|n|*n<=i64::MAX as u64).ok_or(FAILED)?;
        self.closed=true;self.outer=seq;
        write_line(input,&json!({"id":seq,"method":"shutdown","params":{}}))?;
        let response:Response<Value>=serde_json::from_slice(&read_line(output,MAX_META)?).map_err(|_|FAILED)?;
        if response.id!=seq{return Err(FAILED)}Ok(vec![])
    }
    fn request(&self,w:&Work)->Result<Value>{
        alive(w)?;let b=&self.owner.binding;
        if self.closed||w.seq!=self.outer.checked_add(1).ok_or(FAILED)?||w.seq>i64::MAX as u64||w.src!=b.source||b.source==0
            ||b.generation==0||b.package_sha256==[0;32]||!text(&self.owner.package,256)||!text(&self.owner.jar,4096)
            ||!hex(&self.owner.signer,64)||w.payload.len()>REQUEST_MAX-18{return Err(FAILED)}
        let Some(BrokerPlan::Manifest{binding,target,..})=w.broker.as_ref()else{return Err(FAILED)};
        if binding!=b{return Err(FAILED)}
        // The metadata path accepts only the native actor's canonical
        // typed Work plus its existing exact scoped broker target.
        let metadata=match(w.op,target){
            (Op::Catalogue,Target::Catalogue{page,search})=>{
                let expected=json!({"mode":if search.is_some(){"search"}else{"popular"},"page":page,"query":search.as_deref().unwrap_or("")});
                if serde_json::to_vec(&expected).map_err(|_|FAILED)?!=w.payload{return Err(FAILED)}
                Some(if let Some(query)=search{("search",json!({"query":query,"page":page,"filters":[]}))}else{("popular",json!({"page":page}))})
            },
            (Op::Manga,Target::Details(manga))=>{
                let body:Value=serde_json::from_slice(&w.payload).map_err(|_|FAILED)?;
                let raw=body.get("manga").filter(|v|v.get("url").and_then(Value::as_str)==Some(manga.locator.as_str())).ok_or(FAILED)?;
                let details=body.get("fetchDetails").and_then(Value::as_bool).ok_or(FAILED)?;
                let chapters=body.get("fetchChapters").and_then(Value::as_bool).ok_or(FAILED)?;
                if details==chapters||serde_json::to_vec(&json!({"manga":raw,"chapters":[],"fetchDetails":details,"fetchChapters":chapters})).map_err(|_|FAILED)?!=w.payload{return Err(FAILED)}
                Some((if details{"details"}else{"chapters"},json!({"url":manga.locator})))
            },
            (Op::Chapter,Target::Pages(chapter))=>{
                let body:Value=serde_json::from_slice(&w.payload).map_err(|_|FAILED)?;
                let raw=body.get("chapter").filter(|v|v.get("url").and_then(Value::as_str)==Some(chapter.locator.as_str())).ok_or(FAILED)?;
                let name=raw.get("name").and_then(Value::as_str).filter(|s|text(s,4096)).ok_or(FAILED)?;
                if serde_json::to_vec(&json!({"chapter":raw})).map_err(|_|FAILED)?!=w.payload{return Err(FAILED)}
                Some(("pages",json!({"url":chapter.locator,"name":name})))
            },
            _=>None,
        };
        if let Some((method,mut params))=metadata{
            params["pkg"]=json!(self.owner.package);params["apk"]=json!(self.owner.jar);
            params["signer"]=json!(self.owner.signer);params["source"]=json!(b.source.to_string());
            return Ok(json!({"id":w.seq,"method":method,"params":params}))
        }
        if let (Op::Cover,Target::Cover{receipt,..})=(w.op,target){
            let mut expected=json!({"imageUrl":receipt.image_url()});
            if serde_json::to_vec(&expected).map_err(|_|FAILED)?!=w.payload{return Err(FAILED)}
            expected["pkg"]=json!(self.owner.package);expected["apk"]=json!(self.owner.jar);
            expected["signer"]=json!(self.owner.signer);expected["source"]=json!(b.source.to_string());
            return Ok(json!({"id":w.seq,"method":"coverBytes","params":expected}))
        }
        let (page,slot,derived,method)=match(w.op,target){
            (Op::ResolveImage,Target::ResolvePage{pages,slot,..})=>(pages.get(*slot).ok_or(FAILED)?,*slot,None,"resolveImage"),
            (Op::Page,Target::Image{pages,slot,..})=>(pages.get(*slot).ok_or(FAILED)?,*slot,None,"pageBytes"),
            (Op::Page,Target::ResolvedImage{pages,slot,receipt,..})=>(pages.get(*slot).ok_or(FAILED)?,*slot,Some(receipt.image_url()),"pageBytes"),
            _=>return Err(FAILED),
        };
        let mut expected=json!({"page":page,"slot":slot});if let Some(url)=derived{expected["resolvedImageUrl"]=json!(url)}
        // Work is internal actor-produced canonical JSON. Comparing exact
        // bytes rejects duplicate or malformed keys instead of Value coalescing.
        if serde_json::to_vec(&expected).map_err(|_|FAILED)?!=w.payload{return Err(FAILED)}
        expected["pkg"]=json!(self.owner.package);expected["apk"]=json!(self.owner.jar);
        expected["signer"]=json!(self.owner.signer);expected["source"]=json!(b.source.to_string());
        Ok(json!({"id":w.seq,"method":method,"params":expected}))
    }
    fn callback_frame(&mut self,w:&Work,a:Ask,nested:u64)->Result<Vec<u8>>{
        alive(w)?;
        if a.ask!=self.ask.checked_add(1).ok_or(FAILED)?||a.ask>i64::MAX as u64||nested==0||nested>24
            ||a.method!="tsugi-native-broker-v1"||a.params.method!="GET"||!text(&a.params.url,4096){return Err(FAILED)}
        let headers:Vec<Value>=a.params.headers.0.into_iter().map(|(name,value)|json!({"name":name,"value":value})).collect();
        let meta=serde_json::to_vec(&json!({"version":1,"seq":nested,"source":self.owner.binding.source.to_string(),
            "method":"GET","url":a.params.url,"headers":headers,"body_len":0})).map_err(|_|FAILED)?;
        if meta.len()>MAX_META{return Err(FAILED)}
        let mut f=Vec::with_capacity(37+meta.len());f.extend([2,CALLBACK_OP]);f.extend(w.seq.to_be_bytes());
        f.extend(w.src.to_be_bytes());f.extend([4,1,w.op as u8]);f.extend(nested.to_be_bytes());
        f.extend((meta.len() as u32).to_be_bytes());f.extend(0u32.to_be_bytes());f.extend(meta);self.ask=a.ask;Ok(f)
    }
    fn callback_answer(&self,w:&Work,nested:u64,f:&[u8])->Result<Value>{
        alive(w)?;if f.len()<40||u32::from_be_bytes(f[..4].try_into().map_err(|_|FAILED)?)as usize!=f.len()-4
            ||f[4..6]!=[2,CALLBACK_OP]||f[6..14]!=w.seq.to_be_bytes()||f[14..22]!=w.src.to_be_bytes()
            ||f[22..24]!=[1,w.op as u8]||f[24..32]!=nested.to_be_bytes(){return Err(FAILED)}
        let status=u16::from_be_bytes(f[32..34].try_into().map_err(|_|FAILED)?);
        let m=u16::from_be_bytes(f[34..36].try_into().map_err(|_|FAILED)?)as usize;
        let size=u32::from_be_bytes(f[36..40].try_into().map_err(|_|FAILED)?)as usize;
        if status!=200||m>128||m==0||size==0||40usize.checked_add(m).and_then(|n|n.checked_add(size))!=Some(f.len()){return Err(FAILED)}
        let mime=std::str::from_utf8(&f[40..40+m]).map_err(|_|FAILED)?;
        if (matches!(w.op,Op::Page|Op::Cover)&&(!image(mime)||size>MAX_MEDIA))||(matches!(w.op,Op::ResolveImage|Op::Catalogue|Op::Manga|Op::Chapter)&&(!document(mime)||size>MAX_DOCUMENT)){return Err(FAILED)}
        Ok(json!({"id":0,"method":"answer","params":{"ask":self.ask,"result":{"status":"200","mime":mime,"bodyHex":encode(&f[40+m..])}}}))
    }
    // Caller must use the existing bounded Job-owning pipe runner semantics:
    // on any I/O failure, cancellation, deadline or refused result, reap exact
    // child. This dormant adapter never starts/closes a real process itself.
    pub(crate) fn exchange(&mut self,w:Work,input:&mut impl Write,output:&mut impl BufRead)->Result<Vec<u8>>{
        self.exchange_with(w,input,output,|scope,frame,cancel|scope.callback(frame,cancel))
    }
    fn exchange_with(&mut self,w:Work,input:&mut impl Write,output:&mut impl BufRead,
        mut callback:impl FnMut(&Scope<'_>,&[u8],&AtomicBool)->Result<Vec<u8>>)->Result<Vec<u8>>{
        let result=self.exchange_inner(&w,input,output,&mut callback);if result.is_err(){self.closed=true}result
    }
    fn exchange_inner(&mut self,w:&Work,input:&mut impl Write,output:&mut impl BufRead,
        callback:&mut impl FnMut(&Scope<'_>,&[u8],&AtomicBool)->Result<Vec<u8>>)->Result<Vec<u8>>{
        let request=self.request(w)?;
        // Mandatory existing native broker scope for op11 AND op5.
        let scope=w.broker.as_ref().ok_or(FAILED)?.begin(w.op,w.src,w.seq,w.deadline)?;
        self.outer=w.seq;write_line(input,&request)?;let mut nested=0u64;
        loop{
            alive(w)?;let line=read_line(output,MAX_LINE)?;alive(w)?;
            if let Ok(ask)=serde_json::from_slice::<Ask>(&line){
                if line.len()>MAX_META{return Err(FAILED)}nested=nested.checked_add(1).ok_or(FAILED)?;
                let f=self.callback_frame(w,ask,nested)?;let reply=callback(&scope,&f,&w.cancel)?;
                let answer=self.callback_answer(w,nested,&reply)?;write_line(input,&answer)?;continue
            }
            let bytes=match w.op{
                Op::ResolveImage=>{let r:Response<Resolved>=serde_json::from_slice(&line).map_err(|_|FAILED)?;
                    if r.id!=w.seq||nested==0||!text(&r.result.image_url,4096){return Err(FAILED)}
                    // Native session independently validates approved media receipt.
                    serde_json::to_vec(&json!({"imageUrl":r.result.image_url})).map_err(|_|FAILED)?},
                Op::Catalogue|Op::Manga|Op::Chapter=>{
                    if line.len()>MAX_DOCUMENT{return Err(FAILED)}
                    let r:Response<Value>=serde_json::from_slice(&line).map_err(|_|FAILED)?;
                    if r.id!=w.seq||nested==0{return Err(FAILED)}
                    serde_json::to_vec(&r.result).map_err(|_|FAILED)?
                },
                Op::Cover=>{let r:Response<Media>=serde_json::from_slice(&line).map_err(|_|FAILED)?;
                    if r.id!=w.seq||nested==0{return Err(FAILED)}
                    super::cover::cover_wire(&r.result.mime,decode(&r.result.body_hex)?)?},
                Op::Page=>{let r:Response<Media>=serde_json::from_slice(&line).map_err(|_|FAILED)?;
                    if r.id!=w.seq||nested==0||!image(&r.result.mime){return Err(FAILED)}decode(&r.result.body_hex)?},
                _=>return Err(FAILED),
            };alive(w)?;return Ok(bytes)
        }
    }
}
fn encode(b:&[u8])->String{const H:&[u8]=b"0123456789abcdef";let mut out=String::with_capacity(b.len()*2);
    for v in b{out.push(H[(v>>4)as usize]as char);out.push(H[(v&15)as usize]as char)}out}
fn decode(s:&str)->Result<Vec<u8>>{if s.is_empty()||s.len()>2*MAX_MEDIA||s.len()%2!=0||!hex(s,s.len()){return Err(FAILED)}
    fn d(b:u8)->u8{if b<=b'9'{b-b'0'}else{b-b'a'+10}}Ok(s.as_bytes().chunks_exact(2).map(|p|d(p[0])*16+d(p[1])).collect())}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::{read_native_host_transport::broker_lab::{ChapterTarget,MangaTarget},read_scancore_parent::{ScancorePageSession,ScancoreRuntimeAdmission,SessionPageRequest},
        read_source_broker::manifest::scancore_page::tests::{fixture,AUTHORED_PNG}};
    use sha2::{Digest,Sha256};
    use std::{io::Cursor,sync::Arc,time::Duration};
    fn rows()->Vec<Value>{vec![json!({"index":0,"url":"/page/0","imageUrl":"https://fixture.example.com/img/0.png"}),
        json!({"index":1,"url":"/page/1","imageUrl":null,"memo":"immutable"})]}
    fn chapter()->ChapterTarget{ChapterTarget{manga:MangaTarget{handle:11,locator:"/series/1".into()},handle:22,locator:"/chapter/2".into()}}
    fn digest(p:&[Value])->[u8;32]{Sha256::digest(serde_json::to_vec(&json!({"package":"07".repeat(32),"source":"42","manga":"/series/1","chapter":"/chapter/2","pages":p})).unwrap()).into()}
    fn work(op:Op,seq:u64,b:&ActorBinding,body:Value,broker:Option<BrokerPlan>)->Work{Work{op,seq,src:b.source,payload:serde_json::to_vec(&body).unwrap(),
        broker,cancel:Arc::new(AtomicBool::new(false)),deadline:Instant::now()+Duration::from_secs(8)}}
    fn ask(ask:u64,url:&str)->Value{json!({"ask":ask,"method":"tsugi-native-broker-v1","params":{"method":"GET","url":url,"headers":{"accept":"image/png, application/json"}}})}
    fn lines(v:&[Value])->Cursor<Vec<u8>>{Cursor::new(v.iter().map(|x|serde_json::to_string(x).unwrap()+"\n").collect::<String>().into_bytes())}
    fn page(id:u64)->Value{json!({"id":id,"result":{"mime":"image/png","bodyHex":encode(AUTHORED_PNG)}})}
    fn binary(frame:&[u8],mime:&str,body:&[u8])->Vec<u8>{
        let mut f=((36+mime.len()+body.len()) as u32).to_be_bytes().to_vec();f.extend(&frame[..18]);f.extend(&frame[19..29]);
        f.extend(200u16.to_be_bytes());f.extend((mime.len()as u16).to_be_bytes());f.extend((body.len()as u32).to_be_bytes());
        f.extend(mime.as_bytes());f.extend(body);f
    }
    #[test]
    fn scancore_bootstrap_and_typed_metadata_never_reset_sequence(){
        let(p,b)=fixture();let p=Arc::new(p);let mut r=MediaRelay::authored(b.clone());
        let bootstrap=||Work{op:Op::Inventory,seq:2,src:b.source,payload:vec![],broker:None,cancel:Arc::new(AtomicBool::new(false)),deadline:Instant::now()+Duration::from_secs(8)};
        let output=vec![json!({"id":1,"result":{"version":"21"}}),json!({"id":2,"result":[{"id":"42","lang":"en","baseUrl":"https://fixture.example.com"}]})];
        let mut input=vec![];
        let got=r.bootstrap(bootstrap(),&mut input,&mut lines(&output)).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&got).unwrap()["version"],"21");
        let sent:Vec<Value>=std::str::from_utf8(&input).unwrap().lines().map(|l|serde_json::from_str(l).unwrap()).collect();
        assert_eq!((sent[0]["id"].as_u64(),sent[1]["id"].as_u64()),(Some(1),Some(2)));
        let query=|seq,body|work(Op::Catalogue,seq,&b,body,Some(BrokerPlan::Manifest{profile:p.clone(),binding:b.clone(),target:Target::Catalogue{page:1,search:Some("one".into())}}));
        let body=json!({"mode":"search","page":1,"query":"one"});
        let request=r.request(&query(3,body.clone())).unwrap();
        assert_eq!(request["id"],3);assert_eq!(request["method"],"search");assert_eq!(request["params"]["query"],"one");
        assert!(r.request(&query(1,body.clone())).is_err());
        assert!(r.request(&query(3,json!({"mode":"search","page":1,"query":"other"}))).is_err());
        let mut shutdown_input=vec![];
        r.shutdown(&mut shutdown_input,&mut lines(&[json!({"id":3,"result":{"ok":true}})])).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&shutdown_input).unwrap(),json!({"id":3,"method":"shutdown","params":{}}));
        assert!(r.shutdown(&mut vec![],&mut lines(&[])).is_err());
        assert!(r.bootstrap(bootstrap(),&mut vec![],&mut lines(&output)).is_err());
        let mut bad=MediaRelay::authored(b.clone());
        assert!(bad.bootstrap(bootstrap(),&mut vec![],&mut lines(&[ask(1,"https://fixture.example.com")])).is_err());
    }
    #[test]
    fn scancore_relay_exact_parent_media_and_callback_mapping(){
        let(p,b)=fixture();let p=Arc::new(p);let rows=rows();let d=digest(&rows);
        let s=ScancorePageSession::from_native(b.clone(),chapter(),"chapter-1",d,&rows).unwrap();
        let admission=ScancoreRuntimeAdmission{binding:b.clone(),language:"en".into(),runtime_sha:[5;32]};
        let stop=AtomicBool::new(false);let mut r=MediaRelay::authored(b.clone());let mut outer=0u64;
        // Real parent session and mandatory real native scope. Inject authored
        // binary callback bytes in place of transport only, not a Java/app proof.
        for index in [0,1]{
            let req:SessionPageRequest=serde_json::from_value(json!({"chapter":{"engine":"mihon","source":"42","id":"22","language":"en"},"session":"chapter-1","index":index})).unwrap();
            let bytes=s.fetch(&req,&b,&admission,&p,&stop,|_,_,_,_|Ok(()),|binding,op,body,target|{
                outer+=1;let url=if op==Op::ResolveImage{"https://fixture.example.com/page/1"}else if index==0{"https://fixture.example.com/img/0.png"}else{"https://fixture.example.com/img/1.png"};
                let result=if op==Op::ResolveImage{json!({"id":outer,"result":{"imageUrl":"https://fixture.example.com/img/1.png"}})}else{page(outer)};
                let mut out=lines(&[ask(outer,url),result]);let mut input=vec![];
                let w=work(op,outer,binding,body.clone(),Some(BrokerPlan::Manifest{profile:p.clone(),binding:binding.clone(),target}));
                let got=r.exchange_with(w,&mut input,&mut out,|_,f,_|{
                    assert_eq!(&f[..2],&[2,CALLBACK_OP]);assert_eq!(&f[2..10],&outer.to_be_bytes());assert_eq!(&f[10..18],&42i64.to_be_bytes());
                    assert_eq!(&f[18..21],&[4,1,op as u8]);assert_eq!(&f[21..29],&1u64.to_be_bytes());assert_eq!(&f[33..37],&[0;4]);
                    let v:Value=serde_json::from_slice(&f[37..]).unwrap();assert_eq!(v,json!({"version":1,"seq":1,"source":"42","method":"GET","url":url,"headers":[{"name":"accept","value":"image/png, application/json"}],"body_len":0}));
                    if op==Op::ResolveImage{Ok(binary(f,"text/html",b"authored resolver"))}else{Ok(binary(f,"image/png",AUTHORED_PNG))}
                })?;
                let messages:Vec<Value>=std::str::from_utf8(&input).unwrap().lines().map(|l|serde_json::from_str(l).unwrap()).collect();
                let mut expected=body;expected["pkg"]=json!("com.tsugi.fixture.scancore");expected["apk"]=json!(r"C:\owned\exact-held.jar");
                expected["signer"]=json!("03".repeat(32));expected["source"]=json!("42");
                assert_eq!(messages[0],json!({"id":outer,"method":if op==Op::ResolveImage{"resolveImage"}else{"pageBytes"},"params":expected}));
                assert_eq!(messages[1]["params"]["ask"],outer);assert_eq!(messages.len(),2);Ok(got)
            }).unwrap();assert_eq!(bytes,AUTHORED_PNG);
        }
        assert_eq!((r.outer,r.ask),(3,3));assert_eq!(rows[1]["imageUrl"],Value::Null);
    }
    #[test]
    fn scancore_relay_refusals_and_actual_broker_denied_path(){
        let(p,b)=fixture();let p=Arc::new(p);let rows=rows();let d=digest(&rows);let original=json!({"page":rows[1],"slot":1});
        let make=|body:Value|work(Op::ResolveImage,1,&b,body,Some(BrokerPlan::Manifest{profile:p.clone(),binding:b.clone(),
            target:Target::ResolvePage{chapter:chapter(),manifest_digest:d,pages:rows.clone(),slot:1}}));
        for n in 0..10{
            let mut r=MediaRelay::authored(b.clone());let mut w=make(original.clone());
            match n{0=>w.broker=None,1=>w.seq=2,2=>w.src=43,3=>w.cancel.store(true,Ordering::Release),
                4=>w.payload=serde_json::to_vec(&json!({"page":rows[0],"slot":1})).unwrap(),
                5=>w.payload=serde_json::to_vec(&json!({"page":rows[1],"slot":0})).unwrap(),
                6=>w.payload=serde_json::to_vec(&json!({"page":rows[1],"slot":1,"apk":"forged"})).unwrap(),
                7=>w.op=Op::Cover,8=>if let Some(BrokerPlan::Manifest{binding,..})=w.broker.as_mut(){binding.generation+=1},
                9=>{w.payload.pop();w.payload.extend(b",\"slot\":1}")},_=>unreachable!()}
            let mut input=vec![];assert!(r.exchange(w,&mut input,&mut lines(&[])).is_err(),"case {n}");assert!(input.is_empty());assert!(r.closed);
        }
        // Actual native Scope callback rejects unreviewed route pre-network.
        let mut r=MediaRelay::authored(b.clone());let mut input=vec![];
        assert!(r.exchange(make(original.clone()),&mut input,&mut lines(&[ask(1,"https://fixture.example.com/unapproved")])).is_err());
        assert_eq!(std::str::from_utf8(&input).unwrap().lines().count(),1);assert!(r.closed);
        for line in [
            br#"{"ask":2,"method":"tsugi-native-broker-v1","params":{"method":"GET","url":"https://fixture.example.com/page/1","headers":{}}}"#.as_slice(),
            br#"{"ask":1,"method":"tsugi-native-broker-v1","params":{"method":"GET","url":"https://fixture.example.com/page/1","headers":{"accept":"a","accept":"b"}}}"#,
            br#"{"ask":1,"method":"tsugi-native-broker-v1","params":{"method":"GET","url":"https://fixture.example.com/page/1","headers":{},"source":"42"}}"#,
            br#"{"ask":1,"method":"tsugi-native-broker-v1","params":{"method":"GET","url":"https://fixture.example.com/page/1","headers":{"authorization":"secret"}}}"#,
            br#"{"id":2,"result":{"imageUrl":"https://fixture.example.com/img/1.png"}}"#,
            br#"{"id":1,"result":{"imageUrl":"https://fixture.example.com/img/1.png","imageUrl":"https://fixture.example.com/img/2.png"}}"#]{
            let mut r=MediaRelay::authored(b.clone());let mut wire=line.to_vec();wire.push(b'\n');
            assert!(r.exchange_with(make(original.clone()),&mut vec![],&mut Cursor::new(wire),|_,_,_|panic!("invalid callback dispatched")).is_err());
        }
        let mut r=MediaRelay::authored(b.clone());
        assert!(r.exchange(make(original.clone()),&mut vec![],&mut lines(&[json!({"id":1,"result":{"imageUrl":"https://fixture.example.com/img/1.png"}})])).is_err());
        let mut r=MediaRelay::authored(b.clone());let wire=lines(&[ask(1,"https://fixture.example.com/page/1"),ask(1,"https://fixture.example.com/page/1")]);
        let mut n=0;assert!(r.exchange_with(make(original.clone()),&mut vec![],&mut Cursor::new(wire.into_inner()),|_,f,_|{n+=1;Ok(binary(f,"text/html",b"fixture"))}).is_err());assert_eq!(n,1);
        let direct=||work(Op::Page,1,&b,json!({"page":rows[0],"slot":0}),Some(BrokerPlan::Manifest{profile:p.clone(),binding:b.clone(),
            target:Target::Image{chapter:chapter(),manifest_digest:d,pages:rows.clone(),slot:0}}));
        let mut r=MediaRelay::authored(b.clone());assert!(r.exchange(direct(),&mut vec![],&mut lines(&[page(1)])).is_err());
        let mut r=MediaRelay::authored(b.clone());assert!(r.exchange_with(direct(),&mut vec![],&mut lines(&[ask(1,"https://fixture.example.com/img/0.png"),json!({"id":1,"result":{"mime":"image/png","bodyHex":"XX"}})]),|_,f,_|Ok(binary(f,"image/png",AUTHORED_PNG))).is_err());
        let mut r=MediaRelay::authored(b.clone());assert!(r.exchange_with(direct(),&mut vec![],&mut lines(&[ask(1,"https://fixture.example.com/img/0.png"),page(1)]),|_,f,c|{c.store(true,Ordering::Release);Ok(binary(f,"image/png",AUTHORED_PNG))}).is_err());
        let mut r=MediaRelay::authored(b.clone());assert!(r.exchange_with(direct(),&mut vec![],&mut lines(&[ask(1,"https://fixture.example.com/img/0.png"),page(1)]),|_,f,_|{let mut b=binary(f,"image/png",AUTHORED_PNG);b[13]^=1;Ok(b)}).is_err());
        assert!(read_line(&mut Cursor::new(vec![b'x';MAX_LINE+1]),MAX_LINE).is_err());
    }
}

#[cfg(all(test,windows,feature="native-reader",feature="native-reader-contained-fixture"))]
#[path="read_scancore_relay_fixture.rs"]
pub(crate) mod fixture;

#[cfg(all(test,windows,feature="native-reader",feature="native-reader-contained-fixture"))]
#[path="read_scancore_peppercarrot_relay.rs"]
pub(crate) mod peppercarrot_qa;
