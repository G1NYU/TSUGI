//! Private authored-fixture-only V2 transport and native state adapter.
//! Uses the exact reviewed ordinary zero-cap AppContainer pre-resume controller.
//! No publisher JAR or external source may enter this build.
use crate::{bridge::ReadAction, read_engines::{EngineRoute,project_suwayomi_inventory},
 read_native_state::{NativeReaderState,MangaInput,ChapterInput,ChapterManifest,offline},
 read_native_state_dispatch::{dispatch,open_private_reader},
 read_runtime::{PageImage,private_storage::CurrentUser}};
use serde::Deserialize;
use serde_json::{Value,json};
use sha2::{Sha256,Digest};
use std::collections::BTreeSet;
use std::fs::{self,File,OpenOptions};
use std::io::{Read,Write};
use std::os::windows::{fs::{MetadataExt,OpenOptionsExt},ffi::OsStrExt,io::FromRawHandle};
use std::ffi::{c_void,CString};
use std::ptr::NonNull;
use std::path::{Path,PathBuf};
use std::sync::{mpsc,atomic::{AtomicBool,Ordering}};
use std::thread;
use std::time::{Duration,Instant};
const PIN:Option<&str>=option_env!("TSUGI_NATIVE_READER_FIXTURE_MANIFEST_SHA256");
const REVISION:&str="bf76f3514c1385195b56f04f364afd60b74418f1";
const INVALID:&str="Native Reader fixture failed integrity validation.";
const FAILED:&str="Native Reader fixture request failed.";
const UNAVAILABLE:&str="Native Reader fixture is not configured in this build.";
const UNSUPPORTED:&str="This action is outside the private native Reader fixture scope.";
const CHANGED:&str="Reading session changed. Open the chapter again.";
const MAX_FILE:u64=256*1024*1024;
const MAX_TOTAL:u64=512*1024*1024;
const MAX_FILES:usize=1024;
const SOURCE:&str="922337203685477000";
const PEER:&str="-922337203685477000";
pub fn enabled()->bool{PIN.is_some()||std::env::var_os("TSUGI_NATIVE_READER_FIXTURE_BUNDLE").is_some()||std::env::var_os("TSUGI_NATIVE_READER_FIXTURE_PROFILE").is_some()}
/// The app checks this before choosing any config or data directory. Only an
/// explicit disposable fixture profile marker is accepted; never a normal
/// app data path and never a renderer-controlled location.
pub fn profile_path()->Result<PathBuf,&'static str>{
    if PIN.is_none(){return Err(UNAVAILABLE)}
    let path=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_FIXTURE_PROFILE").ok_or(UNAVAILABLE)?);
    if !path.is_absolute()||!path.file_name().and_then(|v|v.to_str()).is_some_and(|v|v.starts_with("TSUGI-native-reader-fixture-")&&v.len()>28){return Err(INVALID)}
    for parent in path.ancestors(){ordinary(parent,true)?;}
    let marker=path.join(".tsugi-native-reader-fixture");
    let mut f=pin_file(&marker)?;let mut b=Vec::new();(&mut f).take(128).read_to_end(&mut b).map_err(|_|INVALID)?;
    if b.as_slice()!=b"TSUGI NATIVE READER FIXTURE 1\n"{return Err(INVALID)}
    Ok(path)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    revision:String,files:Vec<Asset>,
    #[serde(rename="legacyServerRemoval")]
    legacy_server_removal:PruneReceipt,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct PruneReceipt{
    source_manifest_sha256:String,
    server_endpoint_pruned_runtime_sha256:String,
    removed_entries:u32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Asset { path: String, bytes: u64, sha256: String }
fn parse_pruned_manifest(bytes:&[u8])->Result<Manifest,&'static str>{
    let manifest:Manifest=serde_json::from_slice(bytes).map_err(|_|INVALID)?;
    let receipt=&manifest.legacy_server_removal;
    if manifest.revision!=REVISION||manifest.files.len()!=256||
        receipt.source_manifest_sha256!="6707953afe256cfd2ca4bd44f8995a5e50c5c95f664e6ed3ae1891f52d3f0a9a"||
        receipt.server_endpoint_pruned_runtime_sha256!="409f14edb849a3c89d0cff8d74e9adf6e4f0dfda5172fb9cf35af2035b1d01b8"||
        receipt.removed_entries!=621||
        manifest.files.iter().filter(|a|a.path=="host/runtime.jar"&&a.sha256==receipt.server_endpoint_pruned_runtime_sha256).count()!=1{
        return Err(INVALID)
    }
    Ok(manifest)
}

