//! Exact private authored fixture admission. This module is absent in the
//! normal app. No general extension execution or arbitrary verifier inputs.
use super::*;
use crate::read_native_host_lab::{AuthoredArtifactWitness,AuthoredFactoryWitness};
const PKG:&str="eu.kanade.tachiyomi.extension.en.tsugilab";
const VERSION:&str="1.6.1";
const CODE:i64=106001;
const CLASS:&str="tsugi.bench.SyntheticFactory";
const REPO:&str="https://fixture.invalid/index.pb";
const SOURCES:[(&str,&str,&str);2]=[
    ("922337203685477000","TSUGI Synthetic","en"),
    ("-922337203685477000","TSUGI Synthetic Other","fr"),
];
struct Pins{manifest:&'static str,sha:&'static str,signer:&'static str,size:usize}
fn pins()->Result<Pins>{
    if option_env!("TSUGI_NATIVE_READER_AUTHORED_ADMISSION")!=Some("1"){return Err(REJECT);}
    let manifest=option_env!("TSUGI_NATIVE_READER_FIXTURE_MANIFEST_SHA256").ok_or(REJECT)?;
    let sha=option_env!("TSUGI_NATIVE_READER_AUTHORED_JAR_SHA256").ok_or(REJECT)?;
    let signer=option_env!("TSUGI_NATIVE_READER_AUTHORED_SIGNER_SHA256").ok_or(REJECT)?;
    let raw=option_env!("TSUGI_NATIVE_READER_AUTHORED_JAR_BYTES").ok_or(REJECT)?;
    let size=raw.parse::<usize>().ok().filter(|n|*n>0&&*n<=LIMIT&&n.to_string()==raw).ok_or(REJECT)?;
    if !hex(manifest)||!hex(sha)||!hex(signer){return Err(REJECT);}
    Ok(Pins{manifest,sha,signer,size})
}
fn ids()->BTreeSet<String>{SOURCES.iter().map(|(id,_,_)|(*id).to_owned()).collect()}
fn scope(state:&NativeReaderState)->Result<Pins>{
    let p=pins()?;
    if !state.private{return Err(REJECT);}
    let downloads=state.download_root.as_ref().ok_or(REJECT)?.path();
    let root=downloads.parent().ok_or(REJECT)?;
    let fixture=root.parent().ok_or(REJECT)?;
    if root.file_name().and_then(|n|n.to_str())!=Some("native-reader-authored-admission-v1")||
       !fixture.file_name().and_then(|n|n.to_str()).is_some_and(|n|n.starts_with("TSUGI-native-reader-fixture-")&&n.len()>28){return Err(REJECT);}
    let _fixture_pin=super::super::super::storage::pin_root(fixture)?;
    let marker=super::super::super::storage::pinned_file(&fixture.join(".tsugi-native-reader-fixture"),false,false)?;
    let mut bytes=Vec::new();marker.take(128).read_to_end(&mut bytes).map_err(|_|REJECT)?;
    if bytes!=b"TSUGI NATIVE READER AUTHORED CALLBACK 1\n"{return Err(REJECT);}
    Ok(p)
}
fn verify_artifact(state:&NativeReaderState,w:&AuthoredArtifactWitness)->Result<Pins>{
    let p=scope(state)?;
    if w.manifest_sha()!=p.manifest||w.package()!=PKG||w.jar_sha()!=p.sha||w.jar_size()!=p.size||w.signer_sha()!=p.signer||
       w.version_code()!=CODE||w.version_name()!=VERSION||w.entrypoint()!=CLASS||w.bytes().len()!=p.size||sha(w.bytes())!=p.sha{return Err(REJECT);}
    Ok(p)
}
fn verify_factory(state:&NativeReaderState,w:&AuthoredFactoryWitness)->Result<Pins>{
    let p=scope(state)?;
    if w.manifest_sha()!=p.manifest||w.package()!=PKG||w.jar_sha()!=p.sha||w.jar_size()!=p.size||w.signer_sha()!=p.signer||
       w.version_code()!=CODE||w.version_name()!=VERSION||w.entrypoint()!=CLASS||w.source_ids()!=&ids(){return Err(REJECT);}
    Ok(p)
}
// The actual pinned authored source names/IDs are encoded through the
// existing admitted protobuf parser, not inserted directly into SQLite.
fn authored_index(signer:&str)->Vec<u8>{
    fn n(out:&mut Vec<u8>,mut v:u64){while v>=128{out.push(v as u8|128);v>>=7;}out.push(v as u8);}
    fn b(out:&mut Vec<u8>,tag:u64,value:&[u8]){n(out,tag<<3|2);n(out,value.len() as u64);out.extend_from_slice(value);}
    fn t(out:&mut Vec<u8>,tag:u64,value:&str){b(out,tag,value.as_bytes());}
    fn i(out:&mut Vec<u8>,tag:u64,value:i64){n(out,tag<<3);n(out,value as u64);}
    let mut row=vec![];t(&mut row,1,"TSUGI Authored Fixture");t(&mut row,2,PKG);
    let mut resources=vec![];t(&mut resources,501,"https://fixture.invalid/fixture.jar");b(&mut row,3,&resources);
    t(&mut row,4,"1.6");i(&mut row,5,CODE);t(&mut row,6,VERSION);i(&mut row,7,1);
    for (id,name,lang) in SOURCES{let mut source=vec![];i(&mut source,1,id.parse::<i64>().expect("constant source identity"));
        t(&mut source,2,name);t(&mut source,3,lang);t(&mut source,4,"https://fixture.invalid");b(&mut row,8,&source);}
    let mut entries=vec![];b(&mut entries,1,&row);
    let mut index=vec![];t(&mut index,1,"TSUGI Authored Fixture Repository");t(&mut index,3,signer);b(&mut index,101,&entries);index
}
fn checked_candidate(state:&NativeReaderState,passive:&mut PassiveArtifact)->Result<()>{
    let pin=scope(state)?;passive.verify_retained()?;
    let c=&passive.candidate;
    if c.owner!=state.instance||c.offer.repo!=REPO||c.offer.package!=PKG||c.offer.signer!=pin.signer||c.offer.sha!=pin.sha||
       c.size!=pin.size||c.offer.code!=CODE||c.offer.metadata.version!=VERSION||c.offer.ids!=ids()||c.action!=AdmissionAction::Install||
       c.evidence!=DigestEvidence::AuthoredFixture||passive.entrypoint!=CLASS{return Err(REJECT);}
    state.recheck_install_candidate(c,&c.id)
}
pub(crate) struct AuthoredAdmission{
    candidate:InstallCandidate,consent:AdmissionConsent,verified:VerifiedAdmission,
}
impl AuthoredAdmission{
    pub(crate) fn commit(&mut self,state:&mut NativeReaderState)->Result<()>{
        scope(state)?;
        state.activate_verified_candidate(&self.candidate,&mut self.consent,&mut self.verified)
    }
}
impl NativeReaderState{
    /// Restart admission: no source execution unless the exact previously
    /// consented authored package remains registered, staged bytes unchanged,
    /// and stored ownership is complete. Native actor separately revalidates
    /// the actual contained factory before exposing any remote source.
    pub(crate) fn authored_fixture_active(&self)->Result<bool>{
        let pin=scope(self)?;
        let Some(old)=active(self,PKG)? else{return Ok(false);};
        let target=artifact_target(self,REPO,PKG)?;
        if old.repo!=REPO||old.signer!=pin.signer||old.sha!=pin.sha||old.code!=CODE||old.metadata!=target.metadata||
            target.code!=CODE||target.ids!=ids(){return Err(REJECT);}
        let downloads=self.download_root.as_ref().ok_or(REJECT)?;
        let root=super::super::super::storage::pin_root(&downloads.path().join("extension-jars"))?;
        let path=root.path().join(format!("{}.jar",pin.sha));
        let mut file=super::super::super::storage::pinned_file(&path,false,true)?;
        if hash_pinned_artifact(&mut file)?!=(pin.sha.into(),pin.size){return Err(REJECT);}
        let rows=self.registry_source_inventory()?;
        let nodes=rows["nodes"].as_array().ok_or(REJECT)?;
        let remote=nodes.iter().filter_map(|row|row["id"].as_str()).filter(|id|*id!="0").map(str::to_owned).collect::<BTreeSet<_>>();
        if nodes.len()!=3||remote!=ids(){return Err(REJECT);}
        Ok(true)
    }
    pub(crate) fn validate_authored_active_factory(&self,w:&AuthoredFactoryWitness)->Result<()>{
        verify_factory(self,w)?;
        if !self.authored_fixture_active()?{return Err(REJECT);}
        Ok(())
    }
    /// Exact authored AddStore only. Consent is supplied by the actor's
    /// actual native confirmation callback, never a renderer flag.
    pub(crate) fn review_authored_fixture_repository(&mut self,action:&ReadAction,w:&AuthoredArtifactWitness,
        confirm:impl FnOnce(&str)->bool)->Result<Value>{
        let p=verify_artifact(self,w)?;
        if !matches!(action,ReadAction::AddStore{index} if index==REPO){return Err(REJECT);}
        let review=self.review_add_store_action(action,&authored_index(p.signer))?;
        let description=format!("Register only the private authored TSUGI test repository?\nRepository: {REPO}\nSigner fingerprint: {}\nNo third-party source is included.",p.signer);
        if !confirm(&description){return Ok(json!({"status":"cancelled"}));}
        let consent=RepositoryConsent{owner:review.owner,review_id:review.id.clone(),index:review.index.clone(),
            digest:review.digest.clone(),signer:review.signer.clone(),approve_signer:true};
        self.commit_reviewed_repository(review,consent)
    }
    /// Exact authored byte witness is generated by the held package verifier.
    /// No network and no publisher classload in this passive stage.
    pub(crate) fn review_authored_fixture_artifact(&self,action:&ReadAction,w:&AuthoredArtifactWitness)->Result<PassiveArtifact>{
        let pin=verify_artifact(self,w)?;
        let target=self.review_jar_target(action)?;
        if target.action!=AdmissionAction::Install||target.target.repo!=REPO||target.target.package!=PKG||
            target.target.signer!=pin.signer||target.target.code!=CODE||target.target.metadata.version!=VERSION||target.target.ids!=ids(){return Err(REJECT);}
        let official=PublishedAsset{owner:self.instance,target:target.target.clone(),sha:pin.sha.into(),size:pin.size,evidence:DigestEvidence::AuthoredFixture};
        let tool=PassiveVerifier{java:w.verifier_java().to_owned(),classpath:w.verifier_classpath().to_owned()};
        let mut passive=self.passive_jar_bytes(action,target,Some(official),w.bytes(),&tool)?;
        checked_candidate(self,&mut passive)?;
        Ok(passive)
    }
    /// Consent for the exact passively verified artifact, before the actual
    /// host starts and enumerates its source factory. Decline returns no token.
    pub(crate) fn approve_authored_fixture(&self,passive:&mut PassiveArtifact,confirm:impl FnOnce(&str)->bool)->Result<Option<AdmissionConsent>>{
        checked_candidate(self,passive)?;
        let c=&passive.candidate;
        let description=format!("Load only the private authored Reader fixture?\nPackage: {}\nVersion: {} ({})\nSigner: {}\nSHA-256: {}\nBytes: {}\nSource IDs: {}",
            c.offer.package,c.offer.metadata.version,c.offer.code,c.offer.signer,c.offer.sha,c.size,c.offer.ids.iter().cloned().collect::<Vec<_>>().join(", "));
        if !confirm(&description){return Ok(None);}
        checked_candidate(self,passive)?;
        let c=&passive.candidate;
        Ok(Some(AdmissionConsent{owner:c.owner,review_id:c.id.clone(),offer:c.offer.clone(),size:c.size,action:c.action,evidence:c.evidence,consumed:false}))
    }
    /// Only the actor's sealed actual PipeHost inventory witness can pair the
    /// passive receipt with a contained factory. No raw inventory JSON accepted.
    pub(crate) fn pair_authored_contained(&self,mut passive:PassiveArtifact,consent:AdmissionConsent,w:&AuthoredFactoryWitness)->Result<AuthoredAdmission>{
        verify_factory(self,w)?;
        checked_candidate(self,&mut passive)?;
        let c=&passive.candidate;
        if consent.consumed||consent.owner!=self.instance||consent.review_id!=c.id||consent.offer!=c.offer||
           consent.size!=c.size||consent.action!=c.action||consent.evidence!=c.evidence{return Err(REJECT);}
        let PassiveArtifact{candidate,jar,root,path,entrypoint}=passive;
        let verified=VerifiedAdmission{owner:candidate.owner,review_id:candidate.id.clone(),offer:candidate.offer.clone(),size:candidate.size,
            evidence:candidate.evidence,jar,root,artifact_path:path,entrypoint,consumed:false};
        Ok(AuthoredAdmission{candidate,consent,verified})
    }
}
