//! Research-only stdio transport contract against an authored inert JVM.
//! This is an integration-test adapter, not an installed renderer route and
//! not the existing HTTP Mango actor. Native sandbox adoption is separate.
#![cfg(all(windows, feature = "reader-hybrid-lab"))]
use aiostreams_desktop_core::read_engines::{
    EngineCatalogueMode, EngineReadRequest, EngineRoute, HybridAction, HybridEntry,
    HYBRID_SOURCE, HYBRID_OTHER, HYBRID_MANGA, HYBRID_CHAPTER,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value,json};
use std::io::{Read,Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child,Command,Stdio};
use std::sync::{mpsc,atomic::{AtomicBool,Ordering}};
use std::thread;
use std::time::{Duration,Instant};

const VERSION:u8=1;
const JSON:u8=1;
const IMAGE:u8=2;
const REQUEST_MAX:usize=2048;
const JSON_MAX:usize=2*1024*1024;
const IMAGE_MAX:usize=1024*1024;
const HEADER:usize=19;
const NO_WINDOW:u32=0x08000000;
const FAILURE:&str="Reader fixture pipe failed.";
const CHANGED:&str="Reader fixture chapter session changed.";
const BUSY:&str="Close the other Reader engine first.";
const PNG:&str="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
#[repr(u8)]
enum Op {Inventory=1,Catalogue=2,Manga=3,Chapter=4,Page=5,Close=6,Filters=7,Preferences=8,SetPreference=9}
impl Op {
    fn kind(self)->u8 {if self==Self::Page {IMAGE}else{JSON}}
    fn limit(self)->usize {if self==Self::Page {IMAGE_MAX}else{JSON_MAX}}
}
struct Work {op:Op,seq:u64,src:i64,payload:Vec<u8>}
fn exchange(w:Work,input:&mut impl Write,output:&mut impl Read)->Result<Vec<u8>,&'static str>{
    let length=18usize.checked_add(w.payload.len()).filter(|n|*n<=REQUEST_MAX).ok_or(FAILURE)?;
    input.write_all(&(length as u32).to_be_bytes()).map_err(|_|FAILURE)?;
    input.write_all(&[VERSION,w.op as u8]).map_err(|_|FAILURE)?;
    input.write_all(&w.seq.to_be_bytes()).map_err(|_|FAILURE)?;
    input.write_all(&w.src.to_be_bytes()).map_err(|_|FAILURE)?;
    input.write_all(&w.payload).map_err(|_|FAILURE)?;
    input.flush().map_err(|_|FAILURE)?;
    let mut prefix=[0;4];output.read_exact(&mut prefix).map_err(|_|FAILURE)?;
    let size=u32::from_be_bytes(prefix) as usize;
    if size<HEADER||size>HEADER+w.op.limit(){return Err(FAILURE)}
    // Validate the fixed header before allocating or accepting response data.
    let mut header=[0;HEADER];output.read_exact(&mut header).map_err(|_|FAILURE)?;
    if header[0]!=VERSION||header[1]!=w.op as u8||header[2..10]!=w.seq.to_be_bytes()
        ||header[10..18]!=w.src.to_be_bytes()||header[18]!=w.op.kind(){return Err(FAILURE)}
    let mut bytes=vec![0;size-HEADER];output.read_exact(&mut bytes).map_err(|_|FAILURE)?;
    Ok(bytes)
}
fn fixture_command(fault:&str)->Result<Command,&'static str>{
    // Only the native test harness provides this build-owned JDK/classpath.
    // No path, mode or command originates from renderer requests.
    let java=PathBuf::from(std::env::var_os("TSUGI_PIPE_LAB_JAVA").ok_or(FAILURE)?);
    let fixture=PathBuf::from(std::env::var_os("TSUGI_PIPE_LAB_CLASSES").ok_or(FAILURE)?);
    if !java.is_absolute()||!fixture.is_absolute()||!java.is_file()||!fixture.join("TsugiPipeFixture.class").is_file(){return Err(FAILURE)}
    let mut command=Command::new(java);
    command.env_clear();
    for name in ["SystemRoot","WINDIR","SystemDrive"] {if let Some(value)=std::env::var_os(name){command.env(name,value);}}
    command.args(["-XX:+UseSerialGC","-Xmx64m","-Xss512k","-Djava.awt.headless=true","-cp"])
        .arg(&fixture).arg("TsugiPipeFixture").arg(fault).creation_flags(NO_WINDOW)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    Ok(command)
}
struct PipeHost {
    child:Child,
    tx:Option<mpsc::SyncSender<Work>>,
    rx:mpsc::Receiver<Result<Vec<u8>,&'static str>>,
    worker:Option<thread::JoinHandle<()>>,
    seq:u64,
}
impl PipeHost {
    fn spawn(fault:&str)->Result<Self,&'static str>{
        let mut command=fixture_command(fault)?;
        let mut child=command.spawn().map_err(|_|FAILURE)?;
        let Some(mut input)=child.stdin.take() else {let _=child.kill();let _=child.wait();return Err(FAILURE)};
        let Some(mut output)=child.stdout.take() else {let _=child.kill();let _=child.wait();return Err(FAILURE)};
        // One in-flight request per mutable owner. Bounded queue cannot be
        // populated by unsolicited child output; there is no log accumulation.
        let (tx,jobs)=mpsc::sync_channel::<Work>(1);
        let (results,rx)=mpsc::sync_channel(1);
        let worker=match thread::Builder::new().name("reader-pipe-fixture".into()).spawn(move||{
            while let Ok(job)=jobs.recv(){
                let result=exchange(job,&mut input,&mut output);
                let failed=result.is_err();
                if results.send(result).is_err()||failed{break}
            }
        }) {Ok(worker)=>worker,Err(_)=>{let _=child.kill();let _=child.wait();return Err(FAILURE)}};
        Ok(Self{child,tx:Some(tx),rx,worker:Some(worker),seq:0})
    }
    fn request(&mut self,op:Op,src:i64,payload:Vec<u8>,stop:&AtomicBool,timeout:Duration)->Result<Vec<u8>,&'static str>{
        if self.tx.is_none()||stop.load(Ordering::Acquire)||payload.len()>REQUEST_MAX-18 {
            self.abort();return Err(FAILURE)
        }
        let Some(seq)=self.seq.checked_add(1).filter(|v|*v<=i64::MAX as u64) else{self.abort();return Err(FAILURE)};
        self.seq=seq;
        let deadline=Instant::now()+timeout;
        if self.tx.as_ref().unwrap().try_send(Work{op,seq,src,payload}).is_err(){self.abort();return Err(FAILURE)}
        loop {
            let remaining=deadline.saturating_duration_since(Instant::now());
            if stop.load(Ordering::Acquire)||remaining.is_zero(){self.abort();return Err(FAILURE)}
            match self.rx.recv_timeout(remaining.min(Duration::from_millis(20))){
                Ok(Ok(response))=>{
                    if stop.load(Ordering::Acquire)||Instant::now()>=deadline||!matches!(self.child.try_wait(),Ok(None)){
                        self.abort();return Err(FAILURE)
                    }
                    return Ok(response)
                }
                Ok(Err(_))|Err(mpsc::RecvTimeoutError::Disconnected)=>{self.abort();return Err(FAILURE)}
                Err(mpsc::RecvTimeoutError::Timeout)=>if self.child.try_wait().map_or(true,|v|v.is_some()){self.abort();return Err(FAILURE)},
            }
        }
    }
    fn abort(&mut self){
        drop(self.tx.take());let _=self.child.kill();let _=self.child.wait();
        if let Some(worker)=self.worker.take(){let _=worker.join();}
    }
    fn close(&mut self){
        // No in-flight request when called by the owning actor. Closing the
        // request channel drops stdin; bounded wait, then abort if no EOF exit.
        drop(self.tx.take());
        let deadline=Instant::now()+Duration::from_secs(2);
        while Instant::now()<deadline {
            if !matches!(self.child.try_wait(),Ok(None)){break}
            thread::sleep(Duration::from_millis(20));
        }
        self.abort();
    }
}
impl Drop for PipeHost {fn drop(&mut self){self.abort()}}

