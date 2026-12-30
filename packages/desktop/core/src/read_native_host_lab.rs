//! Private authored-fixture-only V2 transport and native state adapter.
//! Uses the exact reviewed ordinary zero-cap AppContainer pre-resume controller.
//! No publisher JAR or external source may enter this build.
use crate::{bridge::ReadAction, read_engines::{EngineRoute,project_suwayomi_inventory},
 read_native_state::{NativeReaderState,MangaInput,ChapterInput,ChapterManifest,HostChapterTarget,offline::{self,local::LocalImportReview}},
 read_native_state_dispatch::{dispatch,open_private_reader},
 read_runtime::{PageImage,private_storage::CurrentUser}};
use crate::read_native_state::offline::worker::{NativeDownloadWorker,DownloadTransport,DownloadManifest,DownloadTick};
use serde::Deserialize;
use serde_json::{Value,json};
use sha2::{Sha256,Digest};
use std::collections::{BTreeMap,BTreeSet};
use std::fs::{self,File,OpenOptions};
use std::io::{Read,Seek,Write};
use std::os::windows::{fs::{MetadataExt,OpenOptionsExt},ffi::OsStrExt,io::FromRawHandle};
use std::ffi::{c_void,CString};
use std::ptr::NonNull;
use std::path::{Path,PathBuf};
use std::sync::{Arc,mpsc,atomic::{AtomicBool,Ordering}};
#[path="read_native_host_broker_lab.rs"]
mod broker_lab;
use broker_lab::BrokerPlan;
use crate::read_source_broker::{CALLBACK_OP,MAX_CALLBACK_PAYLOAD};
use std::thread;
use std::time::{Duration,Instant};
const PIN:Option<&str>=option_env!("TSUGI_NATIVE_READER_FIXTURE_MANIFEST_SHA256");
const AUTHORED_MANIFEST:&str="f6aa80cabc79b2612c8a1f0c351df633cd4cb48d0f1ed071fd9fea02b30a7a4e";
const AUTHORED_JAR:&str="d9574e745662eb3fa464db345bdc37ce4f67f7ca3de6c6d4c853ffc1158868ea";
const AUTHORED_SIGNER:&str="81accee7474871db64c9beac7e5c6f82ba0f223e90c32a6a97f1b796db35150e";
const AUTHORED_BYTES:usize=9467;
fn authored_mode()->bool{
    option_env!("TSUGI_NATIVE_READER_AUTHORED_ADMISSION")==Some("1")&&PIN==Some(AUTHORED_MANIFEST)&&
    option_env!("TSUGI_NATIVE_READER_AUTHORED_JAR_SHA256")==Some(AUTHORED_JAR)&&
    option_env!("TSUGI_NATIVE_READER_AUTHORED_SIGNER_SHA256")==Some(AUTHORED_SIGNER)&&
    option_env!("TSUGI_NATIVE_READER_AUTHORED_JAR_BYTES")==Some("9467")
}
const REVISION:&str="bf76f3514c1385195b56f04f364afd60b74418f1";
const INVALID:&str="Native Reader fixture failed integrity validation.";
const PATH_LIMIT:&str="Native Reader fixture profile path is too long for this Windows build.";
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
    if PIN.is_none()||((option_env!("TSUGI_NATIVE_READER_AUTHORED_ADMISSION").is_some()||PIN==Some(AUTHORED_MANIFEST))&&!authored_mode()){return Err(UNAVAILABLE)}
    let path=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_FIXTURE_PROFILE").ok_or(UNAVAILABLE)?);
    if !path.is_absolute()||!path.file_name().and_then(|v|v.to_str()).is_some_and(|v|v.starts_with("TSUGI-native-reader-fixture-")&&v.len()>28){return Err(INVALID)}
    for parent in path.ancestors(){ordinary(parent,true)?;}
    let marker=path.join(".tsugi-native-reader-fixture");
    let mut f=pin_file(&marker)?;let mut b=Vec::new();(&mut f).take(128).read_to_end(&mut b).map_err(|_|INVALID)?;
    let expected:&[u8]=if authored_mode(){b"TSUGI NATIVE READER AUTHORED CALLBACK 1\n"}else{b"TSUGI NATIVE READER FIXTURE 1\n"};
    if b.as_slice()!=expected{return Err(INVALID)}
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
    if manifest.revision!=REVISION||manifest.files.len()!=(if authored_mode(){258}else{256})||
        receipt.source_manifest_sha256!="6707953afe256cfd2ca4bd44f8995a5e50c5c95f664e6ed3ae1891f52d3f0a9a"||
        receipt.server_endpoint_pruned_runtime_sha256!="409f14edb849a3c89d0cff8d74e9adf6e4f0dfda5172fb9cf35af2035b1d01b8"||
        receipt.removed_entries!=621||
        manifest.files.iter().filter(|a|a.path=="host/runtime.jar"&&a.sha256==receipt.server_endpoint_pruned_runtime_sha256).count()!=1{
        return Err(INVALID)
    }
    let has=|path:&str,sha:&str,size:u64|manifest.files.iter().filter(|a|a.path==path&&a.sha256==sha&&a.bytes==size).count()==1;
    if authored_mode(){
        if !has("fixture.jar",AUTHORED_JAR,AUTHORED_BYTES as u64)||
           !has("host/agent.jar","f577fd570bb125a1787a2c5b9b77d0dda9257a5df9a65c3a07b869750eb89e1e",16023)||
           !has("host/tsugi-mango-pipe.jar","408d035150429d65b5fad545871622956b28d1fc4919e76bd2dcad37790584f7",96916)||
           !has("host/verifier/VerifyPassiveJar.class","fedd81636433217a7ae2fcad63d2e13a11551155f6ab5ddb908ba645baf7ccc5",11152){return Err(INVALID)}
    }else if manifest.files.iter().any(|a|a.path=="host/agent.jar"||a.path.starts_with("host/verifier/")){return Err(INVALID)}
    Ok(manifest)
}

struct Package {
    root:PathBuf,assets:Vec<Asset>,generation:Option<Generation>,
    files:BTreeSet<String>,dirs:BTreeSet<String>,
    _file_pins:Vec<File>,_dir_pins:Vec<File>,
}

