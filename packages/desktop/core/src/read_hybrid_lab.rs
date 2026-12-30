//! Experimental synthetic-only Mango compatibility adapter. Never built into
//! consumer packages. The native actor is its only caller; renderer identities
//! cannot supply a path, URL, command, credential, artifact, or real source.
use super::{image_mime, private_storage::CurrentUser, verify_listener, PageImage, ReadJob, NO_WINDOW};
use crate::read_engines::{EngineCatalogueMode, HybridAction, HybridEntry, HYBRID_SOURCE, HYBRID_OTHER, HYBRID_MANGA, HYBRID_CHAPTER};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value,json};
use sha2::{Digest,Sha256};
use std::collections::BTreeSet;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead,BufReader,Read,Write};
use std::net::{Ipv4Addr,TcpListener};
use std::os::windows::{fs::{MetadataExt,OpenOptionsExt},process::CommandExt};
use std::path::{Path,PathBuf};
use std::process::{Child,Command,Stdio};
use std::sync::{Arc,atomic::{AtomicBool,Ordering},mpsc};
use std::thread;
use std::time::{Duration,Instant};

const PIN: Option<&str> = option_env!("TSUGI_HYBRID_LAB_MANIFEST_SHA256");
const REVISION: &str = "bf76f3514c1385195b56f04f364afd60b74418f1";
const INVALID: &str = "Experimental Reader fixture failed integrity validation.";
const UNAVAILABLE: &str = "Experimental Reader fixture is not configured in this build.";
const BUSY: &str = "Close the other Reader engine before opening the experimental fixture.";
const FAILED: &str = "Experimental Reader host request failed.";
const CHANGED: &str = "Experimental Reader chapter session changed.";
const IDLE: Duration = Duration::from_secs(30);
const MAX_FILE: u64 = 256 * 1024 * 1024;
const MAX_TOTAL: u64 = 512 * 1024 * 1024;
const MAX_FILES: usize = 1024;
const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest { revision: String, files: Vec<Asset> }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Asset { path: String, bytes: u64, sha256: String }
struct Package {
    root:PathBuf,fixture:Vec<u8>,fixture_hash:String,
    files:BTreeSet<String>,dirs:BTreeSet<String>,
    _file_pins:Vec<File>,_dir_pins:Vec<File>,
}

fn digest(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }
fn nonce() -> Result<String, &'static str> {
    let mut bytes=[0u8;16];getrandom::fill(&mut bytes).map_err(|_| FAILED)?;
    Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}