struct Package {
    root:PathBuf,assets:Vec<Asset>,generation:Option<Generation>,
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
        if !root.is_absolute(){return Err(INVALID)}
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
        let manifest=parse_pruned_manifest(&bytes).map_err(|e|{log::warn!("Private Reader fixture: exact pruned manifest schema refused");e})?;
        let mut expected=BTreeSet::from(["manifest.json".to_owned()]);
        let mut folded=BTreeSet::from(["manifest.json".to_owned()]);
        let mut pins=vec![manifest_file];let mut total=0;let mut fixture=None;
        for asset in &manifest.files {
            if stopped.load(Ordering::Acquire){return Err(FAILED)}
            if !relative(&asset.path)||!folded.insert(asset.path.to_ascii_lowercase())||!expected.insert(asset.path.clone())||asset.bytes>MAX_FILE{return Err(INVALID)}
            total+=asset.bytes;if total>MAX_TOTAL{return Err(INVALID)}
            let path=root.join(&asset.path);
            for parent in path.ancestors().skip(1).take_while(|p| *p!=root){ordinary(parent,true)?;}
            let handle=pin_file(&path)?;
            if handle.metadata().map_err(|_|INVALID)?.len()!=asset.bytes||asset.sha256.len()!=64||
                !asset.sha256.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')){return Err(INVALID)}
            // Original source stays pinned while the native controller copies
            // and independently hashes every staged file before any launch.
            // Avoid hashing an extra 200+ MiB twice on the lazy wake.
            if asset.path=="fixture.jar"{
                if asset.bytes>262144{return Err(INVALID)}
                fixture=Some(asset.sha256.clone());
            }
            pins.push(handle);
        }
        if expected.contains("host/mango-host.jar")||expected!=listed||scan(&root)?!=(expected.clone(),dirs.clone())||!["jre/bin/java.exe","jre/lib/modules","host/tsugi-mango-pipe.jar","host/runtime.jar","host/bcprov.jar","fixture.jar","licenses/LICENSE-Mango","licenses/NOTICE-Mango","licenses/LICENSE-Suwayomi"].iter().all(|x|expected.contains(*x)){return Err(INVALID)}
        fixture.ok_or(INVALID)?;
        #[cfg(test)]
        println!("HYBRID_PACKAGE_VERIFY_MS={} FILE_PINS={} DIR_PINS={}",start.elapsed().as_millis(),pins.len(),dir_pins.len());
        Ok(Self{root,assets:manifest.files,generation:None,files:expected,dirs,_file_pins:pins,_dir_pins:dir_pins})
    }
    fn verify_layout(&self, root:&Path)->Result<(),&'static str>{
        // Every original byte remains protected by the same live read-only
        // handles. No mtime cache. Re-enumeration also rejects extra/missing
        // files/directories and reparse points before any new JVM is spawned.
        if std::path::absolute(root).map_err(|_|INVALID)?!=self.root||scan(&self.root)?!=(self.files.clone(),self.dirs.clone()){return Err(INVALID)}
        Ok(())
    }
}

#[repr(C)]
struct CEntry{relative:*const u16,size:u64,sha:*const std::ffi::c_char}
unsafe extern "C" {
 fn tsugi_reader_generation(name:*const u16,source:*const u16,stage:*const u16,entries:*const CEntry,count:usize)->*mut c_void;
 fn tsugi_reader_generation_free(value:*mut c_void);
 fn tsugi_reader_last_phase()->u32;
 fn tsugi_reader_child(value:*mut c_void,data:*const u16,input:*mut *mut c_void,output:*mut *mut c_void,errors:*mut *mut c_void)->*mut c_void;
 fn tsugi_reader_child_alive(value:*mut c_void)->i32;
 fn tsugi_reader_child_cancel(value:*mut c_void)->i32;
 fn tsugi_reader_child_close(value:*mut c_void,wait:u32)->i32;
 fn tsugi_reader_child_free(value:*mut c_void);
}
fn wide(value:&std::ffi::OsStr)->Result<Vec<u16>,&'static str>{
 let mut out:Vec<u16>=value.encode_wide().collect();
 if out.is_empty()||out.contains(&0){return Err(INVALID)}
 out.push(0);Ok(out)
}
struct Generation(NonNull<c_void>);
impl Generation{
 fn create(package:&Package,data_root:&Path)->Result<Self,&'static str>{
  let name=format!("TSUGI.fixture.{}",nonce()?);
  let name_w=wide(std::ffi::OsStr::new(&name))?;
  let source=wide(package.root.as_os_str())?;
  let stage=wide(data_root.join(format!("stage-{}",nonce()?)).as_os_str())?;
  let paths=package.assets.iter().map(|a|wide(std::ffi::OsStr::new(&a.path))).collect::<Result<Vec<_>,_>>()?;
  let hashes=package.assets.iter().map(|a|CString::new(a.sha256.as_str()).map_err(|_|INVALID)).collect::<Result<Vec<_>,_>>()?;
  let entries=package.assets.iter().zip(&paths).zip(&hashes).map(|((a,p),h)|CEntry{relative:p.as_ptr(),size:a.bytes,sha:h.as_ptr()}).collect::<Vec<_>>();
  // ABI borrows arrays for constructor only; native controller copies exact
  // strings and owns the verified immutable generation until this guard drops.
  NonNull::new(unsafe{tsugi_reader_generation(name_w.as_ptr(),source.as_ptr(),stage.as_ptr(),entries.as_ptr(),entries.len())}).map(Self).ok_or_else(||{
      log::warn!("Private Reader fixture: immutable generation refused (phase {})",unsafe{tsugi_reader_last_phase()});INVALID
  })
 }
}
impl Drop for Generation{fn drop(&mut self){unsafe{tsugi_reader_generation_free(self.0.as_ptr())}}}
struct ContainedChild(NonNull<c_void>);
impl ContainedChild{
 fn spawn(generation:&Generation,data:&Path)->Result<(Self,File,File,File),&'static str>{
  let data=wide(data.as_os_str())?;
  let (mut input,mut output,mut errors)=(std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null_mut());
  let child=NonNull::new(unsafe{tsugi_reader_child(generation.0.as_ptr(),data.as_ptr(),&mut input,&mut output,&mut errors)}).map(Self).ok_or_else(||{
    log::warn!("Private Reader fixture: contained child startup refused (phase {})",unsafe{tsugi_reader_last_phase()});FAILED
  })?;
  // The reviewed native bridge transfers exactly three valid owned handles
  // atomically upon success; no raw numeric handle from the renderer.
  let input=unsafe{File::from_raw_handle(input)};
  let output=unsafe{File::from_raw_handle(output)};
  let errors=unsafe{File::from_raw_handle(errors)};
  Ok((child,input,output,errors))
 }
 fn alive(&self)->bool{unsafe{tsugi_reader_child_alive(self.0.as_ptr())==1}}
 fn cancel(&self)->bool{unsafe{tsugi_reader_child_cancel(self.0.as_ptr())==1}}
 fn close(&self)->bool{unsafe{tsugi_reader_child_close(self.0.as_ptr(),2000)==1}}
}
impl Drop for ContainedChild{fn drop(&mut self){unsafe{tsugi_reader_child_free(self.0.as_ptr())}}}

