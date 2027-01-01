
/*! Native-owned public-runtime and source launcher. All source execution
requires a sealed native registry proof; no production activation by default. */
#[path="read_native_host_runtime_manifest.rs"]
mod manifest;
#[cfg(feature="native-reader")]
#[path="read_native_host_policy_catalog.rs"]
mod policy_catalog;
#[cfg(feature="native-reader")]
pub(crate) use policy_catalog::NativePolicyCatalog;
use manifest::RuntimeManifest;
use std::{ffi::{c_void,CString,OsStr},fs::OpenOptions,io::Read,
    os::windows::{ffi::OsStrExt,fs::{OpenOptionsExt,MetadataExt}},
    path::{Path,PathBuf},ptr::NonNull};
use sha2::{Digest,Sha256};
const INVALID:&str="Reader runtime failed integrity validation.";
const PATH_LIMIT:&str="Reader profile path is too long for this Windows build. Choose a shorter profile path.";

#[repr(C)]
struct CEntry{relative:*const u16,size:u64,sha:*const std::ffi::c_char}
unsafe extern "C"{
    fn tsugi_reader_shared_runtime_prepare(package_root:*const u16,owned_root:*const u16,manifest_sha:*const std::ffi::c_char,entries:*const CEntry,count:usize)->*mut c_void;
    fn tsugi_reader_shared_runtime_verify(value:*mut c_void)->i32;
    fn tsugi_reader_shared_runtime_free(value:*mut c_void);
}
fn wide(s:&OsStr)->Result<Vec<u16>,&'static str>{
    let mut out:Vec<u16>=s.encode_wide().collect();
    if out.is_empty()||out.contains(&0){return Err(INVALID)}
    out.push(0);Ok(out)
}
pub(crate) fn generation_name(digest:&[u8])->String{
    let mut out=String::from("g-");let mut acc=0u32;let mut bits=0;
    for &byte in digest{
        acc=(acc<<8)|u32::from(byte);bits+=8;
        while bits>=5{bits-=5;out.push(b"abcdefghijklmnopqrstuvwxyz234567"[((acc>>bits)&31) as usize] as char);}
    }
    if bits!=0{out.push(b"abcdefghijklmnopqrstuvwxyz234567"[((acc<<(5-bits))&31) as usize] as char)}
    out
}
pub(crate) struct TrustedRuntime{
    native:NonNull<c_void>,
    manifest:RuntimeManifest,
    root:PathBuf,
    verifier_java:PathBuf,
    verifier_classpath:PathBuf,
    digest:String,
    #[cfg(feature="native-reader")]
    catalog:Option<std::rc::Rc<NativePolicyCatalog>>,
}
impl TrustedRuntime{
    // Native actor passes only its actual installed public runtime root and
    // a CurrentUser-created owner-only reader-runtime directory. The native
    // persistent publisher creates one exact shared generation; no renderer
    // path, untrusted runtime override or publisher JAR.
    pub(crate) fn open_or_prepare(package_root:&Path,owned_root:&Path)->Result<Self,&'static str>{
        if !package_root.is_absolute()||!owned_root.is_absolute(){return Err(INVALID)}
        #[cfg(feature="native-reader")]
        let catalog=NativePolicyCatalog::load(&package_root.parent().ok_or(INVALID)?.join("reader-policies"))?.map(std::rc::Rc::new);
        let mut f=OpenOptions::new().read(true).share_mode(1).custom_flags(0x00200000)
            .open(package_root.join("manifest.json")).map_err(|_|INVALID)?;
        let metadata=f.metadata().map_err(|_|INVALID)?;
        if !metadata.is_file()||metadata.file_attributes()&0x400!=0||metadata.len()>1024*1024{return Err(INVALID)}
        let mut bytes=Vec::new();(&mut f).take(1024*1024+1).read_to_end(&mut bytes).map_err(|_|INVALID)?;
        if bytes.len() as u64!=metadata.len(){return Err(INVALID)}
        let manifest=RuntimeManifest::from_release_bytes(&bytes)?;
        let hash=Sha256::digest(&bytes);
        let digest=format!("{:x}",hash);
        let root=owned_root.join(generation_name(&hash));
        for p in manifest.files.iter().map(|a|a.path.as_str()).chain(std::iter::once("manifest.json")){
            let dest=root.join(p);let from=package_root.join(p);
            if dest.as_os_str().encode_wide().count()>=260||from.as_os_str().encode_wide().count()>=260||dest.parent().is_none_or(|x|x.as_os_str().encode_wide().count()>=248){return Err(PATH_LIMIT)}
        }
        let package_w=wide(package_root.as_os_str())?;
        let root_w=wide(owned_root.as_os_str())?;
        let sha=CString::new(digest.as_str()).map_err(|_|INVALID)?;
        let mut paths=Vec::with_capacity(manifest.files.len()+1);
        let mut hashes=Vec::with_capacity(manifest.files.len()+1);
        for a in &manifest.files{
            paths.push(wide(OsStr::new(&a.path))?);
            hashes.push(CString::new(a.sha256.as_str()).map_err(|_|INVALID)?);
        }
        paths.push(wide(OsStr::new("manifest.json"))?);
        hashes.push(CString::new(digest.as_str()).map_err(|_|INVALID)?);
        let mut entries:Vec<_>=manifest.files.iter().enumerate().map(|(i,a)|CEntry{
            relative:paths[i].as_ptr(),size:a.bytes,sha:hashes[i].as_ptr()}).collect();
        let i=manifest.files.len();
        entries.push(CEntry{relative:paths[i].as_ptr(),size:bytes.len() as u64,sha:hashes[i].as_ptr()});
        let native=NonNull::new(unsafe{tsugi_reader_shared_runtime_prepare(package_w.as_ptr(),root_w.as_ptr(),sha.as_ptr(),entries.as_ptr(),entries.len())}).ok_or(INVALID)?;
        let verifier_java=root.join("jre/bin/java.exe");
        let verifier_classpath=root.join(manifest.verifier_classpath());
        Ok(Self{native,manifest,root,verifier_java,verifier_classpath,digest,#[cfg(feature="native-reader")]catalog})
    }

    // Actual source launcher uses the same held runtime and bounded Work pipe.
    // The NativeLaunchProof is sealed by native registry consent/activation.
    #[cfg(feature="native-reader")]
    pub(crate) fn has_reviewed_package_sources(&self,package:&str,code:i64,ids:&std::collections::BTreeSet<String>)->bool{
        self.catalog.as_ref().is_some_and(|c|c.has_reviewed_package_sources(package,code,ids))
    }
    #[cfg(feature="native-reader")]
    pub(crate) fn catalog(&self)->Option<&NativePolicyCatalog>{self.catalog.as_deref()}
    #[cfg(feature="native-reader")]
    pub(crate) fn launch_source(self:std::rc::Rc<Self>,proof:&crate::read_native_state::registry::artifact::production::NativeLaunchProof<'_>,
       owned_sources:&Path,stop:&std::sync::atomic::AtomicBool)->Result<(Option<NativeContainedHost>,ContainedFactoryWitness),&'static str>{
        launch_native_source(self,proof,owned_sources,stop)
    }
    pub(crate) fn verify_retained(&self)->Result<(),&'static str>{
        if unsafe{tsugi_reader_shared_runtime_verify(self.native.as_ptr())}==1{Ok(())}else{Err(INVALID)}
    }
    pub(crate) fn passive_verifier_java(&self)->&Path{&self.verifier_java}
    pub(crate) fn passive_verifier_classpath(&self)->&Path{&self.verifier_classpath}
    pub(crate) fn manifest_sha256(&self)->&str{&self.digest}
    pub(crate) fn agent_jar(&self)->PathBuf{self.root.join(self.manifest.agent_jar())}
    pub(crate) fn classpath(&self)->impl Iterator<Item=PathBuf>+'_{
        self.manifest.classpath.iter().map(|p|self.root.join(p))
    }
}
impl Drop for TrustedRuntime{
    fn drop(&mut self){unsafe{tsugi_reader_shared_runtime_free(self.native.as_ptr())}}
}
#[cfg(test)]
mod tests{
    #[test]fn generation_exact_full_digest(){
        let bytes=[0u8;32];assert_eq!(super::generation_name(&bytes),format!("g-{}", "a".repeat(52)));
        let mut last=bytes;last[31]=1;assert_ne!(super::generation_name(&last),super::generation_name(&bytes));
        assert_eq!(super::generation_name(&last).len(),54);
    }
}