fn ordinary(path: &Path, dir: bool) -> Result<(), &'static str> {
    let m=fs::symlink_metadata(path).map_err(|_|INVALID)?;
    if m.file_attributes() & 0x400 != 0 || (if dir {!m.is_dir()} else {!m.is_file()}) { return Err(INVALID); }
    Ok(())
}
fn relative(s: &str) -> bool {
    !s.is_empty() && s.len()<=240 && s.split('/').all(|c| !c.is_empty() && c!="." && c!=".."
        && !c.ends_with('.') && c.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.'|b'+')))
}
fn scan(root:&Path)->Result<(BTreeSet<String>,BTreeSet<String>),&'static str>{
    fn walk(root:&Path,current:&Path,files:&mut BTreeSet<String>,dirs:&mut BTreeSet<String>)->Result<(),&'static str>{
        ordinary(current,true)?;
        for item in fs::read_dir(current).map_err(|_|INVALID)?{
            let path=item.map_err(|_|INVALID)?.path();
            let m=fs::symlink_metadata(&path).map_err(|_|INVALID)?;
            if m.file_attributes()&0x400!=0{return Err(INVALID)}
            let name=path.strip_prefix(root).map_err(|_|INVALID)?.to_str().ok_or(INVALID)?.replace('\\',"/");
            if !relative(&name)||files.len()+dirs.len()>=MAX_FILES+512{return Err(INVALID)}
            if m.is_dir(){
                if !dirs.insert(name){return Err(INVALID)}
                walk(root,&path,files,dirs)?;
            }else if m.is_file(){
                if !files.insert(name)||files.len()>MAX_FILES+1{return Err(INVALID)}
            }else{return Err(INVALID)}
        }Ok(())
    }
    let mut files=BTreeSet::new();let mut dirs=BTreeSet::new();walk(root,root,&mut files,&mut dirs)?;
    Ok((files,dirs))
}
fn pin_dir(path:&Path)->Result<File,&'static str>{
    // FILE_LIST_DIRECTORY|READ_ATTRIBUTES participates in Win32 share-mode
    // arbitration. READ_ATTRIBUTES alone does not (witness 52695071072).
    // Bind the actual directory object, deny rename/delete for the entire verified
    // bundle lifetime. Directory handles are not a guarantee against insertion
    // of arbitrary new children by another same-user process; the lab checks
    // exact inventory again before each wake and requires stronger production ACLs.
    let f=OpenOptions::new().access_mode(0x81).share_mode(3).custom_flags(0x02200000)
        .open(path).map_err(|_|INVALID)?;
    let m=f.metadata().map_err(|_|INVALID)?;
    if !m.is_dir()||m.file_attributes()&0x400!=0{return Err(INVALID)}
    Ok(f)
}
fn pin_file(path:&Path)->Result<File,&'static str>{
    let f=OpenOptions::new().read(true).share_mode(1).custom_flags(0x00200000)
        .open(path).map_err(|_|INVALID)?;
    let m=f.metadata().map_err(|_|INVALID)?;
    if !m.is_file()||m.file_attributes()&0x400!=0{return Err(INVALID)}
    Ok(f)
}
impl Package {
    fn open(root:&Path, stopped:&AtomicBool)->Result<Self,&'static str>{
        #[cfg(test)]
        let start=Instant::now();
        let pin=PIN.ok_or(UNAVAILABLE)?;
        let root=std::path::absolute(root).map_err(|_|INVALID)?;
        let chain=root.ancestors().collect::<Vec<_>>();
        let mut dir_pins=Vec::new();
        // Pin ancestry top-down. A volume root cannot be renamed as an ordinary
        // directory; still verify that it is not a reparse point.
        for path in chain.iter().rev(){
            if path.parent().is_none(){ordinary(path,true)?;}
            else{dir_pins.push(pin_dir(path)?);}
        }
        let (listed,dirs)=scan(&root)?;
        for dir in &dirs {dir_pins.push(pin_dir(&root.join(dir))?);}
        if scan(&root)?!=(listed.clone(),dirs.clone()){return Err(INVALID)}
        let mut manifest_file=pin_file(&root.join("manifest.json"))?;
        let mut bytes=Vec::new();(&mut manifest_file).take(1024*1024+1).read_to_end(&mut bytes).map_err(|_|INVALID)?;
        if bytes.len()>1024*1024||digest(&bytes)!=pin{return Err(INVALID)}
        let manifest:Manifest=serde_json::from_slice(&bytes).map_err(|_|INVALID)?;
        if manifest.revision!=REVISION||manifest.files.is_empty()||manifest.files.len()>MAX_FILES{return Err(INVALID)}
        let mut expected=BTreeSet::from(["manifest.json".to_owned()]);
        let mut folded=BTreeSet::from(["manifest.json".to_owned()]);
        let mut pins=vec![manifest_file];let mut total=0;let mut fixture=None;
        for asset in manifest.files {
            if stopped.load(Ordering::Acquire){return Err(FAILED)}
            if !relative(&asset.path)||!folded.insert(asset.path.to_ascii_lowercase())||!expected.insert(asset.path.clone())||asset.bytes>MAX_FILE{return Err(INVALID)}
            total+=asset.bytes;if total>MAX_TOTAL{return Err(INVALID)}
            let path=root.join(&asset.path);
            for parent in path.ancestors().skip(1).take_while(|p| *p!=root){ordinary(parent,true)?;}
            let mut handle=pin_file(&path)?;
            if handle.metadata().map_err(|_|INVALID)?.len()!=asset.bytes{return Err(INVALID)}
            let mut hash=Sha256::new();let mut buffer=[0;65536];let mut left=asset.bytes;let mut saved=Vec::new();
            while left!=0{
                if stopped.load(Ordering::Acquire){return Err(FAILED)}
                let n=left.min(buffer.len() as u64) as usize;
                handle.read_exact(&mut buffer[..n]).map_err(|_|INVALID)?;hash.update(&buffer[..n]);left-=n as u64;
                if asset.path=="fixture.jar"{if asset.bytes>1024*1024{return Err(INVALID)}saved.extend_from_slice(&buffer[..n]);}
            }
            if format!("{:x}",hash.finalize())!=asset.sha256{return Err(INVALID)}
            if asset.path=="fixture.jar"{fixture=Some((saved,asset.sha256));}
            pins.push(handle);
        }
        if expected!=listed||scan(&root)?!=(expected.clone(),dirs.clone())||!["jre/bin/java.exe","jre/lib/modules","host/mango-host.jar","host/runtime.jar","host/bcprov.jar","gate/TsugiHybridLabLauncher.class","fixture.jar"].iter().all(|x|expected.contains(*x)){return Err(INVALID)}
        let (fixture,fixture_hash)=fixture.ok_or(INVALID)?;
        #[cfg(test)]
        println!("HYBRID_PACKAGE_VERIFY_MS={} FILE_PINS={} DIR_PINS={}",start.elapsed().as_millis(),pins.len(),dir_pins.len());
        Ok(Self{root,fixture,fixture_hash,files:expected,dirs,_file_pins:pins,_dir_pins:dir_pins})
    }
    fn verify_layout(&self, root:&Path)->Result<(),&'static str>{
        // Every original byte remains protected by the same live read-only
        // handles. No mtime cache. Re-enumeration also rejects extra/missing
        // files/directories and reparse points before any new JVM is spawned.
        if std::path::absolute(root).map_err(|_|INVALID)?!=self.root||scan(&self.root)?!=(self.files.clone(),self.dirs.clone()){return Err(INVALID)}
        Ok(())
    }
}

