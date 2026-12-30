//! Native-only acquired JAR and passive signer/manifest receipt. No publisher
//! classes are loaded and this receipt cannot activate a package.
use super::*;
use std::{fs::{self,File,OpenOptions},io::{Read,Write},path::{Path,PathBuf},
    process::{Command,Stdio},os::windows::process::CommandExt,os::windows::fs::OpenOptionsExt};
use crate::read_runtime::{private_storage::CurrentUser,ReadJob};
const LIMIT:usize=32*1024*1024;
const REJECT:&str="Reader extension artifact verification failed.";

pub(crate) struct ReviewedJarTarget{owner:[u8;16],target:ArtifactTarget,action:AdmissionAction}
/// A future native official release asset lookup must verify this exact
/// target, canonical release asset URL, published digest and size. No ordinary
/// constructor exists today; the controlled test builds an owned witness.
pub(crate) struct PublishedAsset{owner:[u8;16],target:ArtifactTarget,sha:String,size:usize,evidence:DigestEvidence}
/// Trusted verifier executable and classpath, never supplied by a renderer or
/// a repository. Only the pinned CI JDK/compiled verifier constructs it now.
pub(crate) struct PassiveVerifier{java:PathBuf,classpath:PathBuf}
pub(crate) struct PassiveArtifact{
    candidate:InstallCandidate,jar:File,root:super::super::storage::RootPin,path:PathBuf,entrypoint:String
}
impl PassiveArtifact{
    pub(crate) fn candidate(&self)->&InstallCandidate{&self.candidate}
    pub(crate) fn path(&self)->&Path{&self.path}
    pub(crate) fn entrypoint(&self)->&str{&self.entrypoint}
    /// Later contained factory admission must retain this object, recheck
    /// held bytes and prove actual exact source inventory before activation.
    pub(crate) fn verify_retained(&mut self)->Result<()>{
        if self.path.parent()!=Some(self.root.path())||
            hash_pinned_artifact(&mut self.jar)?!=(self.candidate.offer.sha.clone(),self.candidate.size){return Err(REJECT);}
        Ok(())
    }
}
impl NativeReaderState{
    pub(crate) fn review_jar_target(&self,action:&ReadAction)->Result<ReviewedJarTarget>{
        let (kind,pkg)=AdmissionAction::from_read(action)?;
        let repo=self.resolve_repository(None,pkg)?;
        let target=artifact_target(self,&repo,pkg)?;
        match (kind,active(self,pkg)?){
            (AdmissionAction::Install,None)=>{},
            (AdmissionAction::Update,Some(old)) if old.repo==target.repo&&old.signer==target.signer&&target.code>old.code=>{},
            _=>return Err(REJECT),
        }
        Ok(ReviewedJarTarget{owner:self.instance,target,action:kind})
    }
    fn check_jar_target(&self,action:&ReadAction,target:&ReviewedJarTarget)->Result<()>{
        let current=self.review_jar_target(action)?;
        if target.owner!=self.instance||target.action!=current.action||target.target!=current.target{return Err(REJECT);}
        Ok(())
    }
    /// Real transfer is limited to the exact registered Keiyoushi release
    /// asset path and the existing one-hop pinned CDN admission. A future
    /// trusted verifier constructor is required to enable this native route.
    pub(crate) fn acquire_passive_jar(&self,action:&ReadAction,target:ReviewedJarTarget,
        published:Option<PublishedAsset>,verifier:&PassiveVerifier)->Result<PassiveArtifact>{
        self.check_jar_target(action,&target)?;
        check_published(&target,published.as_ref())?;
        let url=target.target.metadata.jar_url.as_deref().ok_or(REJECT)?;
        let bytes=crate::read_runtime::download_reviewed_keiyoushi_jar(&target.target.repo,url)?;
        self.passive_jar_bytes(action,target,published,&bytes,verifier)
    }
    // Shared exact verifier for actual immutable transfer bytes and authored
    // fixtures. No renderer path, byte buffer or digest reaches this route.
    fn passive_jar_bytes(&self,action:&ReadAction,target:ReviewedJarTarget,published:Option<PublishedAsset>,
        bytes:&[u8],verifier:&PassiveVerifier)->Result<PassiveArtifact>{
        self.check_jar_target(action,&target)?;
        check_published(&target,published.as_ref())?;
        if bytes.len()<4||bytes.len()>LIMIT||!bytes.starts_with(b"PK\x03\x04"){return Err(REJECT);}
        let digest=sha(bytes);let size=bytes.len();
        if published.as_ref().is_some_and(|p|p.sha!=digest||p.size!=size){return Err(REJECT);}
        let evidence=published.as_ref().map(|p|p.evidence).unwrap_or(DigestEvidence::SignerVerifiedComputed);
        let offer=target.target.with_hash(&digest);
        // Only a private native profile root can stage an immutable JAR.
        let downloads=self.download_root.as_ref().ok_or(REJECT)?;
        let directory=downloads.path().join("extension-jars");
        match fs::create_dir(&directory){
            Ok(())=>{},Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},Err(_)=>return Err(REJECT)
        }
        CurrentUser::get()?.verify_descendant(&directory,true)?;
        let root=super::super::storage::pin_root(&directory)?;
        let path=root.path().join(format!("{digest}.jar"));
        let mut options=OpenOptions::new();options.write(true).create_new(true).share_mode(1).custom_flags(0x0020_0000);
        match options.open(&path){
            Ok(mut f)=>{super::super::storage::verify_file_handle(&f,true)?;f.write_all(bytes).map_err(|_|REJECT)?;f.sync_all().map_err(|_|REJECT)?;}
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},Err(_)=>return Err(REJECT)
        }
        let mut jar=super::super::storage::pinned_file(&path,false,true)?;
        if hash_pinned_artifact(&mut jar)?!=(digest.clone(),size){return Err(REJECT);}
        let entrypoint=verify_passively(verifier,&path,&offer,size)?;
        if hash_pinned_artifact(&mut jar)?!=(digest,size){return Err(REJECT);}
        // This is the first point at which a computed digest may become
        // review evidence. Sender-supplied bytes cannot skip signer proof.
        let expected=ExpectedArtifact{owner:self.instance,offer,size,action:target.action,evidence};
        let candidate=self.review_install_action(action,expected)?;
        Ok(PassiveArtifact{candidate,jar,root,path,entrypoint})
    }
}
fn check_published(target:&ReviewedJarTarget,asset:Option<&PublishedAsset>)->Result<()>{
    if asset.is_some_and(|p|p.owner!=target.owner||p.target!=target.target||!hex(&p.sha)||p.size==0||p.size>LIMIT||p.evidence==DigestEvidence::SignerVerifiedComputed){
        return Err(REJECT);
    }
    Ok(())
}
fn verify_passively(tool:&PassiveVerifier,path:&Path,offer:&Offer,size:usize)->Result<String>{
    if !tool.java.is_absolute()||!tool.classpath.is_absolute()||!path.is_absolute(){return Err(REJECT);}
    let code=offer.code.to_string();let size_text=size.to_string();let lib=offer.metadata.library.as_deref().ok_or(REJECT)?;
    let job=ReadJob::new()?;
    let mut child=Command::new(&tool.java).current_dir(&tool.classpath)
        .args(["-Xmx96m","-cp"]).arg(&tool.classpath).arg("VerifyPassiveJar").arg(path)
        .args([offer.sha.as_str(),size_text.as_str(),offer.signer.as_str(),offer.package.as_str(),code.as_str(),offer.metadata.version.as_str(),lib])
        .env_remove("JAVA_TOOL_OPTIONS").env_remove("JDK_JAVA_OPTIONS").env_remove("_JAVA_OPTIONS").env_remove("CLASSPATH")
        .creation_flags(0x08000000).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_|REJECT)?;
    // Trusted verifier waits for one native gate byte before reading archive.
    if job.attach(&child).is_err(){let _=child.kill();let _=child.wait();return Err(REJECT);}
    let output=child.stdout.take().ok_or(REJECT)?;
    let reader=std::thread::spawn(move||{let mut buf=Vec::new();output.take(8193).read_to_end(&mut buf).map(|_|buf)});
    let started=child.stdin.take().ok_or(REJECT)?.write_all(&[1]).is_ok();
    let deadline=Instant::now()+Duration::from_secs(20);
    let ok=if started{loop{
        match child.try_wait(){
            Ok(Some(status))=>break status.success(),
            Ok(None) if Instant::now()<deadline=>std::thread::sleep(Duration::from_millis(25)),
            _=>break false,
        }
    }}else{false};
    if !ok{drop(job);let _=child.kill();let _=child.wait();let _=reader.join();return Err(REJECT);}
    if !job.is_idle()?{drop(job);let _=reader.join();return Err(REJECT);}
    let bytes=reader.join().map_err(|_|REJECT)?.map_err(|_|REJECT)?;
    if bytes.len()>8192{return Err(REJECT);}
    let text=std::str::from_utf8(&bytes).map_err(|_|REJECT)?;
    let fields=text.trim_end_matches(['\r','\n']).split('\t').collect::<Vec<_>>();
    if fields.len()!=11||fields[0]!="PASSIVE"||fields[1]!=offer.sha||fields[2]!=size_text||fields[3]!=offer.signer||
       fields[4]!=offer.package||fields[5]!=code||fields[6]!=offer.metadata.version||fields[7]!=lib||!java_entrypoint(fields[8])||
       fields[9].parse::<usize>().ok().filter(|n|(1..=4096).contains(n)).is_none()||
       fields[10].parse::<usize>().ok().filter(|n|(1..=4096).contains(n)).is_none(){return Err(REJECT);}
    Ok(fields[8].into())
}