#[cfg(feature="native-reader")]
mod native_source {
use super::*;
use crate::{read_native_state::registry::artifact::production::NativeLaunchProof,
    read_native_host_transport::{ChildControl,PipeHost,Op,UNREAPED,broker_lab::BrokerPlan}};
use serde_json::{json,Value};
use std::{collections::BTreeSet,fs::File,os::windows::io::{AsRawHandle,FromRawHandle},
    rc::{Rc,Weak},sync::atomic::{AtomicBool,AtomicU64,Ordering},time::Duration};

unsafe extern "C"{
    fn tsugi_reader_same_held_file(a:*mut c_void,b:*mut c_void)->i32;
    fn tsugi_reader_native_source_child(runtime:*mut c_void,root:*const u16,jar:*const u16,borrowed:*mut c_void,
        sha:*const std::ffi::c_char,size:u64,scope:*const std::ffi::c_char,classpath:*const *const u16,count:usize,
        input:*mut *mut c_void,output:*mut *mut c_void,errors:*mut *mut c_void)->*mut c_void;
    fn tsugi_reader_native_source_alive(value:*mut c_void)->i32;
    fn tsugi_reader_native_source_cancel(value:*mut c_void)->i32;
    fn tsugi_reader_native_source_close(value:*mut c_void,wait:u32)->i32;
    fn tsugi_reader_native_source_free(value:*mut c_void);
}
struct SourceProcess{
    value:NonNull<c_void>,
    _runtime:Rc<TrustedRuntime>,
}
impl Drop for SourceProcess{fn drop(&mut self){unsafe{tsugi_reader_native_source_free(self.value.as_ptr())}}}
impl SourceProcess{
    fn alive(&self)->bool{unsafe{tsugi_reader_native_source_alive(self.value.as_ptr())==1}}
}
struct OwnedChild(Rc<SourceProcess>);
impl ChildControl for OwnedChild{
    fn alive(&self)->bool{self.0.alive()}
    fn cancel(&self)->bool{unsafe{tsugi_reader_native_source_cancel(self.0.value.as_ptr())==1}}
    fn close(&self)->bool{unsafe{tsugi_reader_native_source_close(self.0.value.as_ptr(),2000)==1}}
}
// Installation must finish actual clean EOF/Job0; already-active restart
// proves the same live owned child being used to read, not a second JVM.
enum ProcessWitness{ClosedAdmission,Live(Weak<SourceProcess>)}
pub(crate) struct ContainedFactoryWitness{
    generation:String,package:String,signer:String,sha:String,size:usize,version:String,code:i64,
    entrypoint:String,source_ids:BTreeSet<String>,requested_source:Option<String>,
    jar_path:PathBuf,jar:File,runtime_sha:String,process:ProcessWitness,
}
impl ContainedFactoryWitness{
    pub(crate) fn launch_generation(&self)->&str{&self.generation}
    pub(crate) fn package(&self)->&str{&self.package}
    pub(crate) fn signer_sha(&self)->&str{&self.signer}
    pub(crate) fn jar_sha(&self)->&str{&self.sha}
    pub(crate) fn jar_size(&self)->usize{self.size}
    pub(crate) fn version_name(&self)->&str{&self.version}
    pub(crate) fn version_code(&self)->i64{self.code}
    pub(crate) fn entrypoint(&self)->&str{&self.entrypoint}
    pub(crate) fn source_ids(&self)->&BTreeSet<String>{&self.source_ids}
    pub(crate) fn requested_source(&self)->Option<&str>{self.requested_source.as_deref()}
    pub(crate) fn runtime_manifest_sha(&self)->&str{&self.runtime_sha}
    pub(crate) fn jar_path(&self)->&Path{&self.jar_path}
    pub(crate) fn is_closed_admission(&self)->bool{matches!(&self.process,ProcessWitness::ClosedAdmission)}
    pub(crate) fn matches_held_artifact(&self,other:&File)->Result<(),&'static str>{
        if unsafe{tsugi_reader_same_held_file(self.jar.as_raw_handle(),other.as_raw_handle())}==1{Ok(())}else{Err(INVALID)}
    }
    pub(crate) fn verify_process_witness(&self)->Result<(),&'static str>{
        match &self.process{
            ProcessWitness::ClosedAdmission if self.requested_source.is_none()=>Ok(()),
            ProcessWitness::Live(owned) if self.requested_source.is_some()=>
                if owned.upgrade().is_some_and(|p|p.alive()&&p._runtime.manifest_sha256()==self.runtime_sha){Ok(())}else{Err(INVALID)},
            _=>Err(INVALID),
        }
    }
}
pub(crate) struct NativeContainedHost{
    pipe:PipeHost<OwnedChild>,
    source:i64,
    launch_generation:String,
    jar_sha:String,
    broker_generation:u64,
    package_digest:[u8;32],
}
impl NativeContainedHost{
    pub(crate) fn source(&self)->i64{self.source}
    pub(crate) fn launch_generation(&self)->&str{&self.launch_generation}
    pub(crate) fn jar_sha(&self)->&str{&self.jar_sha}
    pub(crate) fn actor_binding(&self)->crate::read_source_broker::ActorBinding{
        crate::read_source_broker::ActorBinding{source:self.source,package_sha256:self.package_digest,generation:self.broker_generation}
    }
    pub(crate) fn request(&mut self,op:Op,payload:Vec<u8>,stop:&AtomicBool,broker:Option<BrokerPlan>)->Result<Vec<u8>,&'static str>{
        // Inventory is a one-time native admission operation; actor never
        // changes selected source or launches arbitrary host operations.
        if op==Op::Inventory{return Err(INVALID)}
        if matches!(op,Op::Catalogue|Op::Manga|Op::Chapter|Op::Page|Op::Cover|Op::ResolveImage)&&broker.is_none(){return Err(INVALID)}
        if broker.as_ref().is_some_and(|plan|!plan.matches_binding(&self.actor_binding())){return Err(INVALID)}
        self.pipe.request_scoped(op,self.source,payload,stop,Duration::from_secs(15),broker)
    }
    pub(crate) fn close(mut self)->Result<(),&'static str>{self.pipe.close_for_switch()}
}
static NEXT_BROKER_GENERATION:AtomicU64=AtomicU64::new(1);
pub(crate) fn next_broker_generation()->Result<u64,&'static str>{NEXT_BROKER_GENERATION.fetch_update(Ordering::AcqRel,Ordering::Acquire,|n|n.checked_add(1)).map_err(|_|INVALID)}
fn canonical_source(id:&str)->Option<i64>{
    let n=id.parse::<i64>().ok()?;if n!=0&&n.to_string()==id{Some(n)}else{None}
}
fn source_scope(proof:&NativeLaunchProof<'_>)->String{
    // Stable package/selected-source scope across process restart; ephemeral
    // factory admission uses its exact one-use native review generation.
    let mut h=Sha256::new();h.update(b"TSUGI.native.reader.source.stage.v1");
    for part in [proof.package(),proof.signer_sha(),proof.jar_sha(),
        proof.requested_source().unwrap_or("factory"),
        if proof.requested_source().is_none(){proof.launch_generation()}else{""}]{
        h.update((part.len() as u64).to_be_bytes());h.update(part.as_bytes());
    }
    format!("{:x}",h.finalize())
}
fn actual_inventory(bytes:&[u8],proof:&NativeLaunchProof<'_>)->Result<BTreeSet<String>,&'static str>{
    let v:Value=serde_json::from_slice(bytes).map_err(|_|INVALID)?;
    if v["launchGeneration"]!=proof.launch_generation()||v["package"]!=proof.package(){return Err(INVALID)}
    let rows=v["sources"].as_array().filter(|a|!a.is_empty()&&a.len()<=128).ok_or(INVALID)?;
    let mut ids=BTreeSet::new();
    for row in rows{
        let id=row["id"].as_str().filter(|id|canonical_source(id).is_some()).ok_or(INVALID)?;
        let name=row["name"].as_str().filter(|x|!x.is_empty()&&x.len()<=256&&!x.chars().any(char::is_control)).ok_or(INVALID)?;
        let lang=row["lang"].as_str().filter(|x|!x.is_empty()&&x.len()<=32&&!x.chars().any(char::is_control)).ok_or(INVALID)?;
        let _=(name,lang);
        if row["supportsLatest"].as_bool().is_none()||!ids.insert(id.to_owned()){return Err(INVALID)}
    }
    if &ids!=proof.source_ids(){return Err(INVALID)}Ok(ids)
}
pub(super) fn launch_native_source(runtime:Rc<TrustedRuntime>,proof:&NativeLaunchProof<'_>,owned_sources:&Path,
    stop:&AtomicBool)->Result<(Option<NativeContainedHost>,ContainedFactoryWitness),&'static str>{
    if stop.load(Ordering::Acquire)||proof.source_ids().is_empty()||proof.source_ids().len()>128||
        proof.source_ids().iter().any(|id|canonical_source(id).is_none())||
        proof.requested_source().is_some_and(|id|!proof.source_ids().contains(id)){return Err(INVALID)}
    runtime.verify_retained()?;
    let candidate=owned_sources.join(format!("g-{}", "a".repeat(52))).join(format!("{}.jar",proof.jar_sha()));
    if candidate.as_os_str().encode_wide().count()>=260||candidate.parent().is_none_or(|x|x.as_os_str().encode_wide().count()>=248)||proof.jar_path().as_os_str().encode_wide().count()>=260{return Err(PATH_LIMIT)}
    let root=wide(owned_sources.as_os_str())?;let jar=wide(proof.jar_path().as_os_str())?;
    let sha=CString::new(proof.jar_sha()).map_err(|_|INVALID)?;let scope=CString::new(source_scope(proof)).map_err(|_|INVALID)?;
    let cp=runtime.manifest.classpath.iter().map(|p|wide(OsStr::new(p))).collect::<Result<Vec<_>,_>>()?;
    let pointers=cp.iter().map(|p|p.as_ptr()).collect::<Vec<_>>();
    let (mut input,mut output,mut errors)=(std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null_mut());
    let identity=proof.jar_file().try_clone().map_err(|_|INVALID)?;
    let admission=serde_json::to_vec(&json!({"package":proof.package(),"versionCode":proof.version_code(),
        "versionName":proof.version_name(),"signerSha256":proof.signer_sha(),"entrypoint":proof.entrypoint(),
        "sourceIds":proof.source_ids(),"requestedSource":proof.requested_source(),"launchGeneration":proof.launch_generation()})).map_err(|_|INVALID)?;
    let value=NonNull::new(unsafe{tsugi_reader_native_source_child(runtime.native.as_ptr(),root.as_ptr(),jar.as_ptr(),
        proof.jar_file().as_raw_handle(),sha.as_ptr(),proof.jar_size() as u64,scope.as_ptr(),pointers.as_ptr(),pointers.len(),
        &mut input,&mut output,&mut errors)}).ok_or(UNREAPED)?;
    let owner=Rc::new(SourceProcess{value,_runtime:runtime.clone()});
    // Native ABI promises atomic exact three valid transfers. Fail closed if
    // either boundary disagrees; do not construct File from invalid handle.
    if [input,output,errors].iter().any(|p|p.is_null()||*p as isize == -1)||input==output||input==errors||output==errors{
        // Native guarantees valid handles on success; if broken ABI returns
        // duplicate/partial handles, close only unique valid transferred handles.
        let mut unique=BTreeSet::new();
        for p in [input,output,errors]{if !p.is_null()&&p as isize != -1&&unique.insert(p as usize){drop(unsafe{File::from_raw_handle(p)});}}
        let reaped=unsafe{tsugi_reader_native_source_cancel(owner.value.as_ptr())}==1;
        return Err(if reaped{INVALID}else{UNREAPED})
    }
    let input=unsafe{File::from_raw_handle(input)};let output=unsafe{File::from_raw_handle(output)};let errors=unsafe{File::from_raw_handle(errors)};
    let live=Rc::downgrade(&owner);
    let mut pipe=PipeHost::from_pipes(OwnedChild(owner),input,output,errors)?;
    let validation=pipe.request(Op::Inventory,0,admission,stop,Duration::from_secs(15)).and_then(|bytes|actual_inventory(&bytes,proof));
    let ids=match validation{
        Ok(ids) if !stop.load(Ordering::Acquire)=>ids,
        result=>{
            pipe.abort();
            if pipe.close_for_switch().is_err(){return Err(UNREAPED)}
            return Err(result.err().unwrap_or(INVALID))
        }
    };
    let (host,process)=if let Some(source)=proof.requested_source(){
        let n=canonical_source(source).ok_or(INVALID)?;
        let package_digest=super::policy_catalog::decode_digest(proof.jar_sha()).ok_or(INVALID)?;
        let broker_generation=next_broker_generation()?;
        (Some(NativeContainedHost{pipe,source:n,launch_generation:proof.launch_generation().to_owned(),jar_sha:proof.jar_sha().to_owned(),broker_generation,package_digest}),ProcessWitness::Live(live))
    }else{
        if let Err(e)=pipe.close_clean(){return Err(if pipe.close_for_switch().is_ok(){e}else{UNREAPED})}
        (None,ProcessWitness::ClosedAdmission)
    };
    let witness=ContainedFactoryWitness{generation:proof.launch_generation().to_owned(),package:proof.package().to_owned(),
        signer:proof.signer_sha().to_owned(),sha:proof.jar_sha().to_owned(),size:proof.jar_size(),version:proof.version_name().to_owned(),code:proof.version_code(),
        entrypoint:proof.entrypoint().to_owned(),source_ids:ids,requested_source:proof.requested_source().map(str::to_owned),
        jar_path:proof.jar_path().to_owned(),jar:identity,runtime_sha:runtime.manifest_sha256().to_owned(),process};
    witness.verify_process_witness()?;
    Ok((host,witness))
}
}
#[cfg(feature="native-reader")]
pub(crate) use native_source::{ContainedFactoryWitness,NativeContainedHost,next_broker_generation};
#[cfg(feature="native-reader")]
use native_source::launch_native_source;
