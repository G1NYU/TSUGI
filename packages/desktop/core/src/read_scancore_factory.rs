//! Dormant factory admission contract. There is deliberately no production
//! mint or fallback to the generic Mihon host. Future native Scancore launcher
//! must independently prove held runtime, exact selected signed artifact,
//! live contained Job/process and complete factory inventory before minting.
use super::{ActorBinding,ScancoreRuntimeAdmission};
use crate::read_source_broker::scancore_declared_base;
use serde::Deserialize;
use sha2::{Digest,Sha256};
use std::{collections::{BTreeMap,BTreeSet},fs::File,io::{Read,Seek}};

#[path="read_scancore_launcher.rs"]
mod launcher;
#[cfg(all(windows,feature="native-reader"))]
pub(crate) use launcher::{ScancoreContainedHost,ReviewedScancoreScope,ScancoreClosedFactoryWitness};
#[cfg(test)]
#[path="read_scancore_peppercarrot_factory.rs"]
pub(crate) mod peppercarrot_qa;

const INVALID:&str="Scancore factory identity or runtime integrity refused.";
const MAX_MANIFEST:usize=1024*1024;
const MAX_FILE:u64=256*1024*1024;
const MAX_TOTAL:u64=512*1024*1024;
const MAX_FILES:usize=1024;
const MAIN:&str="com.mediumdev.scancore.host.desktop.MainKt";
const HOST_WIRE:&str="ndjson-rpc-v1";
const BROKER_WIRE:&str="tsugi-native-broker-v1";
const HOST_SOURCE:&str="8557a66627c2c1045282888c83f15a9548f042c4";
const OKHTTP_SOURCE:&str="a94bdf152084d11acecd44dcd09ffef203f4f0aaf";
// Exact currently reviewed source-compile checkpoint (see pinned receipt,
// not a complete runtime bundle). Any future source change requires a new
// reviewed compiler receipt and manifest pin before a production mint exists.
const HOST_PATCH:&str="a434465c3198143cdf96afd3621e795bd038e40305d8be3b6b260e81c5f6b760";
const OKHTTP_PATCH:&str="8b24f695953fccf647d48dbd16fe33043cb150cb3c63a38534404f662574669e";
const COMPILER:&str="7cc140e76daf416a0424a5557f99afd7ca89ebd463ea1101261e3e01c33e75cd";
const UPSTREAM_ARCHIVE:&str="674bd17fe9ec0b47826bb7a947b47d17e344bf382998770dd18a19160afed45f";
const LOCKED_INPUTS:&str="a76115c579ac6ea1c5900a4ab96e903dbf2ad32ff58ef2d60bedbd65a5d81ea7";
const CLASS_MANIFEST:&str="b2df0344688e4f40b9933e5c931637f525d014b90c7d63de9031824715a67880";
const HOST_API:&str="host/tsugi-scancore-api.jar";
const HOST_CORE:&str="host/tsugi-scancore-core.jar";
const HOST_DESKTOP:&str="host/tsugi-scancore-desktop.jar";
const OKHTTP_JAR:&str="host/tsugi-okhttp.jar";
type Result<T>=std::result::Result<T,&'static str>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct RuntimeManifest{
    schema:u8,runtime_kind:String,host_source_commit:String,okhttp_source_commit:String,
    host_patch_sha256:String,okhttp_patch_sha256:String,compiler_sha256:String,compiler_version:String,
    upstream_runtime_archive_sha256:String,locked_inputs_sha256:String,compiled_class_manifest_sha256:String,
    main_class:String,host_wire:String,broker_wire:String,java_major:u8,target:String,
    host_api_jar:String,host_core_jar:String,host_desktop_jar:String,okhttp_jar:String,classpath:Vec<String>,files:Vec<Asset>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Asset{path:String,bytes:u64,sha256:String}