// Sealed authored witnesses: no constructor or deserialization outside this
// actor. Both are exact compile-pinned artifact identities, not publisher input.
pub(crate) struct AuthoredArtifactWitness{
    bytes:Vec<u8>,java:PathBuf,classpath:PathBuf,_files:Vec<File>,_dirs:Vec<File>,
}
pub(crate) struct AuthoredFactoryWitness{ids:BTreeSet<String>}
macro_rules! exact_authored_identity{
    () => {
        pub(crate) fn manifest_sha(&self)->&str{AUTHORED_MANIFEST}
        pub(crate) fn package(&self)->&str{"eu.kanade.tachiyomi.extension.en.tsugilab"}
        pub(crate) fn jar_sha(&self)->&str{AUTHORED_JAR}
        pub(crate) fn jar_size(&self)->usize{AUTHORED_BYTES}
        pub(crate) fn signer_sha(&self)->&str{AUTHORED_SIGNER}
        pub(crate) fn entrypoint(&self)->&str{"tsugi.bench.SyntheticFactory"}
        pub(crate) fn version_code(&self)->i64{106001}
        pub(crate) fn version_name(&self)->&str{"1.6.1"}
    };
}
impl AuthoredArtifactWitness{
    exact_authored_identity!();
    pub(crate) fn bytes(&self)->&[u8]{&self.bytes}
    pub(crate) fn verifier_java(&self)->&Path{&self.java}
    pub(crate) fn verifier_classpath(&self)->&Path{&self.classpath}
}
impl AuthoredFactoryWitness{
    exact_authored_identity!();
    pub(crate) fn source_ids(&self)->&BTreeSet<String>{&self.ids}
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
    fn authored_artifact(&self,stop:&AtomicBool)->Result<AuthoredArtifactWitness,&'static str>{
        if !authored_mode(){return Err(UNSUPPORTED)}
        self.verify_layout(&self.root)?;
        let mut files=vec![self._file_pins[0].try_clone().map_err(|_|INVALID)?];
        let dirs=self._dir_pins.iter().map(|f|f.try_clone().map_err(|_|INVALID)).collect::<Result<Vec<_>,_>>()?;
        let mut bytes=Vec::new();
        // Passive verification runs trusted Java before any source class load.
        // Hash every original held JRE file and the separate verifier/fixture;
        // native controller independently rehashes the full stage before launch.
        for (i,asset) in self.assets.iter().enumerate(){
            if !(asset.path.starts_with("jre/")||asset.path.starts_with("host/verifier/")||asset.path=="fixture.jar"){continue}
            let mut f=self._file_pins.get(i+1).ok_or(INVALID)?.try_clone().map_err(|_|INVALID)?;
            f.rewind().map_err(|_|INVALID)?;
            let mut h=Sha256::new();let mut total=0u64;let mut buf=[0u8;65536];
            loop{
                if stop.load(Ordering::Acquire){return Err(FAILED)}
                let n=f.read(&mut buf).map_err(|_|INVALID)?;if n==0{break}
                total=total.checked_add(n as u64).filter(|n|*n<=asset.bytes).ok_or(INVALID)?;
                h.update(&buf[..n]);if asset.path=="fixture.jar"{bytes.extend_from_slice(&buf[..n]);}
            }
            if total!=asset.bytes||format!("{:x}",h.finalize())!=asset.sha256{return Err(INVALID)}
            f.rewind().map_err(|_|INVALID)?;files.push(f);
        }
        if bytes.len()!=AUTHORED_BYTES||digest(&bytes)!=AUTHORED_JAR{return Err(INVALID)}
        self.verify_layout(&self.root)?;
        Ok(AuthoredArtifactWitness{bytes,java:self.root.join("jre/bin/java.exe"),classpath:self.root.join("host/verifier"),_files:files,_dirs:dirs})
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
 fn tsugi_reader_generation(source:*const u16,host_root:*const u16,manifest_sha:*const std::ffi::c_char,entries:*const CEntry,count:usize)->*mut c_void;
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
  let source=wide(package.root.as_os_str())?;
  let host_root=wide(data_root.as_os_str())?;
  let manifest_sha=CString::new(PIN.ok_or(UNAVAILABLE)?).map_err(|_|INVALID)?;
  let paths=package.assets.iter().map(|a|wide(std::ffi::OsStr::new(&a.path))).collect::<Result<Vec<_>,_>>()?;
  let hashes=package.assets.iter().map(|a|CString::new(a.sha256.as_str()).map_err(|_|INVALID)).collect::<Result<Vec<_>,_>>()?;
  let entries=package.assets.iter().zip(&paths).zip(&hashes).map(|((a,p),h)|CEntry{relative:p.as_ptr(),size:a.bytes,sha:h.as_ptr()}).collect::<Vec<_>>();
  // ABI borrows arrays for constructor only; native controller copies exact
  // strings and owns the verified immutable generation until this guard drops.
  NonNull::new(unsafe{tsugi_reader_generation(source.as_ptr(),host_root.as_ptr(),manifest_sha.as_ptr(),entries.as_ptr(),entries.len())}).map(Self).ok_or_else(||{
      let phase=unsafe{tsugi_reader_last_phase()};
      log::warn!("Private Reader fixture: immutable generation refused (phase {})",phase);
      if phase==17{PATH_LIMIT}else{INVALID}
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
struct Work {op:Op,seq:u64,src:i64,payload:Vec<u8>,broker:Option<BrokerPlan>,cancel:Arc<AtomicBool>,deadline:Instant}
fn exchange(w:Work,input:&mut impl Write,output:&mut impl Read)->Result<Vec<u8>,&'static str>{
    let scope=w.broker.as_ref().map(|plan|plan.begin(w.op,w.src,w.seq,w.deadline)).transpose()?;
    let length=18usize.checked_add(w.payload.len()).filter(|n|*n<=REQUEST_MAX).ok_or(FAILED)?;
    if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
    input.write_all(&(length as u32).to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&[VERSION,w.op as u8]).map_err(|_|FAILED)?;
    input.write_all(&w.seq.to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&w.src.to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&w.payload).map_err(|_|FAILED)?;
    input.flush().map_err(|_|FAILED)?;
    loop{
        if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
        let mut prefix=[0;4];output.read_exact(&mut prefix).map_err(|_|FAILED)?;
        let size=u32::from_be_bytes(prefix) as usize;
        if size<=HEADER||size>(HEADER+w.op.limit()).max(MAX_CALLBACK_PAYLOAD){return Err(FAILED)}
        // Validate exact outer operation identity before allocating response or callback.
        let mut header=[0;HEADER];output.read_exact(&mut header).map_err(|_|FAILED)?;
        if header[0]!=VERSION||header[2..10]!=w.seq.to_be_bytes()||header[10..18]!=w.src.to_be_bytes(){return Err(FAILED)}
        if header[1]==CALLBACK_OP{
            let scope=scope.as_ref().ok_or(FAILED)?;
            if header[18]!=4||!(37..=MAX_CALLBACK_PAYLOAD).contains(&size){return Err(FAILED)}
            let mut frame=vec![0;size];frame[..HEADER].copy_from_slice(&header);
            output.read_exact(&mut frame[HEADER..]).map_err(|_|FAILED)?;
            // The core validates nested seq/op, exact route and current native binding,
            // then returns the complete length-prefixed reply. Never prefix it twice.
            let reply=scope.callback(&frame,&w.cancel)?;
            if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
            input.write_all(&reply).map_err(|_|FAILED)?;input.flush().map_err(|_|FAILED)?;
            continue;
        }
        if header[1]!=w.op as u8||header[18]!=w.op.kind()||size>HEADER+w.op.limit(){return Err(FAILED)}
        let mut bytes=vec![0;size-HEADER];output.read_exact(&mut bytes).map_err(|_|FAILED)?;
        if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
        return Ok(bytes)
    }
}

struct PipeHost {
    child:Option<ContainedChild>,
    errors:Option<thread::JoinHandle<()>>,
    tx:Option<mpsc::SyncSender<Work>>,
    rx:mpsc::Receiver<Result<Vec<u8>,&'static str>>,
    worker:Option<thread::JoinHandle<()>>,
    seq:u64,
    in_flight:Option<Arc<AtomicBool>>,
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
        Ok(Self{child:Some(child),errors:Some(errors),tx:Some(tx),rx,worker:Some(worker),seq:0,in_flight:None})
    }
    fn request(&mut self,op:Op,src:i64,payload:Vec<u8>,stop:&AtomicBool,timeout:Duration)->Result<Vec<u8>,&'static str>{
        self.request_scoped(op,src,payload,stop,timeout,None)
    }
    fn request_scoped(&mut self,op:Op,src:i64,payload:Vec<u8>,stop:&AtomicBool,timeout:Duration,broker:Option<BrokerPlan>)->Result<Vec<u8>,&'static str>{
        if self.tx.is_none()||stop.load(Ordering::Acquire)||payload.len()>REQUEST_MAX-18 {
            self.abort();return Err(FAILED)
        }
        let Some(seq)=self.seq.checked_add(1).filter(|v|*v<=i64::MAX as u64) else{self.abort();return Err(FAILED)};
        self.seq=seq;
        let deadline=Instant::now()+timeout;
        let cancel=Arc::new(AtomicBool::new(false));self.in_flight=Some(cancel.clone());
        if self.tx.as_ref().unwrap().try_send(Work{op,seq,src,payload,broker,cancel,deadline}).is_err(){self.abort();return Err(FAILED)}
        loop {
            let remaining=deadline.saturating_duration_since(Instant::now());
            if stop.load(Ordering::Acquire)||remaining.is_zero(){self.abort();return Err(FAILED)}
            match self.rx.recv_timeout(remaining.min(Duration::from_millis(20))){
                Ok(Ok(response))=>{
                    if stop.load(Ordering::Acquire)||Instant::now()>=deadline||!self.child.as_ref().is_some_and(ContainedChild::alive){
                        self.abort();return Err(FAILED)
                    }
                    self.in_flight.take();return Ok(response)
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
        if let Some(cancel)=self.in_flight.take(){cancel.store(true,Ordering::Release);}
        drop(self.tx.take());
        if let Some(child)=self.child.take(){
            let cancelled=child.cancel();
            drop(child); // final kill-on-close guard even on failed wait
            if !cancelled{log::error!("Owned fixture Job cancellation did not confirm active zero");}
        }
        self.join_workers();
    }
    fn close(&mut self){
        if self.in_flight.is_some(){self.abort();return;}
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
// One actor-owned transport, shared by interactive reads and the durable
// worker. The worker borrows only this transport, never an interactive session.
struct V2Transport {
 package_root:PathBuf,package:Option<Package>,host:Option<PipeHost>,host_data:PathBuf,
 inventory:Option<Value>,cover:bool,last_used:Instant,
 authored_active:bool,host_generation:u64,authored_brokers:BTreeMap<i64,Arc<crate::read_source_broker::SourceBroker>>,
}
impl V2Transport{
 fn close(&mut self){
  if let Some(mut h)=self.host.take(){h.close()}
  self.inventory=None;self.cover=false;
 }
 fn prepare_package(&mut self,stop:&AtomicBool)->Result<(),&'static str>{
  if stop.load(Ordering::Acquire){return Err(FAILED)}
  if self.package.is_none(){self.package=Some(Package::open(&self.package_root,stop).map_err(|e|{
    log::warn!("Private Reader fixture: package admission refused");e
  })?)}
  Ok(())
 }
 fn ensure(&mut self,stop:&AtomicBool)->Result<(),&'static str>{
  if stop.load(Ordering::Acquire){return Err(FAILED)}
  if self.host.is_some(){return Ok(())}
  self.prepare_package(stop)?;
  let mut host=PipeHost::spawn(self.package.as_mut().ok_or(FAILED)?,&self.host_data)?;
  let bytes=host.request(Op::Inventory,0,vec![],stop,Duration::from_secs(15)).map_err(|e|{
    log::warn!("Private Reader fixture: typed inventory response refused");e
  })?;
  let value:Value=serde_json::from_slice(&bytes).map_err(|_|INVALID)?;
  let (inventory,cover)=validated_inventory(&value)?;
  self.host_generation=self.host_generation.checked_add(1).ok_or(FAILED)?;
  self.host=Some(host);self.inventory=Some(inventory);self.cover=cover;
  self.last_used=Instant::now();Ok(())
 }
 fn factory_witness(&self)->Result<AuthoredFactoryWitness,&'static str>{
  if !authored_mode()||!self.host.as_ref().and_then(|h|h.child.as_ref()).is_some_and(ContainedChild::alive){return Err(INVALID)}
  let package=self.package.as_ref().ok_or(INVALID)?;package.verify_layout(&package.root)?;
  let rows=self.inventory.as_ref().and_then(|v|v["nodes"].as_array()).ok_or(INVALID)?;
  let ids=rows.iter().map(|row|row["id"].as_str().map(str::to_owned).ok_or(INVALID)).collect::<Result<BTreeSet<_>,_>>()?;
  if rows.len()!=2||ids!=BTreeSet::from([SOURCE.to_owned(),PEER.to_owned()]){return Err(INVALID)}
  Ok(AuthoredFactoryWitness{ids})
 }
 fn authored_broker_plan(&mut self,op:Op,id:i64)->Result<Option<BrokerPlan>,&'static str>{
  if !authored_mode(){return Ok(None)}
  if !self.authored_active||!matches!(id,922337203685477000|-922337203685477000){return Err(UNSUPPORTED)}
  if op!=Op::Catalogue{return Ok(None)}
  use crate::read_source_broker::{ActorBinding,Kind,Method,ReaderOp,RouteDefinition,SourceBroker};
  let mut digest=[0;32];for(i,p)in AUTHORED_JAR.as_bytes().chunks_exact(2).enumerate(){
    digest[i]=u8::from_str_radix(std::str::from_utf8(p).map_err(|_|INVALID)?,16).map_err(|_|INVALID)?;
  }
  let binding=ActorBinding{source:id,package_sha256:digest,generation:self.host_generation};
  if !self.authored_brokers.contains_key(&id){
    let broker=SourceBroker::from_registered(id,digest,&["https://fixture.example.com".into()],&[],
      vec![RouteDefinition{destination:0,relative_path:"/catalogue",methods:&[Method::Get],query_keys:&[],post_keys:&[],
        kind:Kind::Document,max_response:1024,operations:&[ReaderOp::Catalogue],referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None}],
      Duration::from_millis(250)).map_err(|_|INVALID)?;
    self.authored_brokers.insert(id,Arc::new(broker));
  }
  Ok(Some(BrokerPlan::Authored{broker:self.authored_brokers.get(&id).ok_or(INVALID)?.clone(),binding}))
 }
 fn request(&mut self,op:Op,id:i64,body:Value,stop:&AtomicBool)->Result<Vec<u8>,&'static str>{
  if authored_mode()&&!self.authored_active{return Err(UNSUPPORTED)}
  self.ensure(stop)?;
  let plan=self.authored_broker_plan(op,id)?;
  let payload=serde_json::to_vec(&body).map_err(|_|INVALID)?;
  let r=self.host.as_mut().ok_or(FAILED)?.request_scoped(op,id,payload,stop,Duration::from_secs(15),plan);
  self.last_used=Instant::now();
  if r.is_err(){self.close();}
  r
 }
 fn metadata(&mut self,op:Op,id:i64,body:Value,stop:&AtomicBool)->Result<Value,&'static str>{
  let bytes=self.request(op,id,body,stop)?;
  match serde_json::from_slice(&bytes){Ok(v)=>Ok(v),Err(_)=>{self.close();Err(INVALID)}}
 }
}
fn fixture_page_bytes(bytes:Vec<u8>,index:usize)->Result<Vec<u8>,&'static str>{
 let expected=[
  "7bebd58c6841585d1471814b6a87ab0ce339ff24c8ef143f110e5a422e41b106",
  "821681a67aa35c2ac705600e3ec055e35f619d138742e1194fc862a2e40635ac",
  "d9b4b1c8f20d7d953f177c0af6ab5b47b335b097045faef06a33da88fe1a1ccf"
 ];
 if bytes.len()!=75||digest(&bytes)!=*expected.get(index).ok_or(INVALID)?{return Err(INVALID)}
 Ok(bytes)
}
impl DownloadTransport for V2Transport {
 fn fetch_manifest(&mut self,target:&HostChapterTarget,stop:&AtomicBool)->Result<DownloadManifest,&'static str>{
  let r=(||{
   let value=self.metadata(Op::Chapter,native_source(&target.source)?,json!({"chapter":target.raw}),stop)?;
   let pages=value["pages"].as_array().filter(|p|p.len()==3).ok_or(INVALID)?.clone();
   for (index,page) in pages.iter().enumerate(){
    if page["index"].as_u64()!=Some(index as u64)||page["url"]!=format!("/fixture/page{index}")||
        page["imageUrl"]!=format!("https://fixture.invalid/synthetic{index}.png"){return Err(INVALID)}
   }
   let bytes=serde_json::to_vec(&json!({"package":PIN.ok_or(UNAVAILABLE)?,"source":target.source,
       "manga":target.manga_locator,"chapter":target.chapter_locator,"pages":pages})).map_err(|_|INVALID)?;
   let digest:[u8;32]=Sha256::digest(&bytes).into();
   Ok(DownloadManifest{source:target.source.clone(),manga_locator:target.manga_locator.clone(),
    chapter_locator:target.chapter_locator.clone(),pages,digest})
  })();
  if r.is_err(){self.close()}r
 }
 fn fetch_page(&mut self,manifest:&DownloadManifest,index:usize,stop:&AtomicBool)->Result<Vec<u8>,&'static str>{
  let r=(||{
   let page=manifest.pages.get(index).ok_or(INVALID)?;
   let bytes=self.request(Op::Page,native_source(&manifest.source)?,json!({"page":page}),stop)?;
   fixture_page_bytes(bytes,index)
  })();
  if r.is_err(){self.close()}r
 }
}
struct OpenSession {
 id:i32,source:String,token:String,digest:[u8;32],pages:Option<Vec<Value>>,page_count:usize,
}
pub struct NativeHostLab {
 worker:NativeDownloadWorker,local_review:Option<LocalImportReview>,
 state:NativeReaderState,transport:V2Transport,session:Option<OpenSession>,
 downloads:PathBuf,download_pending:bool,download_blocked:bool,
}
impl NativeHostLab {
 pub fn open(profile:&Path)->Result<Self,&'static str>{
  if profile_path()?.canonicalize().map_err(|_|INVALID)?!=profile.canonicalize().map_err(|_|INVALID)?{return Err(INVALID)}
  let package_root=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_FIXTURE_BUNDLE").ok_or(UNAVAILABLE)?);
  if !package_root.is_absolute(){return Err(INVALID)}
  let (state,downloads)=open_private_reader(&profile.join(if authored_mode(){"native-reader-authored-admission-v1"}else{"native-reader-fixture-v3"}))?;
  let host_data=profile.join("reader-host");
  if host_data.as_os_str().encode_wide().count()>=248{return Err(PATH_LIMIT)}
  let user=CurrentUser::get()?;user.create_root(&host_data)?;user.verify(&host_data,true)?;
  Ok(Self{state,transport:V2Transport{package_root,package:None,host:None,host_data,inventory:None,
   cover:false,last_used:Instant::now(),authored_active:false,host_generation:0,authored_brokers:BTreeMap::new()},session:None,downloads,worker:NativeDownloadWorker::new(),
   download_pending:true,download_blocked:false,local_review:None})
 }
 fn close_host(&mut self){self.transport.close();self.state.set_cover_capability(false);}
 fn invalidate_session(&mut self){
  if let Some(s)=self.session.take(){let _=self.state.close_chapter(s.id,&s.token);}
 }
 fn sync_transport(&mut self){
  self.state.set_cover_capability(self.transport.cover);
  if self.transport.host.is_none()&&self.session.as_ref().is_some_and(|s|s.pages.is_some()){self.invalidate_session()}
 }
 pub fn shutdown(&mut self){self.invalidate_session();self.close_host();}
 pub fn has_download_work(&self)->bool{self.download_pending}
 pub fn has_open_chapter(&self)->bool{self.session.is_some()}
 pub fn tick(&mut self,stop:&AtomicBool){
  if authored_mode(){match self.refresh_authored(){Ok(true)=>{},Ok(false)=>{self.download_pending=false;return},Err(_)=>{self.shutdown();self.download_pending=false;return}}}
  if self.download_pending{
   let r=self.worker.tick(&mut self.state,&self.downloads,&mut self.transport,stop);
   self.sync_transport();
   self.download_pending=match r{
    Ok(DownloadTick::Idle|DownloadTick::Paused|DownloadTick::Stopped)=>false,
    Ok(_)=>true,
    Err(e)=>{log::error!("Native Reader fixture download work blocked: {e}");self.download_blocked=true;false}
   };
  }
  if self.session.is_none()&&!self.download_pending&&self.transport.host.is_some()&&self.transport.last_used.elapsed()>=Duration::from_secs(30){self.close_host()}
 }
 fn ensure_host(&mut self,stop:&AtomicBool)->Result<(),&'static str>{
  if authored_mode()&&!self.refresh_authored()?{return Err(UNSUPPORTED)}
  let r=(||{self.transport.ensure(stop)?;
   if authored_mode(){let witness=self.transport.factory_witness()?;self.state.validate_authored_active_factory(&witness)?;}
   Ok(())})();
  if r.is_err(){self.close_host();}self.sync_transport();r
 }
 fn request(&mut self,op:Op,id:i64,body:Value,stop:&AtomicBool)->Result<Vec<u8>,&'static str>{
  let r=self.transport.request(op,id,body,stop);self.sync_transport();r
 }
 fn metadata(&mut self,op:Op,id:i64,body:Value,stop:&AtomicBool)->Result<Value,&'static str>{
  let r=self.transport.metadata(op,id,body,stop);self.sync_transport();r
 }
 fn refresh_authored(&mut self)->Result<bool,&'static str>{
  if !authored_mode(){return Ok(false)}
  match self.state.authored_fixture_active(){
    Ok(active)=>{self.transport.authored_active=active;if !active&&self.transport.host.is_some(){self.close_host();}Ok(active)},
    Err(e)=>{self.transport.authored_active=false;self.shutdown();Err(e)}
  }
 }
 fn authored_artifact(&mut self,stop:&AtomicBool)->Result<AuthoredArtifactWitness,&'static str>{
  self.transport.prepare_package(stop)?;
  self.transport.package.as_ref().ok_or(INVALID)?.authored_artifact(stop)
 }
 fn add_authored_store(&mut self,action:&ReadAction,stop:&AtomicBool,confirm:&mut impl FnMut(&str,&str)->bool)->Result<LabResponse,&'static str>{
  if !authored_mode(){return Err(UNSUPPORTED)}
  let witness=self.authored_artifact(stop)?;
  let value=self.state.review_authored_fixture_repository(action,&witness,|description|{
    confirm("Tsugi reading repository",description)&&!stop.load(Ordering::Acquire)
  })?;
  if value["status"]=="cancelled"{return Err("Repository registration cancelled.")}
  data(value)
 }
 fn install_authored(&mut self,action:&ReadAction,stop:&AtomicBool,confirm:&mut impl FnMut(&str,&str)->bool)->Result<LabResponse,&'static str>{
  if !authored_mode()||self.refresh_authored()?||self.session.is_some(){return Err(UNSUPPORTED)}
  let witness=self.authored_artifact(stop)?;
  let mut passive=self.state.review_authored_fixture_artifact(action,&witness)?;
  let consent=self.state.approve_authored_fixture(&mut passive,|description|{
    confirm("Tsugi extension installation",description)&&!stop.load(Ordering::Acquire)
  })?.ok_or("Extension installation cancelled.")?;
  if stop.load(Ordering::Acquire){return Err(FAILED)}
  // Only consented passive bytes authorize the contained factory probe.
  // No source IDs can be projected or requested until the atomic DB commit.
  let result=(||{
    self.transport.ensure(stop)?;
    let factory=self.transport.factory_witness()?;
    let mut admission=self.state.pair_authored_contained(passive,consent,&factory)?;
    if stop.load(Ordering::Acquire){return Err(FAILED)}
    admission.commit(&mut self.state)?;
    self.state.validate_authored_active_factory(&factory)?;
    Ok(())
  })();
  if let Err(e)=result{self.close_host();return Err(e)}
  self.transport.authored_active=true;self.sync_transport();
  log::info!("Native Reader authored passive and contained factory admission committed");
  data(json!({"status":"installed","package":"eu.kanade.tachiyomi.extension.en.tsugilab"}))
 }
 pub fn review_local(&mut self,path:&Path,stop:&AtomicBool)->Result<Value,&'static str>{
  self.local_review=None;
  if self.has_open_chapter(){return Err("Close the current Reader chapter before importing a comic.")}
  let review=self.state.review_local_import_with_stop(&self.downloads,path,stop)?;
  let preview=review.preview();self.local_review=Some(review);Ok(preview)
 }
 pub fn clear_local_review(&mut self){self.local_review=None;}
 pub fn cancel_local(&mut self,id:String)->Result<Value,&'static str>{
  if id.len()!=32||!id.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')){return Err(CHANGED)}
  let cancelled=self.local_review.as_ref().is_some_and(|r|r.id()==id);
  if cancelled{self.local_review=None;}
  Ok(json!({"reviewId":id,"cancelled":cancelled}))
 }
 pub fn apply_local(&mut self,id:String,stop:&AtomicBool,confirm:impl FnOnce(&str)->bool)->Result<Value,&'static str>{
  if self.has_open_chapter(){return Err("Close the current Reader chapter before importing a comic.")}
  if !self.local_review.as_ref().is_some_and(|r|r.id()==id){return Err("The CBZ import review expired or changed. Choose the archive again.")}
  let review=self.local_review.take().ok_or(CHANGED)?;
  if !confirm(review.description()){return Ok(json!({"reviewId":id,"status":"cancelled"}))}
  if stop.load(Ordering::Acquire){return Err(FAILED)}
  self.state.apply_local_import_with_stop(&self.downloads,review,&id,stop)
 }
    fn catalogue(&mut self,source:String,page:u32,mode:String,query:Option<String>,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        if source=="0"{return data(self.state.local_catalogue(page,&mode,query.as_deref())?)}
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
        if self.state.is_local_manga(id)?{return data(self.state.cached_manga(id)?)}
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
        if self.state.is_local_chapter(id)?{
            let (value,digest)=self.state.open_local_chapter_with_manifest(&self.downloads,id)?;
            let page_count=value["pageCount"].as_u64().and_then(|v|usize::try_from(v).ok()).filter(|v|*v>0).ok_or(INVALID)?;
            let token=value["session"].as_str().ok_or(INVALID)?.to_owned();
            self.session=Some(OpenSession{id,source:"0".into(),token,digest,pages:None,page_count});
            return Ok(LabResponse::Data{value,clear_image:true})
        }
        let target=self.state.chapter_target(id)?;
        let (page_count,digest,pages)=if self.state.has_archive_receipt(id)?{
            if !self.state.has_completed_archive(id)?{return Err("Downloaded chapter needs repair. Retry it in Downloads.")}
            let (count,hash)=self.state.offline_pages(&self.downloads,id)?;
            (count,hash,None)
        }else{
            let manifest=self.transport.fetch_manifest(&target,stop);self.sync_transport();
            let manifest=manifest?;
            (manifest.pages.len(),manifest.digest,Some(manifest.pages))
        };
        let value=self.state.open_chapter(id,ChapterManifest{source:&target.source,manga_locator:&target.manga_locator,
            chapter_locator:&target.chapter_locator,pages:page_count,digest})?;
        let token=value["session"].as_str().ok_or(INVALID)?.to_owned();
        self.session=Some(OpenSession{id,source:target.source,token,digest,pages,page_count});
        Ok(LabResponse::Data{value,clear_image:true})
    }
    fn page(&mut self,id:i32,index:usize,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        let (source,token,hash,page)={
            let s=self.session.as_ref().filter(|s|s.id==id&&index<s.page_count).ok_or(CHANGED)?;
            let page=s.pages.as_ref().map(|p|p.get(index).cloned().ok_or(CHANGED)).transpose()?;
            (s.source.clone(),s.token.clone(),s.digest,page)
        };
        let is_remote=page.is_some();
        let bytes=if let Some(page)=page{
            fixture_page_bytes(self.request(Op::Page,native_source(&source)?,json!({"page":page}),stop)?,index)?
        }else{self.state.offline_page(&self.downloads,id,index)?};
        let decoded=offline::validate_image(&bytes)?;
        if is_remote&&(decoded.mime!="image/png"||decoded.width!=8||decoded.height!=12){return Err(INVALID)}
        Ok(LabResponse::Page{image:PageImage{mime:decoded.mime,bytes},delivery:DeliveredPage{chapter_id:id,token,digest:hash,index}})
    }
    fn cover(&mut self,id:i32,stop:&AtomicBool)->Result<LabResponse,&'static str>{
        if self.state.is_local_manga(id)?{
            let bytes=self.state.local_cover(&self.downloads,id)?;let decoded=offline::validate_image(&bytes)?;
            return Ok(LabResponse::Cover(PageImage{mime:decoded.mime,bytes}))
        }
        self.ensure_host(stop)?;
        if !self.transport.cover{return Err(UNSUPPORTED)}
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
        self.execute_with_confirm(action,stop,|_,_|false)
    }
    pub fn execute_with_confirm(&mut self,action:ReadAction,stop:&AtomicBool,mut confirm:impl FnMut(&str,&str)->bool)->Result<LabResponse,&'static str>{
        let result=self.execute_inner(action,stop,&mut confirm);
        if result.as_ref().is_err_and(|error|*error==INVALID||*error==FAILED){self.shutdown()}
        result
    }
    fn execute_inner(&mut self,action:ReadAction,stop:&AtomicBool,confirm:&mut impl FnMut(&str,&str)->bool)->Result<LabResponse,&'static str>{
        if stop.load(Ordering::Acquire){return Err(FAILED)}
        if authored_mode(){self.refresh_authored()?;}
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
            action@ReadAction::AddStore{..}=>self.add_authored_store(&action,stop,confirm),
            action@ReadAction::InstallExtension{..}=>self.install_authored(&action,stop,confirm),
            ReadAction::RefreshExtensions if authored_mode()=>data(json!({"ok":true})),
            ReadAction::RemoveStore{..}=>Err(UNSUPPORTED),
            ReadAction::Sources|ReadAction::SourceInventory=>{
                let native=self.state.registry_source_inventory()?;
                let rows=native["nodes"].as_array().ok_or(INVALID)?;
                let local=rows.iter().find(|row|row["id"]=="0").ok_or(INVALID)?.clone();
                if authored_mode(){
                    if !self.refresh_authored()?{
                        if rows.len()!=1{return Err(INVALID)}
                        return data(if qualified{project_suwayomi_inventory(native)?}else{native});
                    }
                    if rows.len()!=3{return Err(INVALID)}
                }else if rows.len()!=1{return Err(UNSUPPORTED)}
                self.ensure_host(stop)?;
                let mut v=self.transport.inventory.clone().ok_or(INVALID)?;
                let entries=v["nodes"].as_array_mut().ok_or(INVALID)?;
                entries.push(local);
                let total=entries.len();
                v["totalCount"]=json!(total);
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
            ReadAction::DownloadStatus{}=>{
                let mut status=self.state.download_status()?;
                // The exact worker lease remains intact after a transient DB
                // error. The real UI enables Resume only for STOPPED; never
                // claim it is running while no further work is scheduled.
                if self.download_blocked{status["state"]=json!("STOPPED");}
                data(status)
            },
            action=>{
                let wake=matches!(&action, ReadAction::EnqueueDownloads{..}|ReadAction::RetryDownloads{..}|
                    ReadAction::CancelDownloads{..}|ReadAction::PauseDownloads{}|ReadAction::ResumeDownloads{});
                let digest=self.session.as_ref().map(|s|s.digest);
                match dispatch(&mut self.state,action,digest){
                    Ok(v)=>{let value=v?;if wake{self.download_blocked=false;self.download_pending=true;}data(value)},
                    Err(_)=>Err(UNSUPPORTED)
                }
            }
        }
    }
}
impl Drop for NativeHostLab{fn drop(&mut self){self.shutdown()}}

