
/*! Native-owned public-runtime witness. Not linked until release thin bundle
and actual Windows cross-source tests are reviewed. No source launch or
publisher consent can be constructed here. */
#[path="read_native_host_runtime_manifest.rs"]
mod manifest;
use manifest::RuntimeManifest;
use std::{ffi::{c_void,CString,OsStr},fs::OpenOptions,io::Read,
    os::windows::{ffi::OsStrExt,fs::{OpenOptionsExt,MetadataExt}},
    path::{Path,PathBuf},ptr::NonNull};
use sha2::{Digest,Sha256};
const INVALID:&str="Reader runtime failed integrity validation.";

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
fn generation_name(digest:&[u8])->String{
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
}
impl TrustedRuntime{
    // Native actor passes only its actual installed public runtime root and
    // a CurrentUser-created owner-only reader-runtime directory. The native
    // persistent publisher creates one exact shared generation; no renderer
    // path, untrusted runtime override or publisher JAR.
    pub(crate) fn open_or_prepare(package_root:&Path,owned_root:&Path)->Result<Self,&'static str>{
        if !package_root.is_absolute()||!owned_root.is_absolute(){return Err(INVALID)}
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
        Ok(Self{native,manifest,root,verifier_java,verifier_classpath,digest})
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
