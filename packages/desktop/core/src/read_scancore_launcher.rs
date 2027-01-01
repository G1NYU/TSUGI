//! Separate dormant Scancore runtime/source launcher. No production runtime
//! constructor, activation, host selection, or factory admission mint.
//! Reuse native held bundle/source/Job/pipe C++ authority, not a second
//! sandbox or a caller-selected command line. The final source-built V2
//! manifest pin must be reviewed before a real factory can mint.
use super::{RegistryExpected,Result,INVALID,scancore_declared_base};
use sha2::{Digest,Sha256};

/// Stable exact selected-source profile domain. Mango's existing source_scope
/// remains untouched. This new role requires current signed package/JAR and
/// selected language/home; a changed approved source base gets new state.
fn scope_digest(runtime:[u8;32],repo:&str,package:&str,signer:[u8;32],jar:[u8;32],
    source:i64,language:&str,home:&str)->Result<[u8;32]>{
    if runtime==[0;32]||signer==[0;32]||jar==[0;32]||source==0||repo.is_empty()||package.is_empty()
        ||repo.len()>2048||package.len()>256||repo.chars().chain(package.chars()).any(char::is_control)
        ||language.is_empty()||language.len()>32||!language.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'){return Err(INVALID)}
    let base=scancore_declared_base(home).map_err(|_|INVALID)?;
    let source=source.to_string();
    let mut h=Sha256::new();h.update(b"TSUGI.native.reader.scancore.source.stage.v1");
    // All parts typed and length-prefixed. The validated canonical origin and
    // path are included exactly; no cross-engine, language or base alias.
    let origin=&base.0;let path=&base.1;
    for part in [b"scancore-tsugi-v2".as_slice(),runtime.as_slice(),repo.as_bytes(),package.as_bytes(),
        signer.as_slice(),jar.as_slice(),source.as_bytes(),language.as_bytes(),origin.as_bytes(),path.as_bytes()]{
        h.update((part.len() as u64).to_be_bytes());h.update(part);
    }
    Ok(h.finalize().into())
}
fn source_scope(runtime:[u8;32],registry:&RegistryExpected)->Result<[u8;32]>{
    registry.validate()?;
    let (language,home)=registry.sources.get(&registry.source.to_string()).ok_or(INVALID)?;
    scope_digest(runtime,&registry.repo,&registry.package,registry.signer,registry.jar_sha,registry.source,language,home)
}