// One authored pixel. Loopback only; no forwarding and no public-site request.
struct FixtureServer { url:String, stop:Arc<AtomicBool>, worker:Option<thread::JoinHandle<()>> }
impl FixtureServer {
    fn start()->Result<Self,&'static str>{
        let listener=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).map_err(|_|FAILED)?;
        let port=listener.local_addr().map_err(|_|FAILED)?.port();listener.set_nonblocking(true).map_err(|_|FAILED)?;
        let stop=Arc::new(AtomicBool::new(false));let cancelled=stop.clone();
        let pixel=STANDARD.decode(PNG).map_err(|_|INVALID)?;
        let worker=thread::Builder::new().name("hybrid-fixture-image".into()).spawn(move||{
            while !cancelled.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream,peer)) if peer.ip().is_loopback()=>{
                        let _=stream.set_nonblocking(true);
                        let deadline=Instant::now()+Duration::from_secs(1);
                        let mut first=Vec::new();let mut buf=[0u8;256];
                        while first.len()<2048 && !first.contains(&b'\n') && Instant::now()<deadline && !cancelled.load(Ordering::Acquire){
                            match stream.read(&mut buf){
                                Ok(0)=>break,
                                Ok(n)=>first.extend_from_slice(&buf[..n]),
                                Err(e) if e.kind()==std::io::ErrorKind::WouldBlock=>thread::sleep(Duration::from_millis(5)),
                                Err(_)=>break,
                            }
                        }
                        let accepted=first.split(|b|*b==b'\n').next()==Some(&b"GET /synthetic.png HTTP/1.1\r"[..]);
                        let _=stream.set_nonblocking(false);
                        let _=stream.set_write_timeout(Some(Duration::from_secs(1)));
                        if accepted{
                            let header=format!("HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",pixel.len());
                            let _=stream.write_all(header.as_bytes());let _=stream.write_all(&pixel);
                        }else{let _=stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");}
                    }
                    Ok(_)=>(),
                    Err(e) if e.kind()==std::io::ErrorKind::WouldBlock=>thread::sleep(Duration::from_millis(10)),
                    Err(_)=>break,
                }
            }
        }).map_err(|_|FAILED)?;
        Ok(Self{url:format!("http://127.0.0.1:{port}"),stop,worker:Some(worker)})
    }
}
impl Drop for FixtureServer{
    fn drop(&mut self){self.stop.store(true,Ordering::Release);if let Some(w)=self.worker.take(){let _=w.join();}}
}
struct Host {
    child:Child,job:Option<ReadJob>,stdout:Option<thread::JoinHandle<()>>,
    port:u16,token:String,agent:ureq::Agent,fixture_server:FixtureServer,_package:Arc<Package>,
    _data:PathBuf,last_used:Instant,
}
impl Host {
    fn spawn(package:Arc<Package>, stopped:&AtomicBool)->Result<Self,&'static str>{
        let data=std::env::temp_dir().join(format!("tsugi-hybrid-fixture-{}",nonce()?));
        let user=CurrentUser::get()?;if !user.create_root(&data)?{return Err(INVALID)}user.verify(&data,true)?;
        let fixture_server=FixtureServer::start()?;
        let token=nonce()?;let job=ReadJob::new()?;
        let cp=std::env::join_paths([package.root.join("gate"),package.root.join("host/mango-host.jar"),package.root.join("host/runtime.jar"),package.root.join("host/bcprov.jar")]).map_err(|_|INVALID)?;
        let mut command=Command::new(package.root.join("jre/bin/java.exe"));
        command.env_clear();
        for name in ["SystemRoot","WINDIR","SystemDrive"] { if let Some(value)=std::env::var_os(name){command.env(name,value);} }
        command.env("TEMP",&data).env("TMP",&data).env("PATH",package.root.join("jre/bin"))
            .env("MANGO_HOST_TOKEN",&token).env("MANGO_HOST_PORT","0")
            .env("MANGO_HOST_DATA",&data).env("MANGO_HOST_WATCH_STDIN","1")
            .env("MANGO_HOST_WEBVIEW","0").env("MANGO_HOST_IDLE_SECONDS","0")
            .env("MANGO_HOST_CALL_TIMEOUT_SECONDS","5")
            .env("MANGO_RUNTIME_VERSION","2.4.2373")
            .env("TSUGI_BENCH_IMAGE_URL",&fixture_server.url)
            .args(["-XX:+UseSerialGC","-Xmx256m","-Xss512k","-XX:TieredStopAtLevel=1","-Djava.awt.headless=true"])
            .arg(format!("-Duser.home={}",data.display())).arg(format!("-Djava.io.tmpdir={}",data.display()))
            .arg("-cp").arg(cp).arg("TsugiHybridLabLauncher").current_dir(&data).creation_flags(NO_WINDOW)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let child=command.spawn().map_err(|_|FAILED)?;
        let mut host=Self {child,job:Some(job),stdout:None,port:0,token,
            agent:ureq::Agent::config_builder().proxy(None).max_redirects(0).http_status_as_error(false)
                .timeout_global(Some(Duration::from_secs(5))).build().into(),
            fixture_server,_package:package,_data:data,last_used:Instant::now()};
        // The verified Java bootstrap alone runs before this Job gate.
        host.job.as_ref().ok_or(FAILED)?.attach(&host.child)?;
        let pipe=host.child.stdout.take().ok_or(FAILED)?;
        let (tx,rx)=mpsc::sync_channel(1);
        host.stdout=Some(thread::Builder::new().name("hybrid-host-stdout".into()).spawn(move||{
            let mut reader=BufReader::new(pipe);
            let result=(||{
                let mut consumed=0;
                loop {
                    let mut line=String::new();
                    let n=(&mut reader).take(4097).read_line(&mut line).map_err(|_|FAILED)?;
                    if n==0||n>4096 {return Err(FAILED)} consumed+=n;if consumed>65536{return Err(FAILED)}
                    if let Some(rest)=line.trim_end().strip_prefix("MANGO_HOST_READY port="){
                        let Some((port,"7"))=rest.split_once(" protocol=") else{return Err(FAILED)};
                        let port=port.parse::<u16>().map_err(|_|FAILED)?;
                        if port==0{return Err(FAILED)} return Ok(port)
                    }
                }
            })();
            let _=tx.send(result);
            // Do not retain logs or block JVM output once readiness is received.
            let _=std::io::copy(&mut reader,&mut std::io::sink());
        }).map_err(|_|FAILED)?);
        if stopped.load(Ordering::Acquire){return Err(FAILED)}
        host.child.stdin.as_mut().ok_or(FAILED)?.write_all(&[1]).map_err(|_|FAILED)?;
        let deadline=Instant::now()+Duration::from_secs(15);
        loop {
            if stopped.load(Ordering::Acquire)||Instant::now()>=deadline||host.child.try_wait().map_err(|_|FAILED)?.is_some(){return Err(FAILED)}
            match rx.recv_timeout(Duration::from_millis(30)){
                Ok(port)=>{host.port=port?;break},
                Err(mpsc::RecvTimeoutError::Timeout)=>(),
                Err(_)=>return Err(FAILED)
            }
        }
        verify_listener(host.port,host.child.id())?;
        // Negative checks: no credentials or a wrong token cannot obtain data.
        for auth in [None,Some("Bearer invalid")]{
            let (status,_)=host.request("GET","/health",None,auth,65536)?;
            if status!=401{return Err(INVALID)}
        }
        let health=host.json("GET","/health",None)?;
        if health["protocol"]!=7 || health["host"]!="0.9.0"||health["installedExtensions"]!=0{return Err(INVALID)}
        // Only the compiled-in, byte-pinned, signed inert fixture. Never a URL.
        let installed=host.json("POST","/extensions/install",Some(json!({"jar":STANDARD.encode(&host._package.fixture),
            "sha256":host._package.fixture_hash,"pkg":"tsugi.bench","versionCode":16001})))?;
        host.source(&installed)?;
        host.last_used=Instant::now();Ok(host)
    }
    fn request(&self,method:&str,path:&str,body:Option<Value>,auth:Option<&str>,limit:u64)->Result<(u16,Vec<u8>),&'static str>{
        // Only fixed routes below, and the proved current listener. No redirect, proxy or credentials in relayed output.
        verify_listener(self.port,self.child.id())?;
        let endpoint=format!("http://127.0.0.1:{}{path}",self.port);
        let mut response=if method=="GET" {
            let mut req=self.agent.get(&endpoint).header("Connection","close");
            if let Some(token)=auth{req=req.header("Authorization",token)}
            req.call()
        }else if method=="POST"||method=="PUT"&&matches!(path,"/sources/922337203685477000/preferences"|"/sources/-922337203685477000/preferences"){
            let mut req=(if method=="PUT"{self.agent.put(&endpoint)}else{self.agent.post(&endpoint)}).header("Connection","close").header("Content-Type","application/json");
            if let Some(token)=auth{req=req.header("Authorization",token)}
            req.send(body.ok_or(INVALID)?.to_string())
        }else{return Err(INVALID)}.map_err(|_|FAILED)?;
        if response.headers().get("X-Mango-Protocol").and_then(|v|v.to_str().ok())!=Some("7"){return Err(INVALID)}
        let status=response.status().as_u16(); let mut bytes=Vec::new();
        response.body_mut().as_reader().take(limit+1).read_to_end(&mut bytes).map_err(|_|FAILED)?;
        if bytes.len() as u64>limit{return Err(INVALID)}
        Ok((status,bytes))
    }
    fn json(&self,method:&str,path:&str,body:Option<Value>)->Result<Value,&'static str>{
        let auth=format!("Bearer {}",self.token);let (status,bytes)=self.request(method,path,body,Some(&auth),2*1024*1024)?;
        if status!=200{return Err(FAILED)} serde_json::from_slice(&bytes).map_err(|_|INVALID)
    }
    fn source(&self,extension:&Value)->Result<(),&'static str>{
        let sources=extension["sources"].as_array().filter(|x|x.len()==2).ok_or(INVALID)?;
        for (id,name,lang) in [(HYBRID_SOURCE,"TSUGI Synthetic","en"),(HYBRID_OTHER,"TSUGI Synthetic Other","fr")]{
            let matches=sources.iter().filter(|row|row["id"]==id&&row["name"]==name&&row["lang"]==lang&&row["supportsLatest"]==true&&row["baseUrl"]==self.fixture_server.url).count();
            if matches!=1{return Err(INVALID)}
        }
        Ok(())
    }
    fn call(&self,source:&str,method:&str,op:&str,body:Option<Value>)->Result<Value,&'static str>{
        if !matches!(source,HYBRID_SOURCE|HYBRID_OTHER){return Err(INVALID)}
        self.json(method,&format!("/sources/{source}/{op}"),body)
    }
    fn stop(&mut self){
        drop(self.child.stdin.take());let deadline=Instant::now()+Duration::from_secs(2);
        while Instant::now()<deadline {
            if self.child.try_wait().ok().flatten().is_some(){break}
            thread::sleep(Duration::from_millis(20));
        }
        drop(self.job.take());let _=self.child.kill();let _=self.child.wait();
        if let Some(thread)=self.stdout.take(){let _=thread.join();}
        // Retain the private, uniquely named lab data for disposable-runner evidence.
        // Never recursive-delete a user-provided location.
    }
}
impl Drop for Host {fn drop(&mut self){self.stop();}}
fn identity(kind:&str,id:&str)->Value{json!({"kind":kind,"engine":"hybrid-lab","id":id})}
fn title_url(entry:HybridEntry)->&'static str{if entry.second{"/fixture/title2"}else{"/fixture/title"}}
fn title_name(entry:HybridEntry)->&'static str{
    match (entry.source==HYBRID_SOURCE,entry.second){
        (true,false)=>"TSUGI Synthetic Title",(true,true)=>"TSUGI Synthetic Title 2",
        (false,false)=>"TSUGI Synthetic Other Title",(false,true)=>"TSUGI Synthetic Other Title 2"
    }
}
fn title_from(v:&Value,entry:HybridEntry)->Result<Value,&'static str>{
    if v["url"]!=title_url(entry)||v["title"]!=title_name(entry){return Err(INVALID)}
    Ok(json!({"identity":identity("manga",&entry.id(false)),"title":title_name(entry),"authors":[],"contentRating":null}))
}
fn chapter_from(v:&Value,entry:HybridEntry)->Result<Value,&'static str>{
    let (url,name,num,date)=if entry.second{("/fixture/chapter2","Chapter 2",2,1735776000000_i64)}else{("/fixture/chapter","Chapter 1",1,1735689600000_i64)};
    if v["url"]!=url||v["name"]!=name||v["chapterNumber"].as_f64()!=Some(num as f64)||v["dateUpload"]!=date||v["scanlator"]!="TSUGI Lab"{return Err(INVALID)}
    Ok(json!({"identity":identity("chapter",&entry.id(true)),"title":name,"number":num,"scanlator":"TSUGI Lab","dateUpload":date}))
}
fn updates(host:&Host,entry:HybridEntry)->Result<Value,&'static str>{
    host.call(entry.source,"POST","manga",Some(json!({"manga":{"url":title_url(entry),"title":title_name(entry)},"fetchDetails":true,"fetchChapters":true})))
}
fn filters(host:&Host,source:&str)->Result<Value,&'static str>{
    let v=host.call(source,"GET","filters",None)?;
    if v["filters"]!=json!([{"name":"Fixture category","type":"select","state":0,"values":["All","Second"]}]){return Err(INVALID)}
    Ok(v)
}
fn preferences(v:Value)->Result<Value,&'static str>{
    let rows=v["preferences"].as_array().filter(|a|a.len()==2).ok_or(INVALID)?;
    let (a,b)=(&rows[0],&rows[1]);
    if a["position"]!=0||a["key"]!="fixture_switch"||a["type"]!="switch"||a["title"]!="Fixture switch"||!a["value"].is_boolean()||a["enabled"]!=true||a["visible"]!=true
        ||b["position"]!=1||b["key"]!="fixture_layout"||b["type"]!="list"||b["title"]!="Fixture layout"||!matches!(b["value"].as_str(),Some("compact"|"comfortable"))
        ||b["entries"]!=json!(["Compact","Comfortable"])||b["entryValues"]!=json!(["compact","comfortable"])||b["enabled"]!=true||b["visible"]!=true{return Err(INVALID)}
    Ok(json!({"preferences":[{"position":0,"key":"fixture_switch","type":"switch","title":"Fixture switch","value":a["value"]},{"position":1,"key":"fixture_layout","type":"list","title":"Fixture layout","value":b["value"],"entries":["Compact","Comfortable"],"entryValues":["compact","comfortable"]}]}))
}
pub enum HybridResponse { Data(Value), Image{image:PageImage,session:String,index:usize} }