const VERSION:u8=2;
const JSON:u8=1;
const IMAGE:u8=2;
const REQUEST_MAX:usize=65536;
const JSON_MAX:usize=2*1024*1024;
const IMAGE_MAX:usize=24*1024*1024;
const HEADER:usize=19;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
#[repr(u8)]
enum Op {Inventory=1,Catalogue=2,Manga=3,Chapter=4,Page=5,Filters=7,Preferences=8,SetPreference=9,Cover=10}
impl Op {
    fn kind(self)->u8 {if matches!(self,Self::Page|Self::Cover) {IMAGE}else{JSON}}
    fn limit(self)->usize {if matches!(self,Self::Page|Self::Cover) {IMAGE_MAX}else{JSON_MAX}}
}
struct Work {op:Op,seq:u64,src:i64,payload:Vec<u8>}
fn exchange(w:Work,input:&mut impl Write,output:&mut impl Read)->Result<Vec<u8>,&'static str>{
    let length=18usize.checked_add(w.payload.len()).filter(|n|*n<=REQUEST_MAX).ok_or(FAILED)?;
    input.write_all(&(length as u32).to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&[VERSION,w.op as u8]).map_err(|_|FAILED)?;
    input.write_all(&w.seq.to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&w.src.to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&w.payload).map_err(|_|FAILED)?;
    input.flush().map_err(|_|FAILED)?;
    let mut prefix=[0;4];output.read_exact(&mut prefix).map_err(|_|FAILED)?;
    let size=u32::from_be_bytes(prefix) as usize;
    if size<=HEADER||size>HEADER+w.op.limit(){return Err(FAILED)}
    // Validate the fixed header before allocating or accepting response data.
    let mut header=[0;HEADER];output.read_exact(&mut header).map_err(|_|FAILED)?;
    if header[0]!=VERSION||header[1]!=w.op as u8||header[2..10]!=w.seq.to_be_bytes()
        ||header[10..18]!=w.src.to_be_bytes()||header[18]!=w.op.kind(){return Err(FAILED)}
    let mut bytes=vec![0;size-HEADER];output.read_exact(&mut bytes).map_err(|_|FAILED)?;
    Ok(bytes)
}
struct PipeHost {
    child:Option<ContainedChild>,
    errors:Option<thread::JoinHandle<()>>,
    tx:Option<mpsc::SyncSender<Work>>,
    rx:mpsc::Receiver<Result<Vec<u8>,&'static str>>,
    worker:Option<thread::JoinHandle<()>>,
    seq:u64,
}
impl PipeHost {
    fn spawn(package:&mut Package,data_root:&Path)->Result<Self,&'static str>{
        package.verify_layout(&package.root)?;
        if package.generation.is_none(){package.generation=Some(Generation::create(package,data_root)?)}
        let data=data_root.join(format!("host-{}",nonce()?));
        let (child,mut input,mut output,mut stderr)=ContainedChild::spawn(package.generation.as_ref().ok_or(FAILED)?,&data)?;
        // Drain stderr in a separate worker; never log or accumulate child
        // text. Closing the exact owned Job breaks both transferred pipes.
        let errors=thread::Builder::new().name("reader-fixture-stderr".into()).spawn(move||{
            let mut buffer=[0;4096];while let Ok(n)=stderr.read(&mut buffer){if n==0{break}}
        }).map_err(|_|FAILED)?;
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
        }) {Ok(worker)=>worker,Err(_)=>{let _=child.cancel();let _=errors.join();return Err(FAILED)}};
        Ok(Self{child:Some(child),errors:Some(errors),tx:Some(tx),rx,worker:Some(worker),seq:0})
    }
    fn request(&mut self,op:Op,src:i64,payload:Vec<u8>,stop:&AtomicBool,timeout:Duration)->Result<Vec<u8>,&'static str>{
        if self.tx.is_none()||stop.load(Ordering::Acquire)||payload.len()>REQUEST_MAX-18 {
            self.abort();return Err(FAILED)
        }
        let Some(seq)=self.seq.checked_add(1).filter(|v|*v<=i64::MAX as u64) else{self.abort();return Err(FAILED)};
        self.seq=seq;
        let deadline=Instant::now()+timeout;
        if self.tx.as_ref().unwrap().try_send(Work{op,seq,src,payload}).is_err(){self.abort();return Err(FAILED)}
        loop {
            let remaining=deadline.saturating_duration_since(Instant::now());
            if stop.load(Ordering::Acquire)||remaining.is_zero(){self.abort();return Err(FAILED)}
            match self.rx.recv_timeout(remaining.min(Duration::from_millis(20))){
                Ok(Ok(response))=>{
                    if stop.load(Ordering::Acquire)||Instant::now()>=deadline||!self.child.as_ref().is_some_and(ContainedChild::alive){
                        self.abort();return Err(FAILED)
                    }
                    return Ok(response)
                }
                Ok(Err(_))|Err(mpsc::RecvTimeoutError::Disconnected)=>{self.abort();return Err(FAILED)}
                Err(mpsc::RecvTimeoutError::Timeout)=>if !self.child.as_ref().is_some_and(ContainedChild::alive){self.abort();return Err(FAILED)},
            }
        }
    }
    fn join_workers(&mut self){
        if let Some(worker)=self.worker.take(){let _=worker.join();}
        if let Some(errors)=self.errors.take(){let _=errors.join();}
    }
    fn abort(&mut self){
        drop(self.tx.take());
        if let Some(child)=self.child.take(){
            let cancelled=child.cancel();
            drop(child); // final kill-on-close guard even on failed wait
            if !cancelled{log::error!("Owned fixture Job cancellation did not confirm active zero");}
        }
        self.join_workers();
    }
    fn close(&mut self){
        // No in-flight request: dropping channel causes stdin EOF. Native
        // controller checks exit0 and Job active0, otherwise cancels.
        drop(self.tx.take());
        if let Some(child)=self.child.take(){
            let clean=child.close();drop(child);
            if !clean{log::error!("Owned fixture Job did not confirm clean EOF");}
        }
        self.join_workers();
    }
}
impl Drop for PipeHost {fn drop(&mut self){self.abort()}}