fn route(value:Value)->Result<HybridAction,&'static str>{
    let request:EngineReadRequest=serde_json::from_value(value).map_err(|_|FAILURE)?;
    match request.route()? {EngineRoute::HybridLab(a)=>Ok(a),_=>Err(FAILURE)}
}
fn identity(kind:&str,id:&str)->Value{json!({"kind":kind,"engine":"hybrid-lab","id":id})}
fn native_source(source:&str)->Result<i64,&'static str>{
    if !matches!(source,HYBRID_SOURCE|HYBRID_OTHER){return Err(FAILURE)}
    let parsed=source.parse::<i64>().map_err(|_|FAILURE)?;
    if parsed.to_string()!=source{return Err(FAILURE)}Ok(parsed)
}
fn manga(entry:HybridEntry)->Value {
    let title=format!("TSUGI Synthetic {}Title{}",if entry.source==HYBRID_OTHER{"Other "}else{""},if entry.second{" 2"}else{""});
    json!({"identity":identity("manga",&entry.id(false)),"title":title,"authors":[],"contentRating":null})
}
fn chapter(entry:HybridEntry)->Value{
    json!({"identity":identity("chapter",&entry.id(true)),"title":if entry.second{"Chapter 2"}else{"Chapter 1"},"number":if entry.second{2}else{1},"scanlator":"TSUGI Lab","dateUpload":if entry.second{1735776000000_i64}else{1735689600000_i64}})
}
fn inventory()->Value{
    json!({"engine":"hybrid-lab","complete":true,"totalCount":2,"nodes":[
      {"identity":identity("source",HYBRID_SOURCE),"name":"TSUGI Synthetic","lang":"en","supportsLatest":true,"isConfigurable":true,"contentWarning":"SAFE"},
      {"identity":identity("source",HYBRID_OTHER),"name":"TSUGI Synthetic Other","lang":"fr","supportsLatest":true,"isConfigurable":true,"contentWarning":"SAFE"}]})
}
fn preferences(flags:(bool,bool))->Value{
    json!({"preferences":[{"position":0,"key":"fixture_switch","type":"switch","title":"Fixture switch","value":flags.0},
        {"position":1,"key":"fixture_layout","type":"list","title":"Fixture layout","value":if flags.1{"comfortable"}else{"compact"},"entries":["Compact","Comfortable"],"entryValues":["compact","comfortable"]}]})
}
fn nonce()->Result<String,&'static str>{
    let mut bytes=[0u8;16];getrandom::fill(&mut bytes).map_err(|_|FAILURE)?;
    Ok(format!("hybrid-{}",bytes.iter().map(|b|format!("{b:02x}")).collect::<String>()))
}
#[derive(Debug)]
enum Response{Data(Value),Image(Vec<u8>)}
impl Response{fn data(self)->Value{match self{Self::Data(v)=>v,_=>panic!("expected metadata")}}}