#[cfg(all(windows,feature="native-reader"))]
mod windows{
    use super::*;
    use super::super::{RuntimeManifest,MAX_MANIFEST};
    use crate::{read_native_host_runtime::generation_name,
        read_native_host_transport::{ChildControl,UNREAPED},
        read_native_state::registry::artifact::production::ScancoreRegistryProof};
    use std::{ffi::{c_void,CString,OsStr,OsString},fs::File,
        os::windows::{ffi::{OsStrExt,OsStringExt},io::{AsRawHandle,FromRawHandle}},
        path::{Path,PathBuf},ptr::NonNull,rc::Rc,sync::atomic::{AtomicBool,Ordering}};
    #[repr(C)]
    struct CEntry{relative:*const u16,size:u64,sha:*const std::ffi::c_char}
    unsafe extern "C"{
        fn tsugi_reader_scancore_runtime_prepare(package_root:*const u16,owned_root:*const u16,manifest_sha:*const std::ffi::c_char,
            entries:*const CEntry,count:usize,paths:*const *const u16,path_count:usize)->*mut c_void;
        fn tsugi_reader_scancore_runtime_verify(value:*mut c_void)->i32;
        fn tsugi_reader_scancore_runtime_free(value:*mut c_void);
        fn tsugi_reader_scancore_source_child(runtime:*mut c_void,root:*const u16,jar:*const u16,borrowed:*mut c_void,
            sha:*const std::ffi::c_char,size:u64,scope:*const std::ffi::c_char,runtime_sha:*const std::ffi::c_char,
            staged:*mut u16,staged_cap:usize,input:*mut *mut c_void,output:*mut *mut c_void,errors:*mut *mut c_void)->*mut c_void;
        fn tsugi_reader_scancore_source_alive(value:*mut c_void)->i32;
        fn tsugi_reader_scancore_source_cancel(value:*mut c_void)->i32;
        fn tsugi_reader_scancore_source_close(value:*mut c_void,wait:u32)->i32;
        #[cfg(all(test,feature="native-reader-contained-fixture"))]
        fn tsugi_reader_scancore_fixture_no_loopback(value:*mut c_void)->i32;
        fn tsugi_reader_scancore_source_free(value:*mut c_void);
    }
    const MAX_PATH:usize=260;
    fn wide(s:&OsStr)->Result<Vec<u16>>{
        let mut v=s.encode_wide().collect::<Vec<_>>();
        if v.is_empty()||v.contains(&0){return Err(INVALID)}v.push(0);Ok(v)
    }
    fn hex(bytes:&[u8])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
    // Distinct opaque type from old Mango TrustedRuntime. Private fields;
    // no production constructor and no call site in the actor.
    struct HeldScancoreRuntime{
        native:NonNull<c_void>,manifest_sha:[u8;32],
        sources_root:PathBuf,_manifest:RuntimeManifest,
    }
    impl HeldScancoreRuntime{
        fn verify_retained(&self)->Result<()>{
            if unsafe{tsugi_reader_scancore_runtime_verify(self.native.as_ptr())}==1{Ok(())}else{Err(INVALID)}
        }
        // Only a test may prepare the independently pinned exact runtime;
        // it must stage the byte-identical single manifest.json role. Not
        // invoked by any production code or automatically by a unit test.
        #[cfg(test)]
        fn prepare_authored(package_root:&Path,owned_root:&Path,sources_root:&Path,pin:[u8;32])->Result<Rc<Self>>{
            use std::{fs::OpenOptions,io::Read,os::windows::fs::{OpenOptionsExt,MetadataExt}};
            if !package_root.is_absolute()||!owned_root.is_absolute()||!sources_root.is_absolute()
                ||package_root.file_name()!=Some(OsStr::new("reader-scancore-runtime"))
                ||owned_root.file_name()!=Some(OsStr::new("reader-scancore-runtime"))
                ||sources_root.file_name()!=Some(OsStr::new("reader-scancore-sources"))
                ||owned_root.parent()!=sources_root.parent(){return Err(INVALID)}
            let mut f=OpenOptions::new().read(true).share_mode(1).custom_flags(0x00200000)
                .open(package_root.join("manifest.json")).map_err(|_|INVALID)?;
            let info=f.metadata().map_err(|_|INVALID)?;
            if !info.is_file()||info.file_attributes()&0x400!=0||info.len()>MAX_MANIFEST as u64{return Err(INVALID)}
            let mut bytes=Vec::new();(&mut f).take(MAX_MANIFEST as u64+1).read_to_end(&mut bytes).map_err(|_|INVALID)?;
            if bytes.len() as u64!=info.len(){return Err(INVALID)}
            let manifest=RuntimeManifest::parse(&bytes,pin)?;
            let package=wide(package_root.as_os_str())?;let root=wide(owned_root.as_os_str())?;
            let sha=CString::new(hex(&pin)).map_err(|_|INVALID)?;
            let mut paths=Vec::with_capacity(manifest.files.len()+1);let mut hashes=Vec::with_capacity(manifest.files.len()+1);
            for row in &manifest.files{paths.push(wide(OsStr::new(&row.path))?);hashes.push(CString::new(row.sha256.as_str()).map_err(|_|INVALID)?);}
            paths.push(wide(OsStr::new("manifest.json"))?);hashes.push(sha.clone());
            let mut entries:Vec<_>=manifest.files.iter().enumerate().map(|(i,a)|CEntry{
                relative:paths[i].as_ptr(),size:a.bytes,sha:hashes[i].as_ptr()}).collect();
            let i=manifest.files.len();entries.push(CEntry{relative:paths[i].as_ptr(),size:bytes.len() as u64,sha:hashes[i].as_ptr()});
            let cp=manifest.classpath.iter().map(|p|wide(OsStr::new(p))).collect::<Result<Vec<_>>>()?;
            let pointers:Vec<_>=cp.iter().map(|p|p.as_ptr()).collect();
            // The C++ role pins exact inventory/ACL and copies owned generation.
            let native=NonNull::new(unsafe{tsugi_reader_scancore_runtime_prepare(package.as_ptr(),root.as_ptr(),sha.as_ptr(),
                entries.as_ptr(),entries.len(),pointers.as_ptr(),pointers.len())}).ok_or(INVALID)?;
            let held=Rc::new(Self{native,manifest_sha:pin,sources_root:sources_root.to_owned(),_manifest:manifest});
            held.verify_retained()?;Ok(held)
        }
        // Private pending launch only. No ScancoreRuntimeAdmission is minted,
        // no protocol commands sent, no actor receives this owner.
        fn launch(self:Rc<Self>,proof:&ScancoreRegistryProof<'_>,stop:&AtomicBool)->Result<PendingScancoreChild>{
            let registry=RegistryExpected::from_registry(proof)?;
            self.launch_registry(registry,proof.launch().jar_path(),stop)
        }
        // Private sealed input path shared with the authored-only fixture.
        // No production constructor or renderer-provided proof.
        fn launch_registry(self:Rc<Self>,registry:RegistryExpected,jar:&Path,stop:&AtomicBool)->Result<PendingScancoreChild>{
            if stop.load(Ordering::Acquire){return Err(INVALID)}
            self.verify_retained()?;
            let scope=source_scope(self.manifest_sha,&registry)?;
            let sha=CString::new(hex(&registry.jar_sha)).map_err(|_|INVALID)?;
            let scope_c=CString::new(hex(&scope)).map_err(|_|INVALID)?;
            let runtime_sha=CString::new(hex(&self.manifest_sha)).map_err(|_|INVALID)?;
            let expected=self.sources_root.join(generation_name(&scope)).join(format!("{}.jar",hex(&registry.jar_sha)));
            if !jar.is_absolute()||jar.as_os_str().encode_wide().count()>=MAX_PATH||expected.as_os_str().encode_wide().count()>=MAX_PATH
                ||expected.parent().is_none_or(|p|p.as_os_str().encode_wide().count()>=MAX_PATH-12){return Err(INVALID)}
            let root=wide(self.sources_root.as_os_str())?;let jar=wide(jar.as_os_str())?;
            let mut stage=[0u16;MAX_PATH];
            let(mut input,mut output,mut errors)=(std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null_mut());
            // Exact held registry FileId is verified independently by the
            // C++ source holder, which copies/holds only digest-named stage.
            let value=NonNull::new(unsafe{tsugi_reader_scancore_source_child(self.native.as_ptr(),root.as_ptr(),jar.as_ptr(),
                registry.jar.as_raw_handle(),sha.as_ptr(),registry.jar_size,scope_c.as_ptr(),runtime_sha.as_ptr(),stage.as_mut_ptr(),stage.len(),
                &mut input,&mut output,&mut errors)}).ok_or(UNREAPED)?;
            let child=ScancoreChild{value,_runtime:self};
            let valid=|h:*mut c_void|!h.is_null()&&h as isize != -1;
            if [input,output,errors].iter().any(|h|!valid(*h))||input==output||input==errors||output==errors{
                let mut unique=std::collections::BTreeSet::new();
                for h in [input,output,errors]{if valid(h)&&unique.insert(h as usize){drop(unsafe{File::from_raw_handle(h)})}}
                return Err(if child.cancel(){INVALID}else{UNREAPED})
            }
            let pipes=TransferredPipes{input:unsafe{File::from_raw_handle(input)},output:unsafe{File::from_raw_handle(output)},errors:unsafe{File::from_raw_handle(errors)}};
            let valid_stage=stage.iter().position(|v|*v==0).filter(|n|*n>0&&stage[*n..].iter().all(|v|*v==0))
                .map(|n|PathBuf::from(OsString::from_wide(&stage[..n])));
            if valid_stage.as_ref()!=Some(&expected)||stop.load(Ordering::Acquire)||!child.alive(){
                return Err(if child.cancel(){INVALID}else{UNREAPED})
            }
            Ok(PendingScancoreChild{child,pipes,staged_jar:expected,registry})
        }
    }
    impl Drop for HeldScancoreRuntime{fn drop(&mut self){unsafe{tsugi_reader_scancore_runtime_free(self.native.as_ptr())}}}
    struct ScancoreChild{value:NonNull<c_void>,_runtime:Rc<HeldScancoreRuntime>}
    #[cfg(all(test,feature="native-reader-contained-fixture"))]
    impl ScancoreChild{fn fixture_no_loopback_exemption(&self)->bool{unsafe{tsugi_reader_scancore_fixture_no_loopback(self.value.as_ptr())==1}}}
    impl ChildControl for ScancoreChild{
        fn alive(&self)->bool{unsafe{tsugi_reader_scancore_source_alive(self.value.as_ptr())==1}}
        fn cancel(&self)->bool{unsafe{tsugi_reader_scancore_source_cancel(self.value.as_ptr())==1}}
        fn close(&self)->bool{unsafe{tsugi_reader_scancore_source_close(self.value.as_ptr(),2000)==1}}
    }
    impl Drop for ScancoreChild{fn drop(&mut self){unsafe{tsugi_reader_scancore_source_free(self.value.as_ptr())}}}
    struct TransferredPipes{input:File,output:File,errors:File}
    /// The future bounded owner must feed these exact pipes to the global
    /// sequence relay from hello onward and confirm cleanup before switch.
    /// No generic Mango host witness; no factory admission or renderer access.
    struct PendingScancoreChild{child:ScancoreChild,pipes:TransferredPipes,staged_jar:PathBuf,registry:RegistryExpected}
    #[cfg(all(test,feature="native-reader-contained-fixture"))]
    mod authored_launch_fixture{use super::*;include!("read_scancore_native_launcher_fixture.rs");}
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn scancore_launcher_scope_exact_runtime_source_language_and_base(){
        let base=|runtime,repo,package,signer,jar,source,lang,home|scope_digest(runtime,repo,package,signer,jar,source,lang,home);
        let same=base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"en","https://fixture.example.com").unwrap();
        assert_eq!(same,base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"en","https://fixture.example.com/").unwrap());
        assert_eq!(same.iter().map(|b|format!("{b:02x}")).collect::<String>(),"2ae6c7e933730117f7b17c9ac796caa6e2e7071246c4084f87655006b5255a39");
        for v in [
            base([4;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"en","https://fixture.example.com"),
            base([1;32],"https://different.example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"en","https://fixture.example.com"),
            base([1;32],"https://example.com/index.pb","com.tsugi.other",[2;32],[3;32],42,"en","https://fixture.example.com"),
            base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[4;32],[3;32],42,"en","https://fixture.example.com"),
            base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[4;32],42,"en","https://fixture.example.com"),
            base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],43,"en","https://fixture.example.com"),
            base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"fr","https://fixture.example.com"),
            base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"en","https://fixture.example.com/other"),
        ]{assert_ne!(same,v.unwrap())}
        assert!(base([0;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"en","https://fixture.example.com").is_err());
        assert!(base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],0,"en","https://fixture.example.com").is_err());
        assert!(base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"","https://fixture.example.com").is_err());
        assert!(base([1;32],"https://example.com/index.pb","com.tsugi.fixture",[2;32],[3;32],42,"en","https://127.0.0.1").is_err());
    }
}