fn hex(s:&str,n:usize)->bool{s.len()==n&&s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn digest(s:&str)->Result<[u8;32]>{
    if !hex(s,64){return Err(INVALID)}
    let mut result=[0;32];for (i,b) in result.iter_mut().enumerate(){*b=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|INVALID)?}
    if result==[0;32]{return Err(INVALID)} Ok(result)
}
fn relative(s:&str)->bool{
    !s.is_empty()&&s.len()<=240&&s.split('/').all(|c|{
        let stem=c.split('.').next().unwrap_or("").to_ascii_lowercase();
        !c.is_empty()&&c!="."&&c!=".."&&!c.ends_with('.')&&
        !matches!(stem.as_str(),"con"|"prn"|"aux"|"nul")&&
        !(stem.len()==4&&(stem.starts_with("com")||stem.starts_with("lpt"))&&matches!(stem.as_bytes()[3],b'1'..=b'9'))&&
        c.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.'|b'+'))
    })
}
impl RuntimeManifest{
    /// pin is supplied only by the independently reviewed build-owned bundle
    /// catalog, never the child, repo index, renderer, or bundle manifest itself.
    /// No production pin/constructor is supplied by this draft.
    fn parse(bytes:&[u8],pin:[u8;32])->Result<Self>{
        if bytes.is_empty()||bytes.len()>MAX_MANIFEST||pin==[0;32]||<[u8;32]>::from(Sha256::digest(bytes))!=pin{return Err(INVALID)}
        let m:Self=serde_json::from_slice(bytes).map_err(|_|INVALID)?;
        if m.schema!=1||m.runtime_kind!="scancore-tsugi-v2"||m.host_source_commit!=HOST_SOURCE||m.okhttp_source_commit!=OKHTTP_SOURCE
            ||m.compiler_version!="2.4.21"||m.main_class!=MAIN||m.host_wire!=HOST_WIRE||m.broker_wire!=BROKER_WIRE
            ||m.java_major!=21||m.target!="windows-x64"||m.host_api_jar!=HOST_API||m.host_core_jar!=HOST_CORE||m.host_desktop_jar!=HOST_DESKTOP||m.okhttp_jar!=OKHTTP_JAR
            ||m.files.is_empty()||m.files.len()>MAX_FILES||m.classpath.is_empty()||m.classpath.len()>128{return Err(INVALID)}
        if m.host_patch_sha256!=HOST_PATCH||m.okhttp_patch_sha256!=OKHTTP_PATCH||m.compiler_sha256!=COMPILER
            ||m.upstream_runtime_archive_sha256!=UPSTREAM_ARCHIVE||m.locked_inputs_sha256!=LOCKED_INPUTS
            ||m.compiled_class_manifest_sha256!=CLASS_MANIFEST{return Err(INVALID)}
        let mut files=BTreeSet::new();let mut aliases=BTreeSet::new();let mut total=0u64;
        for a in &m.files{
            if !relative(&a.path)||!["jre/","host/","licenses/"].iter().any(|prefix|a.path.starts_with(prefix))
                ||!files.insert(a.path.as_str())||!aliases.insert(a.path.to_ascii_lowercase())||a.bytes>MAX_FILE
                ||a.path.to_ascii_lowercase().contains("fixture.jar"){return Err(INVALID)}
            digest(&a.sha256)?;total=total.checked_add(a.bytes).filter(|n|*n<=MAX_TOTAL).ok_or(INVALID)?;
        }
        let mut cp=BTreeSet::new();
        for p in &m.classpath{
            if !p.starts_with("host/")||!p.ends_with(".jar")||!files.contains(p.as_str())||!cp.insert(p.as_str())
                ||matches!(p.to_ascii_lowercase().as_str(),"host/okhttp-jvm-5.5.0.jar"|"host/api.jar"|"host/core.jar"|"host/desktop.jar"){return Err(INVALID)}
        }
        if !files.contains("jre/bin/java.exe")||!files.contains("jre/lib/modules")||[HOST_API,HOST_CORE,HOST_DESKTOP,OKHTTP_JAR].iter().any(|p|!cp.contains(p))
            ||files.iter().filter(|p|p.starts_with("host/")&&p.ends_with(".jar")).any(|p|!cp.contains(p))
            ||!files.iter().any(|p|p.starts_with("licenses/")){return Err(INVALID)}
        Ok(m)
    }
}
/// Check actual held file bytes, not a child-provided hash. The future Windows
/// launcher must open them using the existing native no-follow/share-deny
/// root+file pins; this portable authored verifier does not claim that OS proof.
fn hash_held(file:&File,expected_size:u64)->Result<[u8;32]>{
    let meta=file.metadata().map_err(|_|INVALID)?;
    if !meta.is_file()||meta.len()!=expected_size||expected_size>MAX_FILE{return Err(INVALID)}
    let mut f=file.try_clone().map_err(|_|INVALID)?;f.rewind().map_err(|_|INVALID)?;
    let mut h=Sha256::new();let mut total=0u64;let mut buf=[0;65536];
    loop{let n=f.read(&mut buf).map_err(|_|INVALID)?;if n==0{break}total=total.checked_add(n as u64).filter(|x|*x<=expected_size).ok_or(INVALID)?;h.update(&buf[..n]);}
    f.rewind().map_err(|_|INVALID)?;if total!=expected_size{return Err(INVALID)} Ok(h.finalize().into())
}
struct HeldBundle{manifest_sha:[u8;32],manifest:RuntimeManifest,manifest_file:File,manifest_size:u64,files:BTreeMap<String,File>}
impl HeldBundle{
    fn verify(&self)->Result<()>{
        if self.files.len()!=self.manifest.files.len()||hash_held(&self.manifest_file,self.manifest_size)?!=self.manifest_sha{return Err(INVALID)}
        for a in &self.manifest.files{
            if hash_held(self.files.get(&a.path).ok_or(INVALID)?,a.bytes)?!=digest(&a.sha256)?{return Err(INVALID)}
        }
        Ok(())
    }
    // Only the authored fixture can construct this from local held files.
    // Future real constructor must own verified Windows C++ runtime+root pins.
    #[cfg(test)]
    fn authored(mut manifest_file:File,pin:[u8;32],files:BTreeMap<String,File>)->Result<Self>{
        let manifest_size=manifest_file.metadata().map_err(|_|INVALID)?.len();
        if manifest_size>MAX_MANIFEST as u64{return Err(INVALID)}
        let mut bytes=Vec::new();(&mut manifest_file).take(MAX_MANIFEST as u64+1).read_to_end(&mut bytes).map_err(|_|INVALID)?;
        if bytes.len() as u64!=manifest_size{return Err(INVALID)}
        let bundle=Self{manifest_sha:pin,manifest:RuntimeManifest::parse(&bytes,pin)?,manifest_file,manifest_size,files};
        bundle.verify()?;Ok(bundle)
    }
}
struct RegistryExpected{
    repo:String,package:String,signer:[u8;32],jar_sha:[u8;32],jar_size:u64,version:String,code:i64,
    entrypoint:String,launch_generation:String,source:i64,sources:BTreeMap<String,(String,String)>,jar:File,
}
impl RegistryExpected{
    #[cfg(all(windows,feature="native-reader"))]
    fn from_registry(proof:&crate::read_native_state::registry::artifact::production::ScancoreRegistryProof<'_>)->Result<Self>{
        let p=proof.launch();
        let source=proof.selected_source().parse::<i64>().map_err(|_|INVALID)?;
        if source==0||source.to_string()!=proof.selected_source()||p.requested_source().is_some_and(|s|s!=proof.selected_source()){return Err(INVALID)}
        let result=Self{repo:proof.repo().into(),package:p.package().into(),signer:digest(p.signer_sha())?,jar_sha:digest(p.jar_sha())?,
            jar_size:p.jar_size() as u64,version:p.version_name().into(),code:p.version_code(),entrypoint:p.entrypoint().into(),
            launch_generation:p.launch_generation().into(),source,sources:proof.sources().clone(),jar:p.jar_file().try_clone().map_err(|_|INVALID)?};
        if result.sources.keys().ne(p.source_ids().iter()){return Err(INVALID)}
        result.validate()?;Ok(result)
    }
    #[cfg(all(windows,feature="native-reader"))]
    fn same_current(&self,other:&Self)->bool{
        self.repo==other.repo&&self.package==other.package&&self.signer==other.signer&&
        self.jar_sha==other.jar_sha&&self.jar_size==other.jar_size&&self.version==other.version&&
        self.code==other.code&&self.entrypoint==other.entrypoint&&self.launch_generation==other.launch_generation&&
        self.source==other.source&&self.sources==other.sources&&same_held_file(&self.jar,&other.jar)
    }
    fn validate(&self)->Result<()>{
        if self.repo.is_empty()||self.package.is_empty()||self.signer==[0;32]||self.jar_sha==[0;32]||self.jar_size==0
            ||self.version.is_empty()||self.code<=0||self.entrypoint.is_empty()||!hex(&self.launch_generation,32)
            ||self.source==0||self.sources.is_empty()||self.sources.len()>128||!self.sources.contains_key(&self.source.to_string())
            ||hash_held(&self.jar,self.jar_size)?!=self.jar_sha{return Err(INVALID)}
        for (id,(language,_)) in &self.sources{
            let n=id.parse::<i64>().map_err(|_|INVALID)?;
            if n==0||n.to_string()!=*id||language.is_empty()||language.len()>32||language.chars().any(char::is_control){return Err(INVALID)}
        }
        Ok(())
    }
}
/// Parent-native observation assembled by future exact Scancore-specific
/// contained launcher. Not deserializable from child/renderer; all package,
/// signer, artifact, generation and runtime fields are parent-known facts.
struct ObservedFactory{
    runtime_sha:[u8;32],host_version:String,binding:ActorBinding,launch_generation:String,
    package:String,signer:[u8;32],jar_size:u64,version:String,code:i64,entrypoint:String,jar:File,
    inventory:Vec<InventoryRow>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct InventoryRow{id:String,lang:String,base_url:String}
// Windows uses the exact native same-file function already linked by the
// native-reader build. The Unix counterpart is only for local authored tests.
#[cfg(all(windows,feature="native-reader"))]
fn same_held_file(a:&File,b:&File)->bool{
    use std::{ffi::c_void,os::windows::io::AsRawHandle};
    unsafe extern "C"{fn tsugi_reader_same_held_file(a:*mut c_void,b:*mut c_void)->i32;}
    unsafe{tsugi_reader_same_held_file(a.as_raw_handle(),b.as_raw_handle())==1}
}
#[cfg(all(unix,test))]
fn same_held_file(a:&File,b:&File)->bool{
    use std::os::unix::fs::MetadataExt;
    match (a.metadata(),b.metadata()){(Ok(x),Ok(y))=>x.dev()==y.dev()&&x.ino()==y.ino(),_=>false}
}
#[cfg(not(any(all(windows,feature="native-reader"),all(unix,test))))]
fn same_held_file(_:&File,_:&File)->bool{false}
fn verify_observation(bundle:&HeldBundle,registry:&RegistryExpected,observed:&ObservedFactory)->Result<ScancoreRuntimeAdmission>{
    bundle.verify()?;verify_runtime_observation(bundle.manifest_sha,registry,observed)
}
// Actual native holder separately verifies its retained C++ runtime bundle;
// the authored fixture retains its independent portable file verification.
fn verify_runtime_observation(runtime_sha:[u8;32],registry:&RegistryExpected,observed:&ObservedFactory)->Result<ScancoreRuntimeAdmission>{
    registry.validate()?;
    if runtime_sha==[0;32]||observed.runtime_sha!=runtime_sha||observed.host_version!="21"||observed.binding.source!=registry.source
        ||observed.binding.package_sha256!=registry.jar_sha||observed.binding.generation==0||observed.launch_generation!=registry.launch_generation
        ||observed.package!=registry.package||observed.signer!=registry.signer||observed.jar_size!=registry.jar_size
        ||observed.version!=registry.version||observed.code!=registry.code||observed.entrypoint!=registry.entrypoint
        ||!same_held_file(&registry.jar,&observed.jar)||hash_held(&observed.jar,observed.jar_size)?!=registry.jar_sha
        ||observed.inventory.len()!=registry.sources.len(){return Err(INVALID)}
    let mut seen=BTreeSet::new();let mut selected=None;
    for row in &observed.inventory{
        let (language,home)=registry.sources.get(&row.id).ok_or(INVALID)?;
        if !seen.insert(row.id.as_str())||&row.lang!=language{return Err(INVALID)}
        if row.id==registry.source.to_string(){
            // All source IDs and languages must equal the signed factory's
            // registered inventory; only selected base participates in permission.
            let expected=scancore_declared_base(home).map_err(|_|INVALID)?;
            let actual=scancore_declared_base(&row.base_url).map_err(|_|INVALID)?;
            if expected!=actual||language.len()>32||!language.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'){return Err(INVALID)}
            selected=Some(language.clone());
        }
    }
    let language=selected.ok_or(INVALID)?;
    Ok(ScancoreRuntimeAdmission{binding:observed.binding.clone(),language,runtime_sha})
}
/// Only test construction exists. The future real holder must additionally
/// retain exact live Scancore Job, bundle/root handles and independent held-JAR
/// identity proof, revalidate the current registry at mint and each operation,
/// and expose only a borrowed admission for that process's lifetime.
/// The generic Mihon ContainedFactoryWitness is deliberately not accepted.
#[cfg(test)]
struct AuthoredFactoryProof{bundle:HeldBundle,registry:RegistryExpected,observed:ObservedFactory,admission:ScancoreRuntimeAdmission}
#[cfg(test)]
impl AuthoredFactoryProof{
    fn mint(bundle:HeldBundle,registry:RegistryExpected,observed:ObservedFactory)->Result<Self>{
        let admission=verify_observation(&bundle,&registry,&observed)?;
        Ok(Self{bundle,registry,observed,admission})
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::{json,Value};
    use std::{path::{Path,PathBuf},sync::atomic::{AtomicU64,Ordering}};
    static NEXT:AtomicU64=AtomicU64::new(1);
    struct Temp(PathBuf);
    impl Temp{
        fn new()->Self{
            let p=std::env::temp_dir().join(format!("tsugi-scancore-authored-factory-{}-{}",std::process::id(),NEXT.fetch_add(1,Ordering::Relaxed)));
            std::fs::create_dir(&p).unwrap();Self(p)
        }
    }
    impl Drop for Temp{fn drop(&mut self){let _=std::fs::remove_dir_all(&self.0);}}
    fn file(root:&Path,path:&str,data:&[u8])->File{
        let path=root.join(path);std::fs::create_dir_all(path.parent().unwrap()).unwrap();std::fs::write(&path,data).unwrap();File::open(path).unwrap()
    }
    fn sha(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
    fn runtime(root:&Path)->(Value,BTreeMap<String,File>){
        let roles=["jre/bin/java.exe","jre/lib/modules",HOST_API,HOST_CORE,HOST_DESKTOP,OKHTTP_JAR,"licenses/scancore.txt"];
        let mut files=BTreeMap::new();let mut rows=vec![];
        for path in roles{
            let body=format!("authored held fixture {path}").into_bytes();
            rows.push(json!({"path":path,"bytes":body.len(),"sha256":sha(&body)}));
            files.insert(path.into(),file(root,path,&body));
        }
        (json!({"schema":1,"runtimeKind":"scancore-tsugi-v2","hostSourceCommit":HOST_SOURCE,"okhttpSourceCommit":OKHTTP_SOURCE,
            "hostPatchSha256":HOST_PATCH,"okhttpPatchSha256":OKHTTP_PATCH,"compilerSha256":COMPILER,"compilerVersion":"2.4.21",
            "upstreamRuntimeArchiveSha256":UPSTREAM_ARCHIVE,"lockedInputsSha256":LOCKED_INPUTS,"compiledClassManifestSha256":CLASS_MANIFEST,
            "mainClass":MAIN,"hostWire":HOST_WIRE,"brokerWire":BROKER_WIRE,"javaMajor":21,"target":"windows-x64",
            "hostApiJar":HOST_API,"hostCoreJar":HOST_CORE,"hostDesktopJar":HOST_DESKTOP,"okhttpJar":OKHTTP_JAR,
            "classpath":[HOST_API,HOST_CORE,HOST_DESKTOP,OKHTTP_JAR],"files":rows}),files)
    }
    fn manifest(root:&Path,v:&Value)->(File,[u8;32]){
        let b=serde_json::to_vec(v).unwrap();let pin=Sha256::digest(&b).into();(file(root,"manifest.json",&b),pin)
    }
    fn registry(root:&Path)->RegistryExpected{
        let body=b"authored fixture signed package identity (not real signer proof)";
        RegistryExpected{repo:"https://github.com/keiyoushi/extensions/raw/repo/index.pb".into(),package:"com.tsugi.fixture".into(),
            signer:[3;32],jar_sha:Sha256::digest(body).into(),jar_size:body.len() as u64,version:"1.6.1".into(),code:106001,
            entrypoint:"com.tsugi.fixture.Source".into(),launch_generation:"f".repeat(32),source:42,
            sources:BTreeMap::from([("42".into(),("en".into(),"https://fixture.example.com".into())),("43".into(),("fr".into(),"https://fixture.example.com".into()))]),
            jar:file(root,"extension.jar",body)}
    }
    fn observed(bundle:&HeldBundle,r:&RegistryExpected)->ObservedFactory{
        ObservedFactory{runtime_sha:bundle.manifest_sha,host_version:"21".into(),binding:ActorBinding{source:r.source,
            package_sha256:r.jar_sha,generation:7},launch_generation:r.launch_generation.clone(),package:r.package.clone(),signer:r.signer,
            jar_size:r.jar_size,version:r.version.clone(),code:r.code,entrypoint:r.entrypoint.clone(),jar:r.jar.try_clone().unwrap(),
            inventory:serde_json::from_value(json!([{"id":"43","lang":"fr","baseUrl":"https://fixture.example.com/"},
                {"id":"42","lang":"en","baseUrl":"https://fixture.example.com/"}])).unwrap()}
    }
    #[test]
    fn scancore_factory_exact_held_runtime_and_source_language(){
        let t=Temp::new();let (v,files)=runtime(&t.0);let (f,pin)=manifest(&t.0,&v);
        let bundle=HeldBundle::authored(f,pin,files).unwrap();let registry=registry(&t.0);let good=observed(&bundle,&registry);
        let admitted=AuthoredFactoryProof::mint(bundle,registry,good).unwrap();
        assert!(admitted.admission.matches(&admitted.observed.binding,"en"));
        assert!(!admitted.admission.matches(&admitted.observed.binding,"fr"));
        let mut stale=admitted.observed.binding.clone();stale.generation+=1;
        assert!(!admitted.admission.matches(&stale,"en"));
        for case in 0..12{
            let mut bad=observed(&admitted.bundle,&admitted.registry);
            match case{
                0=>bad.runtime_sha=[9;32],1=>bad.host_version="20".into(),2=>bad.binding.source=43,
                3=>bad.binding.package_sha256=[9;32],4=>bad.launch_generation="a".repeat(32),5=>bad.signer=[9;32],
                6=>bad.inventory[0].lang="en".into(),7=>bad.inventory[1].base_url="https://other.example.com/".into(),
                8=>bad.inventory[1].base_url="https://127.0.0.1/".into(),9=>bad.inventory[0].id="42".into(),
                10=>{let body=b"authored fixture signed package identity (not real signer proof)";bad.jar=file(&t.0,"same-bytes-copy.jar",body)},
                11=>bad.inventory[1].base_url="https://fixture.example.com/other".into(),_=>unreachable!()
            }
            assert!(verify_observation(&admitted.bundle,&admitted.registry,&bad).is_err(),"case {case}");
        }
        // Mutated/replaced held bytes refuse. Unix fixture handles do not deny write;
        // real Windows launcher must hold no-write/no-delete C++ root/file pins.
        if cfg!(unix){std::fs::write(t.0.join(HOST_CORE),b"tamper").unwrap();
            assert!(verify_observation(&admitted.bundle,&admitted.registry,&admitted.observed).is_err());}
        println!("SCANCORE_AUTHORED_HELD_FACTORY_WITNESS_OK");
    }
    #[test]
    fn scancore_factory_manifest_wrong_protocol_paths_or_pin_refused(){
        let t=Temp::new();let (v,_)=runtime(&t.0);
        let parse=|v:&Value|{let b=serde_json::to_vec(v).unwrap();RuntimeManifest::parse(&b,Sha256::digest(&b).into())};
        assert!(parse(&v).is_ok());
        let b=serde_json::to_vec(&v).unwrap();assert!(RuntimeManifest::parse(&b,[9;32]).is_err());
        for (path,value) in [("/runtimeKind",json!("mango")),("/mainClass",json!("mango.host.MainKt")),("/hostWire",json!("other")),
            ("/brokerWire",json!("direct-http")),("/javaMajor",json!(17)),("/target",json!("linux-x64")),
            ("/hostSourceCommit",json!("a".repeat(40))),("/okhttpSourceCommit",json!("b".repeat(40))),
            ("/files/0/path",json!("jre/../outside.exe")),("/files/0/path",json!("jre/CON.exe")),("/files/0/sha256",json!("0".repeat(64))),
            ("/classpath/1",json!(HOST_API)),("/hostPatchSha256",json!("11".repeat(32))),("/okhttpPatchSha256",json!("12".repeat(32))),("/compilerSha256",json!("13".repeat(32))),("/compiledClassManifestSha256",json!("14".repeat(32)))]{
            let mut bad=v.clone();*bad.pointer_mut(path).unwrap()=value;assert!(parse(&bad).is_err(),"{path}");
        }
        let mut bad=v.clone();bad["files"].as_array_mut().unwrap().push(json!({"path":"host/TSUGI-SCANCORE-API.jar","bytes":3,"sha256":"11".repeat(32)}));assert!(parse(&bad).is_err());
        assert!(scancore_declared_base("https://fixture.example.com").is_ok());
        for raw in ["http://fixture.example.com","https://127.0.0.1","https://fixture.example.com?key=x","https://u:p@fixture.example.com","https://fixture.example.com/../private","https://fixture.example.com:8443","https://fixture.example.com#frag"]{
            assert!(scancore_declared_base(raw).is_err(),"{raw}");
        }
        println!("SCANCORE_FACTORY_MANIFEST_AND_BASE_POLICY_REFUSAL_OK");
    }
}