#[derive(Default)]
struct ProbeActor {
    host:Option<PipeHost>,
    session:Option<(HybridEntry,String)>,
    prefs:[(bool,bool);2],
}
impl ProbeActor{
    fn shutdown(&mut self){self.session=None;if let Some(mut host)=self.host.take(){host.close()}self.prefs=[(false,false);2];}
    fn execute(&mut self,action:HybridAction,stop:&AtomicBool,legacy_active:bool)->Result<Response,&'static str>{
        if legacy_active{return Err(BUSY)}
        if stop.load(Ordering::Acquire){self.shutdown();return Err(FAILURE)}
        // Stale exact owner cannot wake or change a child after close.
        if let HybridAction::Page{entry,session}|HybridAction::Close{entry,session}=&action{
            if self.session.as_ref()!=Some(&(*entry,session.clone()))||self.host.is_none(){return Err(CHANGED)}
        }
        if self.session.is_some()&&matches!(&action,HybridAction::Chapter(_)|HybridAction::SetPreference{..}){return Err(CHANGED)}
        if self.host.is_none(){self.host=Some(PipeHost::spawn("normal")?);}
        let result=self.execute_live(action,stop);
        if result.is_err(){self.shutdown();}
        result
    }
    fn execute_live(&mut self,action:HybridAction,stop:&AtomicBool)->Result<Response,&'static str>{
        let host=self.host.as_mut().ok_or(FAILURE)?;
        let timeout=Duration::from_secs(5);
        let metadata=|host:&mut PipeHost,op,source,payload,expected:Value|->Result<Value,&'static str>{
            let raw=host.request(op,source,payload,stop,timeout)?;
            let value:Value=serde_json::from_slice(&raw).map_err(|_|FAILURE)?;
            if value!=expected{return Err(FAILURE)}Ok(value)
        };
        let value=match action{
            HybridAction::Inventory=>metadata(host,Op::Inventory,0,vec![],inventory())?,
            HybridAction::Catalogue{source,page,mode,query,selection}=>{
                let mode_byte=match mode{EngineCatalogueMode::Popular=>0,EngineCatalogueMode::Latest=>1,EngineCatalogueMode::Search=>2};
                let query=query.unwrap_or_default();let bytes=query.as_bytes();if bytes.len()>1200{return Err(FAILURE)}
                let mut payload=vec![mode_byte,page as u8,selection.unwrap_or(255)];
                payload.extend((bytes.len() as u16).to_be_bytes());payload.extend(bytes);
                let filtered=selection==Some(1);
                let items=if filtered&&page==2{vec![]}else{vec![manga(HybridEntry{source,second:page==2||filtered})]};
                metadata(host,Op::Catalogue,native_source(source)?,payload,json!({"engine":"hybrid-lab","items":items,"hasNextPage":page==1&&!filtered}))?
            }
            HybridAction::Manga(entry)=>metadata(host,Op::Manga,native_source(entry.source)?,vec![entry.second as u8],json!({"engine":"hybrid-lab","manga":manga(entry),"chapters":[chapter(entry)]}))?,
            HybridAction::Chapter(entry)=>{
                // Re-read and prove the exact returned parent and chapter before opening.
                metadata(host,Op::Manga,native_source(entry.source)?,vec![entry.second as u8],json!({"engine":"hybrid-lab","manga":manga(entry),"chapters":[chapter(entry)]}))?;
                metadata(host,Op::Chapter,native_source(entry.source)?,vec![entry.second as u8],json!({"identity":identity("chapter",&entry.id(true)),"pageCount":1}))?;
                let session=nonce()?;self.session=Some((entry,session.clone()));
                json!({"engine":"hybrid-lab","identity":identity("chapter",&entry.id(true)),"session":session,"pageCount":1})
            }
            HybridAction::Page{entry,..}=>{
                let bytes=host.request(Op::Page,native_source(entry.source)?,vec![entry.second as u8,0],stop,timeout)?;
                if bytes!=STANDARD.decode(PNG).map_err(|_|FAILURE)?{return Err(FAILURE)}
                return Ok(Response::Image(bytes));
            }
            HybridAction::Close{entry,..}=>{
                let value=metadata(host,Op::Close,native_source(entry.source)?,vec![entry.second as u8],json!({"closed":true}))?;
                self.shutdown();value
            }
            HybridAction::Filters(source)=>metadata(host,Op::Filters,native_source(source)?,vec![],json!({"filters":[{"name":"Fixture category","type":"select","state":0,"values":["All","Second"]}]}))?,
            HybridAction::Preferences(source)=>metadata(host,Op::Preferences,native_source(source)?,vec![],preferences(self.prefs[(if source==HYBRID_OTHER{1}else{0})]))?,
            HybridAction::SetPreference{source,position,key:_,value}=>{
                let i=(if source==HYBRID_OTHER{1}else{0});
                metadata(host,Op::Preferences,native_source(source)?,vec![],preferences(self.prefs[i]))?;
                let state=if position==0{value.as_bool().ok_or(FAILURE)?}else{value=="comfortable"};
                if position==0{self.prefs[i].0=state}else{self.prefs[i].1=state}
                metadata(host,Op::SetPreference,native_source(source)?,vec![position,state as u8],preferences(self.prefs[i]))?
            }
        };
        Ok(Response::Data(value))
    }
}
impl Drop for ProbeActor{fn drop(&mut self){self.shutdown()}}