#[cfg(test)]
mod tests{
    use super::*;
    fn framed_response(op:u8,source:i64,seq:u64,kind:u8,body:&[u8])->Vec<u8>{
        let mut f=Vec::new();f.extend_from_slice(&((HEADER+body.len()) as u32).to_be_bytes());
        f.extend_from_slice(&[VERSION,op]);f.extend_from_slice(&seq.to_be_bytes());f.extend_from_slice(&source.to_be_bytes());
        f.push(kind);f.extend_from_slice(body);f
    }
    fn authored_callback(source:i64,outer:u64,nested:u64,url:&str,outer_op:Op)->Vec<u8>{
        let meta=serde_json::to_vec(&json!({"version":1,"seq":nested,"source":source.to_string(),
            "method":"GET","url":url,"headers":[],"body_len":0})).unwrap();
        let mut body=vec![1,outer_op as u8];body.extend_from_slice(&nested.to_be_bytes());
        body.extend_from_slice(&(meta.len() as u32).to_be_bytes());body.extend_from_slice(&0u32.to_be_bytes());body.extend_from_slice(&meta);
        framed_response(CALLBACK_OP,source,outer,4,&body)
    }
    fn authored_plan()->BrokerPlan{
        use crate::read_source_broker::{ActorBinding,Kind,Method,ReaderOp,RouteDefinition,SourceBroker};
        let binding=ActorBinding{source:SOURCE.parse().unwrap(),package_sha256:[7;32],generation:19};
        let broker=SourceBroker::from_registered(binding.source,binding.package_sha256,&["https://fixture.example.com".into()],&[],
            vec![RouteDefinition{destination:0,relative_path:"/catalogue",methods:&[Method::Get],query_keys:&[],post_keys:&[],
                kind:Kind::Document,max_response:1024,operations:&[ReaderOp::Catalogue],referrer_paths:&[],
                allow_rsc:false,require_rsc:false,request_shape:None}],Duration::from_millis(250)).unwrap();
        BrokerPlan::Authored{broker:Arc::new(broker),binding}
    }
    fn work(broker:Option<BrokerPlan>,source:i64)->Work{
        Work{op:Op::Catalogue,seq:41,src:source,payload:br#"{"mode":"popular","page":1}"#.to_vec(),broker,
            cancel:Arc::new(AtomicBool::new(false)),deadline:Instant::now()+Duration::from_secs(5)}
    }
    #[test]
    fn actual_actor_nested_callback_framing_scope_and_no_network(){
        let src=SOURCE.parse::<i64>().unwrap();let valid="https://fixture.example.com/catalogue";
        let normal=framed_response(Op::Catalogue as u8,src,41,JSON,b"{\"mangas\":[]}");
        // Existing direct fixture host does not issue callbacks, unchanged.
        let mut sent=Vec::new();assert_eq!(exchange(work(None,src),&mut sent,&mut normal.as_slice()).unwrap(),b"{\"mangas\":[]}");
        let mut reply=authored_callback(src,41,1,valid,Op::Catalogue);
        // A well-framed denied path returns status0 and then permits the next
        // monotonic accepted request, not network or an arbitrary reply.
        reply.extend(authored_callback(src,41,2,"https://fixture.example.com/forbidden",Op::Catalogue));
        reply.extend(authored_callback(src,41,3,valid,Op::Catalogue));reply.extend(&normal);
        let mut sent=Vec::new();assert_eq!(exchange(work(Some(authored_plan()),src),&mut sent,&mut reply.as_slice()).unwrap(),b"{\"mangas\":[]}");
        let req_size=u32::from_be_bytes(sent[..4].try_into().unwrap()) as usize+4;
        let mut wire=&sent[req_size..];
        for (nested,status,body) in [(1u64,200u16,br#"{"authored":true}"#.as_slice()),(2,0,b"".as_slice()),(3,200,br#"{"authored":true}"#.as_slice())]{
            let size=u32::from_be_bytes(wire[..4].try_into().unwrap()) as usize;
            let f=&wire[4..4+size];assert_eq!(f[0..2],[VERSION,CALLBACK_OP]);
            assert_eq!(f[2..10],41u64.to_be_bytes());assert_eq!(f[10..18],src.to_be_bytes());
            assert_eq!(f[18..20],[1,Op::Catalogue as u8]);assert_eq!(f[20..28],nested.to_be_bytes());
            assert_eq!(f[28..30],status.to_be_bytes());
            let mime_len=u16::from_be_bytes(f[30..32].try_into().unwrap()) as usize;
            let body_len=u32::from_be_bytes(f[32..36].try_into().unwrap()) as usize;
            assert_eq!(body_len,body.len());assert_eq!(&f[36+mime_len..],body);
            assert_eq!(&f[36..36+mime_len],if status==200{b"application/json".as_slice()}else{b"".as_slice()});
            wire=&wire[4+size..];
        }
        assert!(wire.is_empty(),"exact one length prefix per callback reply");
        for bad in [authored_callback(src,41,2,valid,Op::Catalogue),authored_callback(src,41,1,valid,Op::Manga),
            authored_callback(src+1,41,1,valid,Op::Catalogue),authored_callback(src,42,1,valid,Op::Catalogue),
            framed_response(CALLBACK_OP,src,41,3,b"x"),(MAX_CALLBACK_PAYLOAD as u32+1).to_be_bytes().to_vec()]{
            let mut input=Vec::new();assert!(exchange(work(Some(authored_plan()),src),&mut input,&mut bad.as_slice()).is_err());
            // Only initial outer request; no nested reply on fatal scope/frame error.
            assert_eq!(input.len(),u32::from_be_bytes(input[..4].try_into().unwrap()) as usize+4);
        }
        let mut callback=authored_callback(src,41,1,valid,Op::Catalogue);callback.extend(&normal);
        assert!(exchange(work(None,src),&mut Vec::new(),&mut callback.as_slice()).is_err());
        let w=work(Some(authored_plan()),src);w.cancel.store(true,Ordering::Release);
        let mut input=Vec::new();assert!(exchange(w,&mut input,&mut callback.as_slice()).is_err()&&input.is_empty());
        let mut w=work(Some(authored_plan()),src);w.deadline=Instant::now()-Duration::from_millis(1);
        assert!(exchange(w,&mut Vec::new(),&mut callback.as_slice()).is_err());
        // Final response identity is independent of valid callback sequence.
        let mut wrong_final=authored_callback(src,41,1,valid,Op::Catalogue);
        wrong_final.extend(framed_response(Op::Manga as u8,src,41,JSON,b"{}"));
        assert!(exchange(work(Some(authored_plan()),src),&mut Vec::new(),&mut wrong_final.as_slice()).is_err());
        // Actual reviewed profile plan: malformed native binding/target does
        // not emit an outer request; a mismatched publisher route is denied
        // by the core without invoking any real transport.
        use crate::read_source_broker::{ActorBinding,profiles::{ReviewedSourceBroker,AdmittedSource}};
        use broker_lab::Target;
        let sha="058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2";
        let mut digest=[0;32];for (i,p) in sha.as_bytes().chunks_exact(2).enumerate(){
            digest[i]=u8::from_str_radix(std::str::from_utf8(p).unwrap(),16).unwrap();
        }
        let source=319678837350572744i64;let origins=["https://webnex.cc".to_owned()];
        let reviewed=Arc::new(ReviewedSourceBroker::from_admitted(AdmittedSource{source,package:"eu.kanade.tachiyomi.extension.en.webnex",
            version_code:106015,package_sha256:digest,configured_base:"https://webnex.cc",approved_origins:&origins,
            approved_page_origins:&[],approved_media_paths:&[]}).unwrap());
        let plan=||BrokerPlan::Reviewed{profile:reviewed.clone(),binding:ActorBinding{source,package_sha256:digest,generation:7},
            target:Target::Catalogue{page:1,search:Some("fixture".to_owned())}};
        let mut bad_scope=work(Some(plan()),source+1);
        let mut input=Vec::new();assert!(exchange(bad_scope,&mut input,&mut (&[][..])).is_err()&&input.is_empty());
        bad_scope=work(Some(plan()),source);bad_scope.op=Op::Manga;
        assert!(exchange(bad_scope,&mut input,&mut (&[][..])).is_err()&&input.is_empty());
        // Query differs from exact native committed text; no live request.
        let mut reply=authored_callback(source,41,1,"https://webnex.cc/browse?q=other",Op::Catalogue);
        reply.extend(framed_response(Op::Catalogue as u8,source,41,JSON,b"{}"));
        let mut input=Vec::new();assert_eq!(exchange(work(Some(plan()),source),&mut input,&mut reply.as_slice()).unwrap(),b"{}");
        let req_size=u32::from_be_bytes(input[..4].try_into().unwrap()) as usize+4;
        assert_eq!(&input[req_size+4+28..req_size+4+30],&0u16.to_be_bytes());
        println!("NATIVE_READER_ACTUAL_ACTOR_NESTED_V2_AUTHORED_CALLBACK_SCOPE_OK");
    }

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
            assert!(lab.transport.host.is_none(),"Home history is native-only");
            // Authored local metadata only: no URL is contacted, no signer is
            // approved, and no APK/JAR conversion or activation route exists.
            let index="https://fixture.invalid/index.min.json";
            let original=br#"[{"name":"Owned Repo Fixture","pkg":"eu.kanade.tachiyomi.extension.en.registryfixture","apk":"fixture.apk","lang":"en","version":"1.0.0","code":7,"nsfw":0}]"#;
            let review=lab.state.review_repository(index,original).unwrap();
            let review_id=review.id().to_owned();
            lab.state.commit_repository(review,&review_id,false).unwrap();
            let stores=val(&mut lab,json!({"kind":"stores"}),&stop);
            assert_eq!(stores["totalCount"],1);
            let ext=val(&mut lab,json!({"kind":"extensions","offset":0,"query":"Owned Repo Fixture","languages":["en"]}),&stop);
            assert_eq!(ext["totalCount"],1);
            assert_eq!(ext["nodes"][0]["admission"],"metadata-only");
            assert_eq!(ext["nodes"][0]["isInstalled"],false);
            assert!(lab.execute(action(json!({"kind":"remove-store","index":index})),&stop).is_err());
            assert!(lab.transport.host.is_none(),"repository metadata never wakes JVM");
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
            lab.shutdown();assert!(lab.transport.host.is_none());
        }
        {
            let mut lab=NativeHostLab::open(&profile).unwrap();
            let history=val(&mut lab,json!({"kind":"history","home":true}),&stop);
            assert_eq!(history["nodes"][0]["id"],chapter_id);
            assert_eq!(history["nodes"][0]["lastPageRead"],1);
            assert_eq!(val(&mut lab,json!({"kind":"library"}),&stop)["nodes"][0]["id"],manga_id);
            assert!(lab.transport.host.is_none(),"restart native Home/library without JVM");
            assert_eq!(val(&mut lab,json!({"kind":"stores"}),&stop)["totalCount"],1);
            assert_eq!(val(&mut lab,json!({"kind":"extensions","offset":0,"query":"Owned Repo Fixture"}),&stop)["totalCount"],1);
            assert!(lab.transport.host.is_none(),"repository metadata persists without JVM");
            assert!(lab.execute(action(json!({"kind":"page","chapterId":chapter_id,"index":1})),&stop).is_err());
            assert!(lab.transport.host.is_none(),"stale page request cannot start JVM");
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
            lab.shutdown();assert!(lab.transport.host.is_none());
        }
        println!("NATIVE_V2_ACTUAL_STATE_RESTART_OK exact source, cover, raw pages, progress, reopened SQLite same id/manifest, no Home JVM");
    }
    #[test]
    #[ignore="requires exact private pruned signed fixture, genuine standard account, disposable profile"]
    fn actual_native_contained_download_local_offline_restart(){
        let profile=profile_path().expect("explicit test fixture profile");
        let stop=AtomicBool::new(false);
        let (manga_id,chapter_id,local_id,local_chapter);
        let page1="821681a67aa35c2ac705600e3ec055e35f619d138742e1194fc862a2e40635ac";
        {
            let mut lab=NativeHostLab::open(&profile).unwrap();
            lab.tick(&stop);assert!(lab.transport.host.is_none(),"empty recovery is native only");
            let cat=val(&mut lab,json!({"kind":"catalogue","source":SOURCE,"page":1,"mode":"popular"}),&stop);
            manga_id=cat["mangas"][0]["id"].as_i64().unwrap() as i32;
            let detail=val(&mut lab,json!({"kind":"manga","id":manga_id}),&stop);
            chapter_id=detail["chapters"][0]["id"].as_i64().unwrap() as i32;
            val(&mut lab,json!({"kind":"set-library","id":manga_id,"inLibrary":true}),&stop);
            let session=val(&mut lab,json!({"kind":"chapter","id":chapter_id}),&stop);
            let token=session["session"].as_str().unwrap();
            val(&mut lab,json!({"kind":"enqueue-downloads","ids":[chapter_id]}),&stop);
            // Manifest + actual verified page; same native host remains alive
            // and the independent acquisition never replaces the open session.
            lab.tick(&stop);lab.tick(&stop);
            let status=val(&mut lab,json!({"kind":"download-status"}),&stop);
            assert_eq!(status["queue"][0]["progress"].as_f64(),Some(1.0/3.0));
            assert_eq!(lab.session.as_ref().unwrap().token,token);
            val(&mut lab,json!({"kind":"pause-downloads"}),&stop);lab.tick(&stop);
            assert!(!lab.has_download_work());
            let paused=val(&mut lab,json!({"kind":"download-status"}),&stop);
            assert_eq!(paused["queue"][0]["progress"].as_f64(),Some(1.0/3.0));
            val(&mut lab,json!({"kind":"resume-downloads"}),&stop);
            for _ in 0..12{if !lab.has_download_work(){break}lab.tick(&stop)}
            assert!(!lab.has_download_work()&&lab.state.has_completed_archive(chapter_id).unwrap());
            assert_eq!(lab.session.as_ref().unwrap().token,token);
            val(&mut lab,json!({"kind":"close-chapter","chapterId":chapter_id,"session":token}),&stop);
            lab.shutdown();assert!(lab.transport.host.is_none());
            let opened=val(&mut lab,json!({"kind":"chapter","id":chapter_id}),&stop);
            assert_eq!(opened["pageCount"],3);
            assert!(lab.transport.host.is_none(),"completed remote chapter opens without JVM");
            match lab.execute(action(json!({"kind":"page","chapterId":chapter_id,"index":1})),&stop).unwrap(){
                LabResponse::Page{image,delivery}=>{assert_eq!(digest(&image.bytes),page1);lab.record_delivered(delivery).unwrap();},
                _=>panic!("verified offline image required")
            }
            let token=opened["session"].as_str().unwrap();
            val(&mut lab,json!({"kind":"progress","chapterId":chapter_id,"session":token,"index":1,"finished":false}),&stop);
            val(&mut lab,json!({"kind":"close-chapter","chapterId":chapter_id,"session":token}),&stop);
            // Authored image bytes from exact validated fixture receipt. This
            // test uses a native-owned fixture path, never a renderer path.
            let archive=profile.join("Authored local fixture.cbz");
            let f=OpenOptions::new().create_new(true).write(true).open(&archive).unwrap();
            let mut writer=zip::ZipWriter::new(f);
            for index in 0..3{
                writer.start_file(format!("page{index}.png"),zip::write::SimpleFileOptions::default()).unwrap();
                writer.write_all(&lab.state.offline_page(&lab.downloads,chapter_id,index).unwrap()).unwrap();
            }
            writer.finish().unwrap();
            let review=lab.review_local(&archive,&stop).unwrap();
            assert_eq!(review["pageCount"],3);
            let review_id=review["reviewId"].as_str().unwrap().to_owned();
            assert!(lab.apply_local("00000000000000000000000000000000".into(),&stop,|_|panic!("wrong review cannot prompt")).is_err());
            assert_eq!(lab.cancel_local(review_id).unwrap()["cancelled"],true);
            let review=lab.review_local(&archive,&stop).unwrap();
            let applied=lab.apply_local(review["reviewId"].as_str().unwrap().into(),&stop,|_|true).unwrap();
            local_id=applied["mangaId"].as_i64().unwrap() as i32;
            let local=val(&mut lab,json!({"kind":"manga","id":local_id}),&stop);
            local_chapter=local["chapters"][0]["id"].as_i64().unwrap() as i32;
            let catalogue=val(&mut lab,json!({"kind":"catalogue","source":"0","page":1,"mode":"popular"}),&stop);
            assert!(catalogue["mangas"].as_array().unwrap().iter().any(|m|m["id"]==local_id));
            assert!(lab.transport.host.is_none(),"local catalogue and import cannot wake host");
            let opened=val(&mut lab,json!({"kind":"chapter","id":local_chapter}),&stop);
            let token=opened["session"].as_str().unwrap();
            match lab.execute(action(json!({"kind":"page","chapterId":local_chapter,"index":1})),&stop).unwrap(){
                LabResponse::Page{image,delivery}=>{assert_eq!(digest(&image.bytes),page1);lab.record_delivered(delivery).unwrap();},
                _=>panic!("verified local image required")
            }
            val(&mut lab,json!({"kind":"progress","chapterId":local_chapter,"session":token,"index":1,"finished":false}),&stop);
            val(&mut lab,json!({"kind":"close-chapter","chapterId":local_chapter,"session":token}),&stop);
            assert!(lab.transport.host.is_none(),"local CBZ open and progress cannot wake host");
        }
        {
            let mut lab=NativeHostLab::open(&profile).unwrap();
            lab.tick(&stop);
            for id in [chapter_id,local_chapter]{
                let opened=val(&mut lab,json!({"kind":"chapter","id":id}),&stop);
                assert_eq!(opened["lastPageRead"],1);
                match lab.execute(action(json!({"kind":"page","chapterId":id,"index":1})),&stop).unwrap(){
                    LabResponse::Page{image,delivery}=>{assert_eq!(digest(&image.bytes),page1);lab.record_delivered(delivery).unwrap();},
                    _=>panic!("verified resumed offline image required")
                }
                val(&mut lab,json!({"kind":"close-chapter","chapterId":id,"session":opened["session"]}),&stop);
            }
            assert!(lab.transport.host.is_none(),"completed remote and local resume after restart never wake host");
            // A damaged known native receipt must never become an automatic
            // source fetch on a second click. Only explicit Retry clears it.
            let prefix=format!("chapter-{chapter_id}-");
            let files=fs::read_dir(&lab.downloads).unwrap().map(|e|e.unwrap().path())
                .filter(|p|p.file_name().and_then(|n|n.to_str()).is_some_and(|n|n.starts_with(&prefix)&&n.ends_with(".cbz")))
                .collect::<Vec<_>>();
            assert_eq!(files.len(),1);fs::write(&files[0],b"fixture damage").unwrap();
            assert!(lab.execute(action(json!({"kind":"chapter","id":chapter_id})),&stop).is_err());
            assert!(lab.state.has_archive_receipt(chapter_id).unwrap()&&!lab.state.has_completed_archive(chapter_id).unwrap());
            assert!(lab.execute(action(json!({"kind":"chapter","id":chapter_id})),&stop).is_err());
            assert!(lab.transport.host.is_none(),"damaged receipt never silently wakes source");
            val(&mut lab,json!({"kind":"retry-downloads","ids":[chapter_id]}),&stop);
            assert!(!lab.state.has_archive_receipt(chapter_id).unwrap());

        }
        println!("NATIVE_CONTAINED_DOWNLOAD_LOCAL_OFFLINE_RESTART_OK");
    }

}