#[cfg(test)]
mod tests{
    use super::*;
    use super::super::tests::{fixture_index,register,PKG,REPO};
    #[test]
    fn exact_passive_jar_owned_signed_no_classload(){
        let fixture=PathBuf::from(std::env::var("TSUGI_REGISTRY_FIXTURE_ROOT").unwrap());
        let verifier=PassiveVerifier{java:PathBuf::from(std::env::var("TSUGI_REGISTRY_JAVA").unwrap()),classpath:fixture.join("verifier")};
        let signer=fs::read_to_string(fixture.join("signer.txt")).unwrap().trim().to_owned();
        let parent=super::super::super::tests::TestDir::new();
        let (mut state,_)=crate::read_native_state_dispatch::open_private_reader(&parent.path().join("passive-native-artifact")).unwrap();
        let ids=[i64::MIN,i64::MAX];
        register(&mut state,REPO,&fixture_index(&signer,PKG,106001,&ids),true);
        let action:ReadAction=serde_json::from_value(json!({"kind":"install-extension","package":PKG})).unwrap();
        let bytes=|name:&str|fs::read(fixture.join(format!("{name}.jar"))).unwrap();
        // The general network route must not touch the reserved fixture host.
        assert!(state.acquire_passive_jar(&action,state.review_jar_target(&action).unwrap(),None,&verifier).is_err());
        let data=bytes("v1");let target=state.review_jar_target(&action).unwrap();
        let official=PublishedAsset{owner:state.instance,target:target.target.clone(),sha:sha(&data),size:data.len(),evidence:DigestEvidence::Published};
        let mut receipt=state.passive_jar_bytes(&action,target,Some(official),&data,&verifier).unwrap();
        assert_eq!(receipt.candidate().preview()["jarBytes"],data.len());
        assert_eq!(receipt.candidate().preview()["jarDigestEvidence"],"official-asset-metadata");
        assert_eq!(receipt.entrypoint(),"fixture.SourceFactory");
        receipt.verify_retained().unwrap();
        assert!(receipt.path().is_file());
        assert_eq!(state.registry_source_inventory().unwrap()["totalCount"],1);
        assert!(active(&state,PKG).unwrap().is_none(),"passive verifier never activates extension");
        for bad in ["unsigned","extra","tampered","wrong-signer","bad-manifest","bad-class"]{
            let target=state.review_jar_target(&action).unwrap();
            assert!(state.passive_jar_bytes(&action,target,None,&bytes(bad),&verifier).is_err(),"{bad}");
        }
        let target=state.review_jar_target(&action).unwrap();
        let wrong=PublishedAsset{owner:state.instance,target:target.target.clone(),sha:sha(&data),size:data.len()+1,evidence:DigestEvidence::Published};
        assert!(state.passive_jar_bytes(&action,target,Some(wrong),&data,&verifier).is_err());
        let target=state.review_jar_target(&action).unwrap();
        let wrong=PublishedAsset{owner:state.instance,target:target.target.clone(),sha:"0".repeat(64),size:data.len(),evidence:DigestEvidence::Published};
        assert!(state.passive_jar_bytes(&action,target,Some(wrong),&data,&verifier).is_err());
        // This authored class has an unconditional throwing static initializer.
        // Signer/manifest proof succeeds without invoking it or enumerating IDs.
        let mut trap=state.passive_jar_bytes(&action,state.review_jar_target(&action).unwrap(),None,&bytes("passive-trap"),&verifier).unwrap();
        assert_eq!(trap.candidate().preview()["jarDigestEvidence"],"computed-after-signer-verification");
        trap.verify_retained().unwrap();
        assert_eq!(state.registry_source_inventory().unwrap()["totalCount"],1);
        let stale=state.review_jar_target(&action).unwrap();
        register(&mut state,REPO,&fixture_index(&signer,PKG,106002,&ids),false);
        assert!(state.passive_jar_bytes(&action,stale,None,&data,&verifier).is_err());
        assert!(active(&state,PKG).unwrap().is_none());
    }
}

#[cfg(feature="native-reader-contained-fixture")]
#[path="read_native_authored_admission.rs"]
mod authored;
#[cfg(feature="native-reader-contained-fixture")]
pub(crate) use authored::AuthoredAdmission;

#[cfg(all(windows,feature="native-reader"))]
#[path="read_native_production_admission.rs"]
pub(crate) mod production;