#[derive(Debug)]
pub struct DeliveredPage {pub chapter_id:i32,pub token:String,pub digest:[u8;32],pub index:usize}
pub enum LabResponse {Data{value:Value,clear_image:bool},Cover(PageImage),Page{image:PageImage,delivery:DeliveredPage}}
fn data(value:Value)->Result<LabResponse,&'static str>{Ok(LabResponse::Data{value,clear_image:false})}
fn native_source(source:&str)->Result<i64,&'static str>{
    if !matches!(source,SOURCE|PEER){return Err(INVALID)}
    let id=source.parse::<i64>().map_err(|_|INVALID)?;
    if id.to_string()!=source{return Err(INVALID)}Ok(id)
}
fn text<'a>(v:&'a Value,k:&str)->Result<&'a str,&'static str>{v.get(k).and_then(Value::as_str).ok_or(INVALID)}
fn optional<'a>(v:&'a Value,k:&str)->&'a str{v.get(k).and_then(Value::as_str).unwrap_or_default()}
fn expected_title(source:&str,locator:&str)->Result<String,&'static str>{
    native_source(source)?;
    let suffix=match locator{"/fixture/title"=>"","/fixture/title2"=>" 2",_=>return Err(INVALID)};
    Ok(format!("TSUGI Synthetic {}Title{}",if source==PEER{"Other "}else{""},suffix))
}
fn manga_input<'a>(source:&'a str,v:&'a Value)->Result<MangaInput<'a>,&'static str>{
    let locator=text(v,"url")?;let title=text(v,"title")?;
    if title!=expected_title(source,locator)?{return Err(INVALID)}
    if v["thumbnailUrl"].as_str().is_some_and(|x|x!="https://fixture.invalid/cover.png"){return Err(INVALID)}
    if v.get("genre").and_then(Value::as_str).is_some_and(|x|!x.is_empty()){return Err(INVALID)}
    Ok(MangaInput{source,locator,title,author:optional(v,"author"),artist:optional(v,"artist"),
        description:optional(v,"description"),genres:&[],raw:v.clone()})
}
fn chapter_input(v:&Value,second:bool)->Result<ChapterInput<'_>,&'static str>{
    let (locator,name,number,date)=if second{("/fixture/chapter2","Chapter 2",2.,1735776000000_i64)}
        else{("/fixture/chapter","Chapter 1",1.,1735689600000_i64)};
    if text(v,"url")?!=locator||text(v,"name")?!=name||v["chapterNumber"].as_f64()!=Some(number)||
        v["dateUpload"].as_i64()!=Some(date)||v["scanlator"]!="TSUGI Lab"{return Err(INVALID)}
    Ok(ChapterInput{locator:text(v,"url")?,name:text(v,"name")?,number:Some(number),source_order:1,
        scanlator:v["scanlator"].as_str(),raw:v.clone()})
}
fn validated_inventory(v:&Value)->Result<(Value,bool),&'static str>{
    let rows=v["sources"].as_array().filter(|a|a.len()==2).ok_or(INVALID)?;
    let mut nodes=Vec::new();
    for (id,name,lang) in [(SOURCE,"TSUGI Synthetic","en"),(PEER,"TSUGI Synthetic Other","fr")]{
        let matching:Vec<_>=rows.iter().filter(|r|r["id"]==id&&r["name"]==name&&r["lang"]==lang&&
            r["baseUrl"]=="https://fixture.invalid"&&r["supportsLatest"]==true).collect();
        if matching.len()!=1{return Err(INVALID)}
        nodes.push(json!({"id":id,"name":name,"lang":lang,"displayName":name,
            "supportsLatest":true,"isConfigurable":true,"contentWarning":"SAFE"}));
    }
    let cover=match v.get("capabilities"){None=>false,Some(a) if *a==json!(["cover-by-manga"])=>true,_=>return Err(INVALID)};
    Ok((json!({"nodes":nodes,"totalCount":2,"complete":true}),cover))
}
struct OpenSession {id:i32,source:String,token:String,digest:[u8;32],pages:Vec<Value>}
pub struct NativeHostLab {
    state:NativeReaderState, package_root:PathBuf,package:Option<Package>,host:Option<PipeHost>,
    host_data:PathBuf,inventory:Option<Value>,cover:bool,last_used:Instant,session:Option<OpenSession>,
}
impl NativeHostLab {
    pub fn open(profile:&Path)->Result<Self,&'static str>{
        if profile_path()?.canonicalize().map_err(|_|INVALID)?!=profile.canonicalize().map_err(|_|INVALID)?{return Err(INVALID)}
        let package_root=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_FIXTURE_BUNDLE").ok_or(UNAVAILABLE)?);
        if !package_root.is_absolute(){return Err(INVALID)}
        let (state,_downloads)=open_private_reader(&profile.join("native-reader-fixture-v1"))?;
        let host_data=profile.join("native-reader-host-fixtures");
        let user=CurrentUser::get()?;user.create_root(&host_data)?;user.verify(&host_data,true)?;
        Ok(Self{state,package_root,package:None,host:None,host_data,inventory:None,cover:false,last_used:Instant::now(),session:None})
    }
    fn close_host(&mut self){
        if let Some(mut h)=self.host.take(){h.close()}
        self.inventory=None;self.cover=false;self.state.set_cover_capability(false);
    }
    fn invalidate_session(&mut self){
        if let Some(s)=self.session.take(){let _=self.state.close_chapter(s.id,&s.token);}
    }
    pub fn shutdown(&mut self){self.invalidate_session();self.close_host();}
    pub fn tick(&mut self){if self.session.is_none()&&self.host.is_some()&&self.last_used.elapsed()>=Duration::from_secs(30){self.close_host()}}
    fn ensure_host(&mut self,stop:&AtomicBool)->Result<(),&'static str>{
        if stop.load(Ordering::Acquire){return Err(FAILED)}
        if self.host.is_some(){return Ok(())}
        if self.package.is_none(){self.package=Some(Package::open(&self.package_root,stop).map_err(|e|{
            log::warn!("Private Reader fixture: package admission refused");e
        })?)}
        let mut host=PipeHost::spawn(self.package.as_mut().ok_or(FAILED)?,&self.host_data)?;
        let bytes=host.request(Op::Inventory,0,vec![],stop,Duration::from_secs(15)).map_err(|e|{
            log::warn!("Private Reader fixture: typed inventory response refused");e
        })?;
        let v:Value=serde_json::from_slice(&bytes).map_err(|_|INVALID)?;
        let (inventory,cover)=validated_inventory(&v)?;
        self.host=Some(host);self.inventory=Some(inventory);self.cover=cover;self.state.set_cover_capability(cover);
        self.last_used=Instant::now();Ok(())
    }
    fn request(&mut self,op:Op,id:i64,body:Value,stop:&AtomicBool)->Result<Vec<u8>,&'static str>{
        self.ensure_host(stop)?;
        let payload=serde_json::to_vec(&body).map_err(|_|INVALID)?;
        let r=self.host.as_mut().ok_or(FAILED)?.request(op,id,payload,stop,Duration::from_secs(15));
        self.last_used=Instant::now();
        if r.is_err(){self.invalidate_session();self.close_host();}
        r
    }
    fn metadata(&mut self,op:Op,id:i64,body:Value,stop:&AtomicBool)->Result<Value,&'static str>{
        let bytes=self.request(op,id,body,stop)?;
        match serde_json::from_slice(&bytes){Ok(v)=>Ok(v),Err(_)=>{self.invalidate_session();self.close_host();Err(INVALID)}}
    }
    fn catalogue(&mut self,source:String,page:u32,mode:String,query:Option<String>,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        let native=native_source(&source)?;
        let query=query.unwrap_or_default();
        if !(1..=2).contains(&page)||!matches!(mode.as_str(),"popular"|"latest"|"search")||
          query.chars().count()>300||query.len()>1200||query.chars().any(char::is_control){return Err(INVALID)}
        let v=self.metadata(Op::Catalogue,native,json!({"mode":mode,"page":page,"query":query}),stop)?;
        let rows=v["mangas"].as_array().filter(|a|a.len()<=1).ok_or(INVALID)?;
        let inputs=rows.iter().map(|r|manga_input(&source,r)).collect::<Result<Vec<_>,_>>()?;
        let has_next=v["hasNextPage"].as_bool().ok_or(INVALID)?;
        let ids=self.state.upsert_mangas(&source,&inputs)?;
        data(self.state.catalogue(&source,&ids,has_next)?)
    }
    fn manga(&mut self,id:i32,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        let target=self.state.manga_target(id)?;
        let v=self.metadata(Op::Manga,native_source(&target.source)?,json!({"manga":target.raw,"chapters":[],"fetchDetails":true,"fetchChapters":true}),stop)?;
        let m=v.get("manga").ok_or(INVALID)?;
        if text(m,"url")?!=target.locator{return Err(INVALID)}
        let inputs=manga_input(&target.source,m)?;
        let chapters=v["chapters"].as_array().filter(|a|a.len()==1).ok_or(INVALID)?;
        let chapter=chapter_input(&chapters[0],target.locator=="/fixture/title2")?;
        if self.state.upsert_manga(inputs)?!=id{return Err(INVALID)}
        self.state.upsert_chapters(id,&target.source,&target.locator,&[chapter])?;
        data(self.state.cached_manga(id)?)
    }
    fn chapter(&mut self,id:i32,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        if self.session.is_some(){return Err("Close the current Reader chapter first.")}
        let target=self.state.chapter_target(id)?;
        let v=self.metadata(Op::Chapter,native_source(&target.source)?,json!({"chapter":target.raw}),stop)?;
        let pages=v["pages"].as_array().filter(|p|p.len()==3).ok_or(INVALID)?.clone();
        for (index,page) in pages.iter().enumerate(){
            if page["index"].as_u64()!=Some(index as u64)||page["url"]!=format!("/fixture/page{index}")||
                page["imageUrl"]!=format!("https://fixture.invalid/synthetic{index}.png"){return Err(INVALID)}
        }
        let bytes=serde_json::to_vec(&json!({"package":PIN.ok_or(UNAVAILABLE)?,"source":target.source,
            "manga":target.manga_locator,"chapter":target.chapter_locator,"pages":pages})).map_err(|_|INVALID)?;
        let hash:[u8;32]=Sha256::digest(&bytes).into();
        let value=self.state.open_chapter(id,ChapterManifest{source:&target.source,manga_locator:&target.manga_locator,
            chapter_locator:&target.chapter_locator,pages:pages.len(),digest:hash})?;
        let token=value["session"].as_str().ok_or(INVALID)?.to_owned();
        self.session=Some(OpenSession{id,source:target.source,token,digest:hash,pages});
        Ok(LabResponse::Data{value,clear_image:true})
    }
    fn page(&mut self,id:i32,index:usize,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        let (source,token,hash,page)={
            let s=self.session.as_ref().filter(|s|s.id==id).ok_or(CHANGED)?;
            (native_source(&s.source)?,s.token.clone(),s.digest,s.pages.get(index).ok_or(CHANGED)?.clone())
        };
        let bytes=self.request(Op::Page,source,json!({"page":page}),stop)?;
        let decoded=offline::validate_image(&bytes)?;
        let expected=[
            "7bebd58c6841585d1471814b6a87ab0ce339ff24c8ef143f110e5a422e41b106",
            "821681a67aa35c2ac705600e3ec055e35f619d138742e1194fc862a2e40635ac",
            "d9b4b1c8f20d7d953f177c0af6ab5b47b335b097045faef06a33da88fe1a1ccf"
        ];
        if decoded.mime!="image/png"||decoded.width!=8||decoded.height!=12||bytes.len()!=75||
            digest(&bytes)!=*expected.get(index).ok_or(INVALID)?{return Err(INVALID)}
        Ok(LabResponse::Page{image:PageImage{mime:decoded.mime,bytes},delivery:DeliveredPage{chapter_id:id,token,digest:hash,index}})
    }
    fn cover(&mut self,id:i32,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        self.ensure_host(stop)?;
        if !self.cover{return Err(UNSUPPORTED)}
        let target=self.state.manga_target(id)?;
        if target.raw["thumbnailUrl"]!="https://fixture.invalid/cover.png"{return Err(INVALID)}
        let bytes=self.request(Op::Cover,native_source(&target.source)?,json!({"manga":target.raw}),stop)?;
        let decoded=offline::validate_image(&bytes)?;
        if decoded.mime!="image/png"||decoded.width!=12||decoded.height!=18||bytes.len()!=78||
            digest(&bytes)!="082ae84ec9e752be9da1ad433060f0d65bb348fd4bc87aec58a04910d13165c1"{return Err(INVALID)}
        Ok(LabResponse::Cover(PageImage{mime:decoded.mime,bytes}))
    }
    pub fn record_delivered(&mut self,del:DeliveredPage)->Result<(),&'static str>{
        self.state.record_verified_page(del.chapter_id,&del.token,del.digest,del.index)
    }
    pub fn execute(&mut self,action:ReadAction,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        let result=self.execute_inner(action,stop);
        if result.as_ref().is_err_and(|error|*error==INVALID||*error==FAILED){self.shutdown()}
        result
    }
    fn execute_inner(&mut self,action:ReadAction,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        if stop.load(Ordering::Acquire){return Err(FAILED)}
        let (action,qualified)=match action{
            ReadAction::EngineRead{request}=>match request.route_with_redo_session(false,false)?{
                EngineRoute::Suwayomi(action)=>{let inventory=matches!(&action,ReadAction::Sources|ReadAction::SourceInventory);(action,inventory)}
                EngineRoute::Capabilities(v)=>return data(serde_json::to_value(v).map_err(|_|INVALID)?),
                _=>return Err(UNSUPPORTED)
            },
            action=>(action,false)
        };
        match action{
            ReadAction::Prepare=>data(json!({"ready":true})),
            ReadAction::Status=>data(json!({"version":"native-reader-fixture"})),
            // Exactly no remote stores are configured in this private bundle.
            ReadAction::Stores=>data(json!({"nodes":[],"totalCount":0})),
            ReadAction::Sources|ReadAction::SourceInventory=>{
                self.ensure_host(stop)?;
                let v=self.inventory.clone().ok_or(INVALID)?;
                data(if qualified{project_suwayomi_inventory(v)?}else{v})
            },
            ReadAction::Catalogue{source,page,mode,query}=>self.catalogue(source,page,mode,query,stop),
            ReadAction::GlobalCatalogue{source,query}=>self.catalogue(source,1,"search".into(),Some(query),stop),
            ReadAction::Manga{id}=>self.manga(id,stop),
            ReadAction::Chapter{id}=>self.chapter(id,stop),
            ReadAction::Page{chapter_id,index}=>self.page(chapter_id,index,stop),
            ReadAction::Cover{id}=>self.cover(id,stop),
            ReadAction::CloseChapter{chapter_id,session}=>{
                let value=self.state.close_chapter(chapter_id,&session)?;
                let closed=value["closed"]==true;
                if closed{self.session=None;}
                Ok(LabResponse::Data{value,clear_image:closed})
            },
            // No fake queue or unimplemented provider calls. State-only
            // actions are explicitly allowlisted via the native dispatcher.
            ReadAction::EnqueueDownloads{..}|ReadAction::RetryDownloads{..}|ReadAction::CancelDownloads{..}|
            ReadAction::PauseDownloads{}|ReadAction::ResumeDownloads{}=>Err(UNSUPPORTED),
            action=>{
                let digest=self.session.as_ref().map(|s|s.digest);
                match dispatch(&mut self.state,action,digest){Ok(v)=>data(v?),Err(_)=>Err(UNSUPPORTED)}
            }
        }
    }
}
impl Drop for NativeHostLab{fn drop(&mut self){self.shutdown()}}