#[test]
fn actual_owned_pipe_preserves_exact_routes_and_session_bounds(){
    let stop=AtomicBool::new(false);let mut actor=ProbeActor::default();
    let src=identity("source",HYBRID_SOURCE);let other=identity("source",HYBRID_OTHER);
    let execute=|actor:&mut ProbeActor,v:Value|actor.execute(route(v).unwrap(),&stop,false).unwrap();
    assert!(actor.execute(route(json!({"kind":"source-inventory","engine":"hybrid-lab"})).unwrap(),&stop,true).is_err());
    assert!(actor.host.is_none());
    for invalid in [json!({"kind":"source-inventory","engine":"suwayomi"}),json!({"kind":"catalogue","source":identity("source","9007199254740993"),"page":1,"mode":"popular"}),
        json!({"kind":"catalogue","source":src,"page":3,"mode":"popular"}),json!({"kind":"add-repository","engine":"hybrid-lab","url":"https://example.invalid"}),
        json!({"kind":"catalogue","source":src,"page":1,"mode":"popular","url":"https://example.invalid"})] {assert!(route(invalid).is_err())}
    let began=Instant::now();
    let inv=execute(&mut actor,json!({"kind":"source-inventory","engine":"hybrid-lab"})).data();
    println!("PIPE_LAB_COLD_READY_MS={}",began.elapsed().as_millis());
    assert_eq!(inv["nodes"][0]["identity"]["id"],HYBRID_SOURCE);assert_eq!(inv["nodes"][1]["identity"]["id"],HYBRID_OTHER);
    let pid=actor.host.as_ref().unwrap().child.id();
    let first=execute(&mut actor,json!({"kind":"catalogue","source":src,"mode":"search","page":1,"query":"synthetic"})).data();
    assert_eq!(first["items"][0]["identity"]["id"],HYBRID_MANGA);assert_eq!(first["hasNextPage"],true);
    let second=execute(&mut actor,json!({"kind":"catalogue","source":src,"mode":"search","page":2,"query":"synthetic"})).data();
    assert_eq!(second["hasNextPage"],false);
    let secondary=execute(&mut actor,json!({"kind":"catalogue","source":other,"mode":"popular","page":1})).data();assert_ne!(secondary["items"],first["items"]);
    let second_detail=execute(&mut actor,json!({"kind":"manga","manga":second["items"][0]["identity"]})).data();
    assert_eq!(second_detail["chapters"][0]["dateUpload"],1735776000000_i64);
    let detail=execute(&mut actor,json!({"kind":"manga","manga":first["items"][0]["identity"]})).data();assert_eq!(detail["chapters"][0]["identity"]["id"],HYBRID_CHAPTER);
    assert_eq!(execute(&mut actor,json!({"kind":"hybrid-filtered-search","source":src,"page":1,"query":"synthetic","selection":1})).data()["items"],second["items"]);
    assert_eq!(execute(&mut actor,json!({"kind":"hybrid-filters","source":src})).data()["filters"][0]["values"],json!(["All","Second"]));
    assert_eq!(execute(&mut actor,json!({"kind":"hybrid-preferences","source":src})).data()["preferences"][0]["value"],false);
    assert_eq!(execute(&mut actor,json!({"kind":"hybrid-set-preference","source":src,"position":0,"key":"fixture_switch","value":true})).data()["preferences"][0]["value"],true);
    assert_eq!(execute(&mut actor,json!({"kind":"hybrid-set-preference","source":src,"position":1,"key":"fixture_layout","value":"comfortable"})).data()["preferences"][1]["value"],"comfortable");
    assert_eq!(execute(&mut actor,json!({"kind":"hybrid-preferences","source":other})).data()["preferences"][0]["value"],false);
    let chapter=detail["chapters"][0]["identity"].clone();
    let opened=execute(&mut actor,json!({"kind":"chapter","chapter":chapter})).data();
    let session=opened["session"].as_str().unwrap();
    let other_chapter=identity("chapter",&format!("{HYBRID_OTHER}:fixture-chapter"));
    for wrong in [json!({"kind":"session-page","chapter":chapter,"index":0,"session":"hybrid-00000000000000000000000000000000"}),
        json!({"kind":"session-page","chapter":other_chapter,"index":0,"session":session}),
        json!({"kind":"close-chapter","chapter":other_chapter,"session":session})]{
        assert!(actor.execute(route(wrong).unwrap(),&stop,false).is_err())
    }
    assert!(route(json!({"kind":"session-page","chapter":chapter,"index":1,"session":session})).is_err());
    match execute(&mut actor,json!({"kind":"session-page","chapter":chapter,"index":0,"session":session})){
        Response::Image(bytes)=>assert_eq!(bytes,STANDARD.decode(PNG).unwrap()),_=>panic!("expected image")
    }
    assert_eq!(actor.host.as_ref().unwrap().child.id(),pid);
    assert_eq!(execute(&mut actor,json!({"kind":"close-chapter","chapter":chapter,"session":session})).data()["closed"],true);
    assert!(actor.host.is_none());
    assert!(actor.execute(route(json!({"kind":"session-page","chapter":chapter,"index":0,"session":session})).unwrap(),&stop,false).is_err());
    assert!(actor.host.is_none(),"stale session never restarts child");
    stop.store(true,Ordering::Release);
    assert!(actor.execute(route(json!({"kind":"source-inventory","engine":"hybrid-lab"})).unwrap(),&stop,false).is_err());
    println!("PIPE_LAB_EXACT_NATIVE_ROUTE_AND_SESSION_OK");
}

