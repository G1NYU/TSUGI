//! Separate exact reviewed Scancore runtime/source launcher. One held native
//! bundle/source/Job/pipe C++ authority, not a second sandbox or a
//! caller-selected command line. A scope exists only for reviewed live pins.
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
    use super::super::{RuntimeManifest,MAX_MANIFEST,ObservedFactory,InventoryRow,verify_runtime_observation};
    use crate::{read_scancore_parent::{ScancoreRuntimeAdmission,relay::MediaRelay},read_source_broker::{ActorBinding,manifest::PolicyDescriptor},
        read_native_host_transport::{Op,PipeHost,broker_lab::BrokerPlan},read_runtime::private_storage::CurrentUser};
    use serde_json::Value;
    use std::time::Duration;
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
            Self::prepare_pinned(package_root,owned_root,sources_root,pin)
        }
        fn prepare_pinned(package_root:&Path,owned_root:&Path,sources_root:&Path,pin:[u8;32])->Result<Rc<Self>>{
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
    /// Build-owned exact live gate. Any different catalog, cover pin, source,
    /// signed inventory or held runtime fails closed. No renderer flag.
    pub(crate) struct ReviewedScancoreScope{runtime_sha:[u8;32],source_scope:[u8;32],registry_sha:[u8;32],policy_sha:[u8;32]}
    impl ReviewedScancoreScope{
        pub(crate) fn requires_source(source:&str)->bool{source=="279282683217001983"}
        pub(crate) fn requires_package(package:&str)->bool{package=="eu.kanade.tachiyomi.extension.all.peppercarrot"}
        pub(crate) fn for_source(source:&str)->Option<Self>{
            // Official exact PepperCarrot signed JAR, live native run
            // 53191562397 / artifact SHA256 8e0adcc23484cec1ebf28171638e22db8ca26e14fe25a33d5236a07f217ec749.
            // The independently reviewed product descriptor and cover are
            // separate build pins; the test-only broker is not a grant.
            const PEPPER_POLICY_SHA:&str="c1197321894399e4d4841276079438411db17ce627dd023cd9560f7db2f7afd6";
            const PEPPER_COVER_BYTES:&[u8]=include_bytes!("../../reader-policies/covers/ad925a7d72020473b65911046f2b4edd2028c596fb8999793b778d99f4309f4b.json");
            if source!="279282683217001983"||
                option_env!("TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256")!=Some("e2f88b2f73b29176fa6d94e145302f24df3891148043ebab18f037ea57532f9d")||
                hex(&Sha256::digest(PEPPER_COVER_BYTES))!="ad925a7d72020473b65911046f2b4edd2028c596fb8999793b778d99f4309f4b"{
                return None
            }
            let decode=super::super::digest;
            Some(Self{
                runtime_sha:decode("3c6622b028db43029da936639a1c7d76d1532ea88e0c227b66b04d5b53d0cef5").ok()?,
                source_scope:decode("2d5176b62f7707beb6a0eaaa27396028c29ffcb4ac1d87302a926d9fd0b46ece").ok()?,
                registry_sha:decode("8d747c31f5453821c9b0c37caf0d3eebaa55cadfb42b3dd9ada415d33efa5007").ok()?,
                policy_sha:decode(PEPPER_POLICY_SHA).ok()?,
            })
        }
        // Passive UI policy evidence, not an installed artifact or consent
        // witness. Actual launch still proves the full registry and held JAR.
        pub(crate) fn matches_descriptor(&self,d:&PolicyDescriptor)->bool{
            d.source()==279282683217001983&&d.package()=="eu.kanade.tachiyomi.extension.all.peppercarrot"&&
            d.version_code()==106002&&super::super::digest("2167649fd5fbbf6e881ab3504051bfccba940e13ab63332a410555f70fe572f4").is_ok_and(|sha|sha==d.package_sha256())&&
            d.catalog_digest()==self.policy_sha&&d.source_ids().len()==1&&d.source_ids().contains("279282683217001983")&&
            d.exact_static_scope()==Some(("en","/en/webcomic/ep01_Potion-of-Flight.html"))
        }
    }
    // Build-reviewed static identity excludes the ephemeral launch
    // generation but includes the entire signed source inventory. The actual
    // per-process registry comparison below still checks generation/FileId.
    fn canonical_registry_digest(mut value:Value)->Result<[u8;32]>{
        // The build pin is lexical-order canonical JSON even if a future
        // workspace dependency enables serde_json/preserve_order.
        value.sort_all_objects();
        let bytes=serde_json::to_vec(&value).map_err(|_|INVALID)?;
        Ok(Sha256::digest(bytes).into())
    }
    fn reviewed_registry_digest(r:&RegistryExpected)->Result<[u8;32]>{
        canonical_registry_digest(serde_json::json!({"repo":r.repo,"package":r.package,"signer":hex(&r.signer),
            "jarSha":hex(&r.jar_sha),"jarSize":r.jar_size,"version":r.version,"versionCode":r.code,"entrypoint":r.entrypoint,
            "source":r.source.to_string(),"sources":r.sources}))
    }
    #[cfg(test)]
    #[test]
    fn exact_live_registry_digest_is_order_independent(){
        let value=serde_json::json!({"repo":"https://github.com/keiyoushi/extensions/raw/repo/index.pb",
            "package":"eu.kanade.tachiyomi.extension.all.peppercarrot","signer":"9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2",
            "jarSha":"2167649fd5fbbf6e881ab3504051bfccba940e13ab63332a410555f70fe572f4","jarSize":194896,"version":"1.6.2",
            "versionCode":106002,"entrypoint":"keiyoushi.source.Generated","source":"279282683217001983",
            "sources":{"279282683217001983":["all","https://www.peppercarrot.com"]}});
        assert_eq!(hex(&canonical_registry_digest(value.clone()).unwrap()),"8d747c31f5453821c9b0c37caf0d3eebaa55cadfb42b3dd9ada415d33efa5007");
        let mut changed=value;changed["sources"]["279282683217001983"][0]=serde_json::json!("en");
        assert_ne!(hex(&canonical_registry_digest(changed).unwrap()),"8d747c31f5453821c9b0c37caf0d3eebaa55cadfb42b3dd9ada415d33efa5007");
    }
    fn exact_descriptor(r:&RegistryExpected,d:&PolicyDescriptor,policy_sha:[u8;32])->bool{
        policy_sha!=[0;32]&&d.catalog_digest()==policy_sha&&d.source()==r.source&&d.package()==r.package&&
            d.version_code()==r.code&&d.package_sha256()==r.jar_sha&&r.sources.keys().eq(d.source_ids().iter())
    }
    /// One actual held C++ Scancore owner; never aliases Mango or accepts
    /// caller-supplied admission/binding. Retains the exact signed registry
    /// handle, native bundle, process/Job and global relay sequence.
    pub(crate) struct ScancoreContainedHost{
        pipe:PipeHost<ScancoreChild>,runtime:Rc<HeldScancoreRuntime>,registry:RegistryExpected,
        admission:ScancoreRuntimeAdmission,binding:ActorBinding,jar_sha:String,policy_sha:[u8;32],
    }
    impl ScancoreContainedHost{
        pub(crate) fn launch(scope:ReviewedScancoreScope,proof:&ScancoreRegistryProof<'_>,descriptor:&PolicyDescriptor,
            package_root:&Path,owned_root:&Path,sources_root:&Path,stop:&AtomicBool)->Result<Self>{
            if proof.launch().requested_source()!=Some(proof.selected_source()){return Err(INVALID)}
            Self::launch_inner(scope,proof,descriptor,package_root,owned_root,sources_root,stop)
        }
        pub(crate) fn admit_passive(scope:ReviewedScancoreScope,proof:&ScancoreRegistryProof<'_>,descriptor:&PolicyDescriptor,
            package_root:&Path,owned_root:&Path,sources_root:&Path,stop:&AtomicBool)->Result<ScancoreClosedFactoryWitness>{
            if proof.launch().requested_source().is_some(){return Err(INVALID)}
            let mut active=Self::launch_inner(scope,proof,descriptor,package_root,owned_root,sources_root,stop)?;
            // No registry activation from cancellation/reap alone. Exact
            // exact shutdown response and natural clean exit0/Job0 are independently required.
            if let Err(e)=active.pipe.close_clean(){return Err(if active.pipe.close_for_switch().is_ok(){e}else{UNREAPED})}
            active.runtime.verify_retained()?;
            if stop.load(Ordering::Acquire){return Err(INVALID)}
            Ok(ScancoreClosedFactoryWitness{registry:active.registry,runtime_sha:active.runtime.manifest_sha,policy_sha:active.policy_sha})
        }
        fn launch_inner(scope:ReviewedScancoreScope,proof:&ScancoreRegistryProof<'_>,descriptor:&PolicyDescriptor,
            package_root:&Path,owned_root:&Path,sources_root:&Path,stop:&AtomicBool)->Result<Self>{
            let registry=RegistryExpected::from_registry(proof)?;
            if source_scope(scope.runtime_sha,&registry)?!=scope.source_scope||
                reviewed_registry_digest(&registry)?!=scope.registry_sha||
                !scope.matches_descriptor(descriptor)||!exact_descriptor(&registry,descriptor,scope.policy_sha)||stop.load(Ordering::Acquire){return Err(INVALID)}
            let user=CurrentUser::get()?;for root in [owned_root,sources_root]{user.create_root(root)?;user.verify(root,true)?;}
            let runtime=HeldScancoreRuntime::prepare_pinned(package_root,owned_root,sources_root,scope.runtime_sha)?;
            let pending=runtime.clone().launch_registry(registry,proof.launch().jar_path(),stop)?;
            let PendingScancoreChild{child,pipes,staged_jar,registry}=pending;
            let generation=match crate::read_native_host_runtime::next_broker_generation(){
                Ok(v)=>v,Err(e)=>return Err(if child.cancel(){e}else{UNREAPED})};
            let binding=ActorBinding{source:registry.source,package_sha256:registry.jar_sha,generation};
            let jar_sha=hex(&registry.jar_sha);
            let staged=match staged_jar.to_str(){Some(v)=>v.to_owned(),None=>return Err(if child.cancel(){INVALID}else{UNREAPED})};
            let mut relay=MediaRelay::held(binding.clone(),registry.package.clone(),staged,hex(&registry.signer));
            let TransferredPipes{input,output,errors}=pipes;
            let mut pipe=PipeHost::from_pipes_with(child,input,output,errors,1,move|w,input,output|{
                match w{Some(w) if w.op==Op::Inventory=>relay.bootstrap(w,input,output),
                    Some(w)=>relay.exchange(w,input,output),None=>relay.shutdown(input,output)}
            })?;
            let validated=(||{
                let bytes=pipe.request(Op::Inventory,binding.source,vec![],stop,Duration::from_secs(15))?;
                let v:Value=serde_json::from_slice(&bytes).map_err(|_|INVALID)?;
                let rows=v["inventory"].as_array().ok_or(INVALID)?;
                let inventory=rows.iter().map(|row|Ok(InventoryRow{
                    id:row["id"].as_str().ok_or(INVALID)?.to_owned(),
                    lang:row["lang"].as_str().ok_or(INVALID)?.to_owned(),
                    base_url:row["baseUrl"].as_str().ok_or(INVALID)?.to_owned(),
                })).collect::<Result<Vec<_>>>()?;
                runtime.verify_retained()?;
                if !pipe.alive()||stop.load(Ordering::Acquire){return Err(INVALID)}
                let observed=ObservedFactory{runtime_sha:runtime.manifest_sha,host_version:v["version"].as_str().ok_or(INVALID)?.to_owned(),
                    binding:binding.clone(),launch_generation:registry.launch_generation.clone(),package:registry.package.clone(),
                    signer:registry.signer,jar_size:registry.jar_size,version:registry.version.clone(),code:registry.code,
                    entrypoint:registry.entrypoint.clone(),jar:registry.jar.try_clone().map_err(|_|INVALID)?,inventory};
                verify_runtime_observation(runtime.manifest_sha,&registry,&observed)
            })();
            let admission=match validated{Ok(v)=>v,Err(e)=>return Err(if pipe.close_for_switch().is_ok(){e}else{UNREAPED})};
            Ok(Self{pipe,runtime,registry,admission,binding,jar_sha,policy_sha:scope.policy_sha})
        }
        pub(crate) fn source(&self)->i64{self.binding.source}
        pub(crate) fn jar_sha(&self)->&str{&self.jar_sha}
        pub(crate) fn actor_binding(&self)->ActorBinding{self.binding.clone()}
        pub(crate) fn admission(&self)->&ScancoreRuntimeAdmission{&self.admission}
        pub(crate) fn sequence(&self)->u64{self.pipe.sequence()}
        pub(crate) fn validate_current(&self,proof:&ScancoreRegistryProof<'_>,descriptor:&PolicyDescriptor)->Result<()>{
            self.runtime.verify_retained()?;
            let now=RegistryExpected::from_registry(proof)?;
            if !self.pipe.alive()||!self.registry.same_current(&now)||!exact_descriptor(&now,descriptor,self.policy_sha)||!self.admission.matches(&self.binding,
                &now.sources.get(&now.source.to_string()).ok_or(INVALID)?.0){return Err(INVALID)}
            Ok(())
        }
        pub(crate) fn request(&mut self,proof:&ScancoreRegistryProof<'_>,descriptor:&PolicyDescriptor,op:Op,payload:Vec<u8>,stop:&AtomicBool,broker:BrokerPlan)->Result<Vec<u8>>{
            self.validate_current(proof,descriptor)?;
            if !matches!(op,Op::Catalogue|Op::Manga|Op::Chapter|Op::Page|Op::ResolveImage|Op::Cover)||!broker.matches_binding(&self.binding){return Err(INVALID)}
            if op==Op::Cover&&!matches!(&broker,BrokerPlan::Manifest{target:crate::read_native_host_transport::broker_lab::Target::Cover{..},..}){return Err(INVALID)}
            self.pipe.request_scoped(op,self.binding.source,payload,stop,Duration::from_secs(15),Some(broker))
        }
        // Exact shutdown/Job reap uses the same bounded parent lifecycle. A clean
        // passive factory witness is deliberately not minted by this owner.
        pub(crate) fn close(mut self)->Result<()>{self.pipe.close_for_switch()}
    }
    // Fields private to the native holder. No authored fixture or generic
    // actor can forge this exact closed passive registry witness.
    pub(crate) struct ScancoreClosedFactoryWitness{registry:RegistryExpected,runtime_sha:[u8;32],policy_sha:[u8;32]}
    impl ScancoreClosedFactoryWitness{
        pub(crate) fn source(&self)->i64{self.registry.source}
        pub(crate) fn matches_passive(&self,proof:&ScancoreRegistryProof<'_>,descriptor:&PolicyDescriptor)->Result<()>{
            if proof.launch().requested_source().is_some()||self.runtime_sha==[0;32]{return Err(INVALID)}
            let current=RegistryExpected::from_registry(proof)?;
            if self.registry.same_current(&current)&&exact_descriptor(&current,descriptor,self.policy_sha){Ok(())}else{Err(INVALID)}
        }
    }
    #[cfg(all(test,feature="native-reader-contained-fixture"))]
    mod authored_launch_fixture{use super::*;include!("read_scancore_native_launcher_fixture.rs");}
}
#[cfg(all(windows,feature="native-reader"))]
pub(crate) use windows::{ScancoreContainedHost,ReviewedScancoreScope,ScancoreClosedFactoryWitness};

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