#[cfg(test)]
mod tests{
    use super::*;
    fn action(v:Value)->ReadAction{serde_json::from_value(v).unwrap()}
    fn val(lab:&mut NativeHostLab,v:Value,stop:&AtomicBool)->Value{
        match lab.execute(action(v),stop).unwrap(){LabResponse::Data{value,..}=>value,_=>panic!("expected metadata")}
    }
    #[test]
    fn exact_pruned_fixture_manifest_schema_and_rejections(){
        let root=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_FIXTURE_BUNDLE").expect("exact pruned fixture artifact"));
        let bytes=fs::read(root.join("manifest.json")).unwrap();
        assert_eq!(digest(&bytes),PIN.unwrap());
        let exact=parse_pruned_manifest(&bytes).expect("exact accepted pruned schema");
        assert_eq!(exact.files.len(),256);
        let value:Value=serde_json::from_slice(&bytes).unwrap();
        let mut unknown=value.clone();unknown["unknown"]=json!(true);
        assert!(parse_pruned_manifest(&serde_json::to_vec(&unknown).unwrap()).is_err());
        let mut bad=value.clone();bad["legacyServerRemoval"]["unexpected"]=json!(true);
        assert!(parse_pruned_manifest(&serde_json::to_vec(&bad).unwrap()).is_err());
        let mut old=value.clone();old.as_object_mut().unwrap().remove("legacyServerRemoval");
        assert!(parse_pruned_manifest(&serde_json::to_vec(&old).unwrap()).is_err());
        let mut bad=value.clone();bad["legacyServerRemoval"]["removedEntries"]=json!("621");
        assert!(parse_pruned_manifest(&serde_json::to_vec(&bad).unwrap()).is_err());
        let mut bad=value.clone();bad["legacyServerRemoval"]["removedEntries"]=json!(620);
        assert!(parse_pruned_manifest(&serde_json::to_vec(&bad).unwrap()).is_err());
        let mut bad=value.clone();bad["legacyServerRemoval"]["sourceManifestSha256"]=json!("0".repeat(64));
        assert!(parse_pruned_manifest(&serde_json::to_vec(&bad).unwrap()).is_err());
        let mut bad=value.clone();bad["legacyServerRemoval"]["serverEndpointPrunedRuntimeSha256"]=json!("0".repeat(64));
        assert!(parse_pruned_manifest(&serde_json::to_vec(&bad).unwrap()).is_err());
        let mut bad=value;bad["files"].as_array_mut().unwrap().iter_mut().find(|f|f["path"]=="host/runtime.jar").unwrap()["sha256"]=json!("0".repeat(64));
        assert!(parse_pruned_manifest(&serde_json::to_vec(&bad).unwrap()).is_err());
        println!("EXACT_PRUNED_MANIFEST_SCHEMA_OK 8 strict negative cases");
    }
    #[test]
    #[ignore="requires exact private signed V2 bundle and explicit disposable fixture profile"]
    fn actual_native_v2_state_library_resume_and_host_lifecycle(){
        let profile=profile_path().expect("explicit test fixture profile");
        let stop=AtomicBool::new(false);
        let (manga_id,chapter_id,old_token,old_digest);
        {
            let mut lab=NativeHostLab::open(&profile).unwrap();
            assert_eq!(val(&mut lab,json!({"kind":"history","home":true}),&stop)["totalCount"],0);
            assert!(lab.host.is_none(),"Home history is native-only");
            let sources=val(&mut lab,json!({"kind":"source-inventory"}),&stop);
            assert_eq!(sources["nodes"][0]["id"],SOURCE);
            assert_eq!(sources["nodes"][1]["id"],PEER);
            let catalogue=val(&mut lab,json!({"kind":"catalogue","source":SOURCE,"page":1,"mode":"popular"}),&stop);
            manga_id=catalogue["mangas"][0]["id"].as_i64().unwrap() as i32;
            assert_eq!(catalogue["mangas"][0]["sourceId"],SOURCE);
            assert_eq!(catalogue["mangas"][0]["title"],"TSUGI Synthetic Title");
            let detail=val(&mut lab,json!({"kind":"manga","id":manga_id}),&stop);
            chapter_id=detail["chapters"][0]["id"].as_i64().unwrap() as i32;
            assert_eq!(detail["chapters"][0]["name"],"Chapter 1");
            assert_eq!(detail["chapters"][0]["pageCount"],-1);
            assert_eq!(detail["manga"]["thumbnailUrl"],format!("native-cover:{manga_id}"));
            match lab.execute(action(json!({"kind":"cover","id":manga_id})),&stop).unwrap(){
                LabResponse::Cover(image)=>assert_eq!(digest(&image.bytes),"082ae84ec9e752be9da1ad433060f0d65bb348fd4bc87aec58a04910d13165c1"),
                _=>panic!("actual cover required")
            }
            val(&mut lab,json!({"kind":"set-library","id":manga_id,"inLibrary":true}),&stop);
            let opened=val(&mut lab,json!({"kind":"chapter","id":chapter_id}),&stop);
            assert_eq!(opened["pageCount"],3);
            old_token=opened["session"].as_str().unwrap().to_owned();
            old_digest=lab.session.as_ref().unwrap().digest;
            assert!(lab.execute(action(json!({"kind":"progress","chapterId":chapter_id,"session":old_token,"index":1,"finished":false})),&stop).is_err());
            match lab.execute(action(json!({"kind":"page","chapterId":chapter_id,"index":1})),&stop).unwrap(){
                LabResponse::Page{image,delivery}=>{
                    assert_eq!(digest(&image.bytes),"821681a67aa35c2ac705600e3ec055e35f619d138742e1194fc862a2e40635ac");
                    lab.record_delivered(delivery).unwrap();
                },_=>panic!("actual image required")
            }
            val(&mut lab,json!({"kind":"progress","chapterId":chapter_id,"session":old_token,"index":1,"finished":false}),&stop);
            assert_eq!(val(&mut lab,json!({"kind":"history","home":true}),&stop)["nodes"][0]["lastPageRead"],1);
            assert_eq!(val(&mut lab,json!({"kind":"close-chapter","chapterId":chapter_id,"session":old_token}),&stop)["closed"],true);
            lab.shutdown();assert!(lab.host.is_none());
        }
        {
            let mut lab=NativeHostLab::open(&profile).unwrap();
            let history=val(&mut lab,json!({"kind":"history","home":true}),&stop);
            assert_eq!(history["nodes"][0]["id"],chapter_id);
            assert_eq!(history["nodes"][0]["lastPageRead"],1);
            assert_eq!(val(&mut lab,json!({"kind":"library"}),&stop)["nodes"][0]["id"],manga_id);
            assert!(lab.host.is_none(),"restart native Home/library without JVM");
            assert!(lab.execute(action(json!({"kind":"page","chapterId":chapter_id,"index":1})),&stop).is_err());
            assert!(lab.host.is_none(),"stale page request cannot start JVM");
            let opened=val(&mut lab,json!({"kind":"chapter","id":chapter_id}),&stop);
            assert_eq!(opened["lastPageRead"],1);assert_ne!(opened["session"],old_token);
            assert_eq!(lab.session.as_ref().unwrap().digest,old_digest);
            match lab.execute(action(json!({"kind":"page","chapterId":chapter_id,"index":1})),&stop).unwrap(){
                LabResponse::Page{image,delivery}=>{
                    assert_eq!(digest(&image.bytes),"821681a67aa35c2ac705600e3ec055e35f619d138742e1194fc862a2e40635ac");
                    lab.record_delivered(delivery).unwrap();
                },_=>panic!("actual resumed image required")
            }
            assert!(lab.execute(action(json!({"kind":"progress","chapterId":chapter_id,"session":old_token,"index":1,"finished":false})),&stop).is_err());
            let token=opened["session"].as_str().unwrap();
            val(&mut lab,json!({"kind":"close-chapter","chapterId":chapter_id,"session":token}),&stop);
            lab.shutdown();assert!(lab.host.is_none());
        }
        println!("NATIVE_V2_ACTUAL_STATE_RESTART_OK exact source, cover, raw pages, progress, reopened SQLite same id/manifest, no Home JVM");
    }
}