#[test]
fn actual_owned_pipe_rejects_bad_frames_and_reaps_child(){
    for fault in ["exit","truncated","oversized","wrong-version","wrong-op","wrong-seq","wrong-source","wrong-kind"]{
        let mut host=PipeHost::spawn(fault).expect("fixture spawn must not skip");
        let stop=AtomicBool::new(false);let started=Instant::now();
        assert_eq!(host.request(Op::Inventory,0,vec![],&stop,Duration::from_secs(3)),Err(FAILURE),"{fault}");
        assert!(host.child.try_wait().unwrap().is_some(),"{fault} child must exit");
        assert!(host.worker.is_none(),"{fault} worker must exit");
        assert!(started.elapsed()<Duration::from_secs(5),"{fault} bounded termination");
        println!("PIPE_LAB_REFUSED_{fault}");
    }
    let mut host=PipeHost::spawn("bad-json").unwrap();
    let bytes=host.request(Op::Inventory,0,vec![],&AtomicBool::new(false),Duration::from_secs(3));
    let bytes=bytes.expect("transport must receive the malformed payload while child remains owned");
    assert!(serde_json::from_slice::<Value>(&bytes).is_err());
    host.abort();
    assert!(host.child.try_wait().unwrap().is_some());
    println!("PIPE_LAB_REFUSED_BAD_JSON");
    let mut host=PipeHost::spawn("normal").unwrap();
    assert_eq!(host.request(Op::Inventory,0,vec![0;REQUEST_MAX],&AtomicBool::new(false),Duration::from_secs(3)),Err(FAILURE));
    assert!(host.child.try_wait().unwrap().is_some());
    println!("PIPE_LAB_REFUSED_OVERSIZED_REQUEST");
}
#[test]
fn actual_owned_pipe_timeout_and_cancellation_backpressure(){
    for fault in ["no-read","stall"]{
        let mut host=PipeHost::spawn(fault).unwrap();let stop=AtomicBool::new(false);let started=Instant::now();
        assert_eq!(host.request(Op::Inventory,0,vec![],&stop,Duration::from_millis(250)),Err(FAILURE));
        assert!(host.child.try_wait().unwrap().is_some());
        assert!(host.worker.is_none());
        assert!(started.elapsed()<Duration::from_secs(2));
        println!("PIPE_LAB_TIMEOUT_{fault}_MS={}",started.elapsed().as_millis());
    }
    let mut host=PipeHost::spawn("stall").unwrap();let stop=AtomicBool::new(false);let start=Instant::now();
    thread::scope(|scope|{
        scope.spawn(||{thread::sleep(Duration::from_millis(80));stop.store(true,Ordering::Release)});
        assert_eq!(host.request(Op::Inventory,0,vec![],&stop,Duration::from_secs(30)),Err(FAILURE));
    });
    assert!(host.child.try_wait().unwrap().is_some());assert!(host.worker.is_none());assert!(start.elapsed()<Duration::from_secs(2));
    println!("PIPE_LAB_CANCELLATION_MS={}",start.elapsed().as_millis());
}

