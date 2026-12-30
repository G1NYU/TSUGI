
/*! Native-only thin Reader runtime admission. No publisher, fixture or renderer
paths can enter this manifest. Source-only integration seam; the release
builder must supply the independently reviewed runtime manifest pin. */
use serde::Deserialize;
use sha2::{Digest,Sha256};
use std::collections::BTreeSet;

const MAX_MANIFEST:usize=1024*1024;
const MAX_FILE:u64=256*1024*1024;
const MAX_TOTAL:u64=512*1024*1024;
const MAX_FILES:usize=1024;
const INVALID:&str="Reader runtime failed integrity validation.";
const PIN:Option<&str>=option_env!("TSUGI_NATIVE_READER_RUNTIME_MANIFEST_SHA256");

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeManifest {
    revision:String,
    pub(crate) classpath:Vec<String>,
    pub(crate) files:Vec<RuntimeAsset>,
    provenance:Provenance,
    launch:Launch,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RuntimeAsset {
    pub(crate) path:String,
    pub(crate) bytes:u64,
    pub(crate) sha256:String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct Provenance {
    classpath_header_sha256:String,
    linux_manifest_sha256:String,
    linux_transfer_archive_sha256:String,
    linux_transfer_manifest_sha256:String,
    linux_witness_sha256:String,
    locked_input_receipt_sha256:String,
    source_commit:String,
    windows_jre_zip_sha256:String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct Launch {
    main_class:String,
    agent_jar:String,
    verifier_class:String,
    verifier_classpath:String,
}
fn hex(s:&str,n:usize)->bool{s.len()==n&&s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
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
    pub(crate) fn from_release_bytes(bytes:&[u8])->Result<Self,&'static str>{
        Self::parse_exact(bytes,PIN.ok_or("Reader runtime is not configured in this build.")?)
    }
    fn parse_exact(bytes:&[u8],pin:&str)->Result<Self,&'static str>{
        if bytes.is_empty()||bytes.len()>MAX_MANIFEST||!hex(pin,64)||format!("{:x}",Sha256::digest(bytes))!=pin{return Err(INVALID)}
        let m:Self=serde_json::from_slice(bytes).map_err(|_|INVALID)?;
        let p=&m.provenance;
        if !hex(&m.revision,40)||!hex(&p.source_commit,40)||
           [&p.classpath_header_sha256,&p.linux_manifest_sha256,&p.linux_transfer_archive_sha256,
            &p.linux_transfer_manifest_sha256,&p.linux_witness_sha256,
            &p.locked_input_receipt_sha256,&p.windows_jre_zip_sha256].iter().any(|d|!hex(d,64))||
           m.files.is_empty()||m.files.len()>MAX_FILES||m.classpath.is_empty()||m.classpath.len()>128{return Err(INVALID)}
        let mut files=BTreeSet::new();let mut aliases=BTreeSet::new();let mut total=0u64;
        for a in &m.files{
            // Shared runtime is releasable public bytes only. A source JAR,
            // private settings, or a fixture at top level is not a runtime file.
            if !relative(&a.path)||!["jre/","host/","licenses/"].iter().any(|p|a.path.starts_with(p))||
                a.path=="host/runtime.jar"||a.path.to_ascii_lowercase().contains("fixture.jar")||
                !files.insert(a.path.as_str())||!aliases.insert(a.path.to_ascii_lowercase())||
                a.bytes>MAX_FILE||!hex(&a.sha256,64){return Err(INVALID)}
            total=total.checked_add(a.bytes).filter(|n|*n<=MAX_TOTAL).ok_or(INVALID)?;
        }
        let l=&m.launch;
        // Exact native protocol entrypoints, not a manifest-supplied command.
        if l.main_class!="mango.host.MainKt"||l.agent_jar!="host/agent.jar"||
           l.verifier_class!="VerifyPassiveJar"||l.verifier_classpath!="host/verifier"||
           !files.contains(l.agent_jar.as_str())||!files.contains("host/verifier/VerifyPassiveJar.class")||
           !files.contains("jre/bin/java.exe")||!files.contains("jre/lib/modules"){return Err(INVALID)}
        let mut cp=BTreeSet::new();
        for path in &m.classpath{
            if !path.starts_with("host/")||!path.ends_with(".jar")||!files.contains(path.as_str())||
                path.starts_with("host/verifier/")||!cp.insert(path.as_str()){return Err(INVALID)}
        }
        if !cp.contains(l.agent_jar.as_str())||
           files.iter().filter(|p|p.starts_with("host/")&&p.ends_with(".jar")).any(|p|!cp.contains(p)){
            return Err(INVALID)
        }
        Ok(m)
    }
    pub(crate) fn agent_jar(&self)->&str{&self.launch.agent_jar}
    pub(crate) fn verifier_classpath(&self)->&str{&self.launch.verifier_classpath}
}
#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::{json,Value};
    fn manifest()->Value{
        let d="a".repeat(64);
        let files=["host/001-core.jar","host/agent.jar","jre/bin/java.exe","jre/lib/modules","host/verifier/VerifyPassiveJar.class"].map(|p|json!({"path":p,"bytes":1,"sha256":d}));
        json!({"revision":"b".repeat(40),"classpath":["host/001-core.jar","host/agent.jar"],
            "files":files,
            "launch":{"mainClass":"mango.host.MainKt","agentJar":"host/agent.jar","verifierClass":"VerifyPassiveJar","verifierClasspath":"host/verifier"},
            "provenance":{"classpathHeaderSha256":d,"linuxManifestSha256":d,"linuxTransferArchiveSha256":d,
            "linuxTransferManifestSha256":d,"linuxWitnessSha256":d,"lockedInputReceiptSha256":d,
            "sourceCommit":"c".repeat(40),"windowsJreZipSha256":d}})
    }
    fn admit(v:&Value)->bool{
        let b=serde_json::to_vec(v).unwrap();RuntimeManifest::parse_exact(&b,&format!("{:x}",Sha256::digest(&b))).is_ok()
    }
    #[test]
    #[ignore="requires exact private source-owned runtime artifact"]
    fn actual_reviewed_thin_runtime_manifest_schema(){
        let path=std::path::PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_RUNTIME_QA_ROOT").unwrap());
        let bytes=std::fs::read(path.join("manifest.json")).unwrap();
        let m=RuntimeManifest::from_release_bytes(&bytes).unwrap();
        assert_eq!(m.classpath.len(),80);assert_eq!(m.files.len(),346);
        assert!(m.files.iter().all(|a|a.path!="host/runtime.jar"&&a.path!="fixture.jar"));
    }
    #[test]fn exact_public_schema(){
        let v=manifest();assert!(admit(&v));
        let b=serde_json::to_vec(&v).unwrap();assert!(RuntimeManifest::parse_exact(&b,&"f".repeat(64)).is_err());
    }
    #[test]fn rejects_hybrid_or_ambiguous_runtime(){
        for bad in ["fixture.jar","host/runtime.jar","host/../private.jar","host/CON.jar","HOST/agent.jar","host/001-CORE.jar"]{
            let mut v=manifest();v["files"].as_array_mut().unwrap().push(json!({"path":bad,"bytes":1,"sha256":"a".repeat(64)}));assert!(!admit(&v),"{bad}");
        }
        let mut v=manifest();v["classpath"].as_array_mut().unwrap().push(json!("host/001-core.jar"));assert!(!admit(&v));
        let mut v=manifest();v["classpath"]=json!(["host/001-core.jar"]);assert!(!admit(&v));
        let mut v=manifest();v["launch"]["mainClass"]=json!("Arbitrary");assert!(!admit(&v));
        let mut v=manifest();v["script"]=json!("unknown");assert!(!admit(&v));
    }
}