#[derive(Default)]
pub struct HybridController { package:Option<Arc<Package>>, host:Option<Host>, session:Option<String>, entry:Option<HybridEntry>, page:Option<Value> }
impl HybridController {
    pub fn tick(&mut self){
        if self.session.is_none()&&self.host.as_ref().is_some_and(|h|h.last_used.elapsed()>=IDLE) {self.host=None;}
    }
    pub fn has_open_chapter(&self)->bool{self.session.is_some()}
    pub fn has_host(&self)->bool{self.host.is_some()}
    pub fn shutdown(&mut self){self.page=None;self.session=None;self.entry=None;self.host=None;}
    pub fn release_package(&mut self){self.shutdown();self.package=None;}
    pub fn execute(&mut self,action:HybridAction,root:&Path,stopped:&AtomicBool,legacy_active:bool)->Result<HybridResponse,&'static str>{
        if legacy_active{return Err(BUSY)}
        if self.package.as_ref().is_some_and(|p|std::path::absolute(root).ok().as_ref()!=Some(&p.root)){return Err(INVALID)}
        if stopped.load(Ordering::Acquire){self.release_package();return Err(FAILED)}
        self.tick();
        if let HybridAction::Close{entry,session}=&action{
            if self.session.as_ref()!=Some(session)||self.entry.as_ref()!=Some(entry){return Err(CHANGED)}
            self.shutdown();return Ok(HybridResponse::Data(json!({"closed":true})))
        }
        // A stale page token cannot start/reopen a host.
        if let HybridAction::Page{entry,session}=&action{
            if self.session.as_ref()!=Some(session)||self.entry.as_ref()!=Some(entry)||self.page.is_none()||self.host.is_none(){return Err(CHANGED)}
        }
        if self.session.is_some() && matches!(&action,HybridAction::Chapter(_)|HybridAction::SetPreference{..}){return Err(CHANGED)}
        if self.host.is_none(){
            if self.package.is_none(){ self.package=Some(Arc::new(Package::open(root,stopped)?)); }
            let package=self.package.as_ref().ok_or(INVALID)?.clone();
            if let Err(error)=package.verify_layout(root){ self.release_package(); return Err(error); }
            self.host=Some(Host::spawn(package,stopped)?);
        }
        let result=self.execute_live(action);
        if stopped.load(Ordering::Acquire){self.shutdown();return Err(FAILED)}
        if result.is_err(){self.shutdown();}
        result
    }
    fn execute_live(&mut self,action:HybridAction)->Result<HybridResponse,&'static str>{
        let host=self.host.as_mut().ok_or(FAILED)?;host.last_used=Instant::now();
        let data=match action{
            HybridAction::Inventory=>{
                let v=host.json("GET","/extensions",None)?;
                let installed=v["extensions"].as_array().filter(|x|x.len()==1).ok_or(INVALID)?;
                host.source(&installed[0])?;
                json!({"engine":"hybrid-lab","complete":true,"totalCount":2,"nodes":[
                    {"identity":identity("source",HYBRID_SOURCE),"name":"TSUGI Synthetic","lang":"en","supportsLatest":true,"isConfigurable":true,"contentWarning":"SAFE"},
                    {"identity":identity("source",HYBRID_OTHER),"name":"TSUGI Synthetic Other","lang":"fr","supportsLatest":true,"isConfigurable":true,"contentWarning":"SAFE"}]})
            }
            HybridAction::Catalogue{source,page,mode,query,selection}=>{
                let op=match mode{EngineCatalogueMode::Popular=>"popular",EngineCatalogueMode::Latest=>"latest",EngineCatalogueMode::Search=>"search"};
                let mut body=json!({"page":page,"query":query.unwrap_or_default()});
                if let Some(selected)=selection {
                    filters(host,source)?;
                    body["filters"]=json!([{"position":0,"state":selected}]);
                }
                let value=host.call(source,"POST",op,Some(body))?;
                let rows=value["mangas"].as_array().ok_or(INVALID)?;
                let filtered=selection==Some(1);
                let next=page==1&&!filtered;
                if value["hasNextPage"]!=next{return Err(INVALID)}
                let items=if filtered&&page==2 {
                    if !rows.is_empty(){return Err(INVALID)}vec![]
                }else{
                    if rows.len()!=1{return Err(INVALID)}
                    vec![title_from(&rows[0],HybridEntry{source,second:page==2||filtered})?]
                };
                json!({"engine":"hybrid-lab","items":items,"hasNextPage":next})
            }
            HybridAction::Manga(entry)=>{
                let v=updates(host,entry)?;
                let chapters=v["chapters"].as_array().filter(|x|x.len()==1).ok_or(INVALID)?;
                json!({"engine":"hybrid-lab","manga":title_from(&v["manga"],entry)?,"chapters":[chapter_from(&chapters[0],entry)?]})
            }
            HybridAction::Chapter(entry)=>{
                if self.session.is_some(){return Err(CHANGED)}
                let v=updates(host,entry)?;title_from(&v["manga"],entry)?;let chapters=v["chapters"].as_array().filter(|x|x.len()==1).ok_or(INVALID)?;
                chapter_from(&chapters[0],entry)?;
                let pages=host.call(entry.source,"POST","pages",Some(json!({"chapter":chapters[0]})))?;
                let page=pages["pages"].as_array().filter(|x|x.len()==1).ok_or(INVALID)?[0].clone();
                if page["index"]!=0||page["url"]!="/fixture/page"||page["imageUrl"]!=format!("{}/synthetic.png",host.fixture_server.url){return Err(INVALID)}
                let session=format!("hybrid-{}",nonce()?);self.session=Some(session.clone());self.entry=Some(entry);self.page=Some(page);
                json!({"engine":"hybrid-lab","identity":identity("chapter",&entry.id(true)),"session":session,"pageCount":1})
            }
            HybridAction::Page{entry,session}=>{
                if self.session.as_ref()!=Some(&session)||self.entry!=Some(entry){return Err(CHANGED)}
                let auth=format!("Bearer {}",host.token);
                let path=format!("/sources/{}/image",entry.source);
                let (status,bytes)=host.request("POST",&path,Some(json!({"page":self.page.as_ref().ok_or(CHANGED)?})),Some(&auth),1024*1024)?;
                if status!=200||digest(&bytes)!=digest(&STANDARD.decode(PNG).map_err(|_|INVALID)?)||image_mime(&bytes)!=Some("image/png"){return Err(INVALID)}
                return Ok(HybridResponse::Image{image:PageImage{mime:"image/png",bytes},session,index:0})
            }
            HybridAction::Filters(source)=>filters(host,source)?,
            HybridAction::Preferences(source)=>preferences(host.call(source,"GET","preferences",None)?)?,
            HybridAction::SetPreference{source,position,key,value}=>{
                if self.session.is_some(){return Err(CHANGED)}
                // Re-read the exact authored schema; no arbitrary typed text/settings.
                preferences(host.call(source,"GET","preferences",None)?)?;
                let after=preferences(host.call(source,"PUT","preferences",Some(json!({"position":position,"key":key,"value":value})))?)?;
                if after["preferences"][position as usize]["value"]!=value{return Err(INVALID)}
                after
            }
            HybridAction::Close{..}=>return Err(CHANGED),
        };
        Ok(HybridResponse::Data(data))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_engines::{EngineReadRequest,EngineRoute};
    fn route(value:Value)->Result<HybridAction,&'static str>{
        let request:EngineReadRequest=serde_json::from_value(value).map_err(|_|INVALID)?;
        match request.route()?{EngineRoute::HybridLab(a)=>Ok(a),_=>Err(INVALID)}
    }
    fn process_witness(pid:u32)->std::os::windows::io::OwnedHandle{
        use std::os::windows::io::FromRawHandle;
        use windows_sys::Win32::System::Threading::OpenProcess;
        // PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, exact child only.
        let handle=unsafe{OpenProcess(0x00101000,0,pid)};
        assert!(!handle.is_null());
        unsafe{std::os::windows::io::OwnedHandle::from_raw_handle(handle)}
    }
    #[repr(C)]
    #[derive(Default)]
    struct ProcessMemory {
        cb:u32,page_faults:u32,peak_ws:usize,ws:usize,quota_peak_paged:usize,quota_paged:usize,
        quota_peak_nonpaged:usize,quota_nonpaged:usize,pagefile:usize,peak_pagefile:usize,private_usage:usize,
    }
    #[link(name="kernel32")]
    unsafe extern "system"{
        fn K32GetProcessMemoryInfo(process:std::os::windows::io::RawHandle,counters:*mut ProcessMemory,size:u32)->i32;
    }
    fn memory_handle(handle:std::os::windows::io::RawHandle,pid:u32,label:&str){
        let mut counters=ProcessMemory::default();counters.cb=std::mem::size_of::<ProcessMemory>() as u32;
        let size=counters.cb;assert_ne!(unsafe{K32GetProcessMemoryInfo(handle,&mut counters,size)},0);
        println!("HYBRID_MEMORY_{label} pid={pid} working_set_bytes={} private_bytes={}",counters.ws,counters.private_usage);
    }
    fn memory(child:&Child,label:&str){
        use std::os::windows::io::AsRawHandle;
        memory_handle(child.as_raw_handle(),child.id(),label);
    }
    fn native_memory(label:&str){
        let handle=unsafe{windows_sys::Win32::System::Threading::GetCurrentProcess()};
        memory_handle(handle,std::process::id(),label);
    }
    fn exited(process:&std::os::windows::io::OwnedHandle){
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::Threading::WaitForSingleObject;
        assert_eq!(unsafe{WaitForSingleObject(process.as_raw_handle(),2000)},0);
    }
    fn data(response:HybridResponse)->Value{match response{HybridResponse::Data(v)=>v,_=>panic!("expected data")}}
    #[test]
    fn hybrid_routes_are_strict_and_do_not_start_legacy(){
        let src=identity("source",HYBRID_SOURCE);
        assert!(route(json!({"kind":"catalogue","source":src,"mode":"search","page":1,"query":"synthetic"})).is_ok());
        assert!(route(json!({"kind":"catalogue","source":identity("source","9007199254740993"),"mode":"popular","page":1})).is_err());
        assert!(route(json!({"kind":"manga","manga":identity("chapter",HYBRID_CHAPTER)})).is_err());
        assert!(route(json!({"kind":"add-repository","engine":"hybrid-lab","url":"https://example.invalid"})).is_err());
        assert!(route(json!({"kind":"catalogue","source":src,"mode":"search","page":1,"query":"synthetic","url":"https://example.invalid"})).is_err());
        assert!(route(json!({"kind":"catalogue","source":src,"mode":"popular","page":3})).is_err());
        assert!(route(json!({"kind":"hybrid-filtered-search","source":src,"page":1,"query":"synthetic","selection":2})).is_err());
        assert!(route(json!({"kind":"hybrid-set-preference","source":src,"position":0,"key":"fixture_switch","value":"secret"})).is_err());
        assert!(route(json!({"kind":"hybrid-set-preference","source":src,"position":1,"key":"fixture_layout","value":"https://example.invalid"})).is_err());
        assert!(route(json!({"kind":"hybrid-set-preference","source":src,"position":1,"key":"unreviewed","value":"compact"})).is_err());
        let mut c=HybridController::default();
        assert!(c.execute(HybridAction::Inventory,Path::new("not-used"),&AtomicBool::new(false),true).is_err());
        assert!(c.host.is_none());
    }
    #[test]
    fn hybrid_actual_host_fixture(){
        let Some(root)=std::env::var_os("TSUGI_HYBRID_LAB_ASSETS") else{return};
        let root=PathBuf::from(root);let stop=AtomicBool::new(false);
        let mut c=HybridController::default();
        let exec=|c:&mut HybridController,v:Value|c.execute(route(v).unwrap(),&root,&stop,false).unwrap();
        let source=identity("source",HYBRID_SOURCE);let manga=identity("manga",HYBRID_MANGA);
        let chapter=identity("chapter",HYBRID_CHAPTER);
        native_memory("NATIVE_BEFORE");let cold=Instant::now();
        let inv=data(exec(&mut c,json!({"kind":"source-inventory","engine":"hybrid-lab"})));
        println!("HYBRID_COLD_NATIVE_READY_MS={} DEBUG_ASSERTIONS={}",cold.elapsed().as_millis(),cfg!(debug_assertions));
        let package=c.package.as_ref().unwrap().clone();
        memory(&c.host.as_ref().unwrap().child,"COLD_READY");native_memory("NATIVE_COLD");
        assert!(OpenOptions::new().append(true).open(root.join("fixture.jar")).is_err());
        assert!(OpenOptions::new().append(true).open(root.join("manifest.json")).is_err());
        for dir in [&root,&root.join("jre/bin")]{
            let delete=OpenOptions::new().access_mode(0x00010000).share_mode(7).custom_flags(0x02200000).open(dir);
            assert_eq!(delete.unwrap_err().raw_os_error(),Some(32));
        }
        let inverse=std::env::temp_dir().join(format!("tsugi-hybrid-dir-share-{}",nonce().unwrap()));
        fs::create_dir(&inverse).unwrap();
        let delete=OpenOptions::new().access_mode(0x00010000).share_mode(7).custom_flags(0x02200000).open(&inverse).unwrap();
        assert!(pin_dir(&inverse).is_err());drop(delete);
        let pin=pin_dir(&inverse).unwrap();drop(pin);fs::remove_dir(&inverse).unwrap();
        println!("HYBRID_ROOT_NESTED_INVERSE_SHARE_DENY_DELETE_OK");
        assert_eq!(inv["nodes"][0]["identity"]["id"],HYBRID_SOURCE);
        let pid=c.host.as_ref().unwrap().child.id();let witness=process_witness(pid);
        let page=data(exec(&mut c,json!({"kind":"catalogue","source":source,"mode":"search","page":1,"query":"synthetic"})));
        assert_eq!(page["items"][0]["identity"]["id"],HYBRID_MANGA);
        let detail=data(exec(&mut c,json!({"kind":"manga","manga":manga})));
        assert_eq!(detail["chapters"][0]["identity"]["id"],HYBRID_CHAPTER);
        assert_eq!(inv["nodes"][1]["identity"]["id"],HYBRID_OTHER);
        assert_eq!(page["hasNextPage"],true);
        let second=data(exec(&mut c,json!({"kind":"catalogue","source":source,"mode":"search","page":2,"query":"synthetic"})));
        assert_eq!(second["hasNextPage"],false);assert_eq!(second["items"][0]["identity"]["id"],format!("{HYBRID_SOURCE}:fixture-title2"));
        let second_detail=data(exec(&mut c,json!({"kind":"manga","manga":second["items"][0]["identity"]})));
        assert_eq!(second_detail["chapters"][0]["identity"]["id"],format!("{HYBRID_SOURCE}:fixture-chapter2"));
        assert_eq!(second_detail["chapters"][0]["dateUpload"],1735776000000_i64);
        let other=identity("source",HYBRID_OTHER);
        let secondary=data(exec(&mut c,json!({"kind":"catalogue","source":other,"mode":"popular","page":1})));
        assert_eq!(secondary["items"][0]["identity"]["id"],format!("{HYBRID_OTHER}:fixture-title"));
        assert_ne!(secondary["items"][0]["title"],page["items"][0]["title"]);
        let secondary_detail=data(exec(&mut c,json!({"kind":"manga","manga":secondary["items"][0]["identity"]})));
        assert_eq!(secondary_detail["chapters"][0]["identity"]["id"],format!("{HYBRID_OTHER}:fixture-chapter"));
        assert_eq!(detail["chapters"][0]["dateUpload"],1735689600000_i64);
        assert_eq!(detail["chapters"][0]["scanlator"],"TSUGI Lab");
        let filtered=data(exec(&mut c,json!({"kind":"hybrid-filtered-search","source":source,"page":1,"query":"synthetic","selection":1})));
        assert_eq!(filtered["items"],second["items"]);assert_eq!(filtered["hasNextPage"],false);
        let empty=data(exec(&mut c,json!({"kind":"hybrid-filtered-search","source":source,"page":2,"query":"synthetic","selection":1})));
        assert_eq!(empty["items"],json!([]));
        assert_eq!(data(exec(&mut c,json!({"kind":"hybrid-filters","source":source})))["filters"][0]["values"],json!(["All","Second"]));
        let prefs=data(exec(&mut c,json!({"kind":"hybrid-preferences","source":source})));
        assert_eq!(prefs["preferences"][0]["value"],false);assert_eq!(prefs["preferences"][1]["value"],"compact");
        assert_eq!(data(exec(&mut c,json!({"kind":"hybrid-set-preference","source":source,"position":0,"key":"fixture_switch","value":true})))["preferences"][0]["value"],true);
        let changed=data(exec(&mut c,json!({"kind":"hybrid-set-preference","source":source,"position":1,"key":"fixture_layout","value":"comfortable"})));
        assert_eq!(changed["preferences"][0]["value"],true);assert_eq!(changed["preferences"][1]["value"],"comfortable");
        assert_eq!(data(exec(&mut c,json!({"kind":"hybrid-preferences","source":other})))["preferences"][0]["value"],false);
        println!("HYBRID_FACTORY_FILTER_PREFERENCES_PAGINATION_OK");
        let opened=data(exec(&mut c,json!({"kind":"chapter","chapter":chapter})));
        let session=opened["session"].as_str().unwrap();
        assert!(c.execute(HybridAction::Page{entry:HybridEntry{source:HYBRID_SOURCE,second:false},session:"hybrid-00000000000000000000000000000000".into()},&root,&stop,false).is_err());
        assert!(c.execute(route(json!({"kind":"session-page","chapter":secondary_detail["chapters"][0]["identity"],"index":0,"session":session})).unwrap(),&root,&stop,false).is_err());
        assert!(c.execute(route(json!({"kind":"close-chapter","chapter":secondary_detail["chapters"][0]["identity"],"session":session})).unwrap(),&root,&stop,false).is_err());
        let image=exec(&mut c,json!({"kind":"session-page","chapter":chapter,"index":0,"session":session}));
        match image{HybridResponse::Image{image,index,session:actual}=>{assert_eq!(index,0);assert_eq!(actual,session);assert_eq!(image.bytes,STANDARD.decode(PNG).unwrap())},_=>panic!("expected image")}
        assert_eq!(c.host.as_ref().unwrap().child.id(),pid);
        memory(&c.host.as_ref().unwrap().child,"AFTER_READ");
        thread::sleep(Duration::from_secs(30));
        memory(&c.host.as_ref().unwrap().child,"LOADED_IDLE30");
        assert!(c.execute(HybridAction::Inventory,&root,&stop,true).is_err());
        let closing=Instant::now();
        data(exec(&mut c,json!({"kind":"close-chapter","chapter":chapter,"session":session})));exited(&witness);
        println!("HYBRID_EXACT_CLOSE_EXIT_MS={}",closing.elapsed().as_millis());native_memory("NATIVE_IDLE_PINNED");
        assert!(c.host.is_none()&&!c.has_open_chapter());
        assert!(c.execute(HybridAction::Page{entry:HybridEntry{source:HYBRID_SOURCE,second:false},session:session.into()},&root,&stop,false).is_err());
        assert!(c.host.is_none());
        let warm=Instant::now();let inv=data(exec(&mut c,json!({"kind":"source-inventory","engine":"hybrid-lab"})));
        println!("HYBRID_WARM_NATIVE_READY_MS={}",warm.elapsed().as_millis());
        assert!(Arc::ptr_eq(&package,c.package.as_ref().unwrap()));
        memory(&c.host.as_ref().unwrap().child,"WARM_READY");
        assert_eq!(inv["totalCount"],2);
        let idle_witness=process_witness(c.host.as_ref().unwrap().child.id());
        let idle=Instant::now();c.host.as_mut().unwrap().last_used=Instant::now()-IDLE;c.tick();assert!(c.host.is_none());exited(&idle_witness);
        println!("HYBRID_EXACT_IDLE_EXIT_MS={}",idle.elapsed().as_millis());
        // Controlled disposable package only: one known extra file must prevent
        // a new Java child, even though all originally verified bytes are pinned.
        let linked=root.join("unexpected-lab-reparse");
        match std::os::windows::fs::symlink_dir(root.join("jre"),&linked){
            Ok(())=>{
                assert!(package.verify_layout(&root).is_err());
                fs::remove_dir(&linked).unwrap();
                println!("HYBRID_REPARSE_REFUSED");
            }
            Err(e) if matches!(e.raw_os_error(),Some(5)|Some(1314))=>println!("HYBRID_REPARSE_PROBE_UNAVAILABLE"),
            Err(e)=>panic!("unexpected reparse fixture error: {e}"),
        }
        let unknown=root.join("unexpected-lab-fixture.txt");
        let extra=OpenOptions::new().create_new(true).write(true).open(&unknown).unwrap();drop(extra);
        assert!(c.execute(HybridAction::Inventory,&root,&stop,false).is_err());
        assert!(c.host.is_none()&&c.package.is_none());fs::remove_file(unknown).unwrap();
        drop(package);
        assert!(OpenOptions::new().append(true).open(root.join("fixture.jar")).is_ok());native_memory("NATIVE_RELEASED");
        stop.store(true,Ordering::Release);assert!(c.execute(HybridAction::Inventory,&root,&stop,false).is_err());
        assert!(c.host.is_none());
        println!("HYBRID_REAL_HOST_FIXTURE_OK");
    }
}