#[test]
fn actual_windows_pipe_blocked_write_is_released_by_termination(){
    // Deliberately test the OS cancellation mechanism separately from the
    // normal protocol, which never writes a frame greater than 2048 bytes.
    // The authored child does not read. A bounded 1MiB write must backpressure.
    let mut child=fixture_command("no-read").unwrap().spawn().unwrap();
    let mut stdin=child.stdin.take().unwrap();
    let (begin_tx,begin_rx)=mpsc::sync_channel(1);
    let (end_tx,end_rx)=mpsc::sync_channel(1);
    let worker=thread::spawn(move||{
        begin_tx.send(()).unwrap();
        let result=stdin.write_all(&vec![0u8;1024*1024]);
        let _=end_tx.send(result);
    });
    let started=begin_rx.recv_timeout(Duration::from_secs(2)).is_ok();
    let blocked=matches!(end_rx.recv_timeout(Duration::from_millis(200)),Err(mpsc::RecvTimeoutError::Timeout));
    let owned=matches!(child.try_wait(),Ok(None));
    let start=Instant::now();
    child.kill().unwrap();
    assert!(child.wait().is_ok());
    let result=end_rx.recv_timeout(Duration::from_secs(2));
    worker.join().unwrap();
    assert!(started&&blocked&&owned,"actual parent write was blocked on an owned live child");
    assert!(matches!(result,Ok(Err(_))),"termination breaks the blocked pipe write");
    assert!(start.elapsed()<Duration::from_secs(2));
    println!("PIPE_LAB_BLOCKED_WRITE_REAP_MS={}",start.elapsed().as_millis());
}
