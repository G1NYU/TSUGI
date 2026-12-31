//! Narrow official signed-JAR passive compatibility verification. No source
//! operation, origin grant, generic callback, activation or installed state.
//! Every factory is held in the existing closed-inventory AppContainer path.
use super::*;
use std::{rc::Rc,sync::atomic::{AtomicBool,Ordering}};
const UNAVAILABLE:&str="This extension is not eligible for generic signed-JAR verification.";
fn check_stop(cancel:&AtomicBool)->Result<()>{
    if cancel.load(Ordering::Acquire){Err("Extension verification cancelled.")}else{Ok(())}
}
fn identity(catalog:&NativePolicyCatalog,package:&str,code:i64,ids:&BTreeSet<String>)->Result<()>{
    if !package.starts_with("eu.kanade.tachiyomi.extension.")||crate::read_runtime::extension_package(package).is_err()||
        code<=0||code>i64::from(i32::MAX)||ids.is_empty()||ids.len()>128||ids.iter().any(|id|!source(id))||
        catalog.reserves_identity(package,ids)? {return Err(UNAVAILABLE)}
    Ok(())
}
fn target(catalog:&NativePolicyCatalog,t:&ArtifactTarget)->Result<()>{
    identity(catalog,&t.package,t.code,&t.ids)?;
    if !hex(&t.signer)||!eligible_jar(&t.metadata)||
        !crate::read_runtime::reviewed_keiyoushi_jar(&t.repo,t.metadata.jar_url.as_deref().ok_or(UNAVAILABLE)?){return Err(UNAVAILABLE)}
    Ok(())
}
fn candidate(state:&NativeReaderState,catalog:&NativePolicyCatalog,c:&InstallCandidate)->Result<()>{
    state.recheck_install_candidate(c,&c.id)?;
    identity(catalog,&c.offer.package,c.offer.code,&c.offer.ids)?;
    if c.evidence!=DigestEvidence::Published||!hex(&c.offer.sha)||!hex(&c.offer.signer)||
        c.size==0||c.size>32*1024*1024||!eligible_jar(&c.offer.metadata)||
        !crate::read_runtime::reviewed_keiyoushi_jar(&c.offer.repo,c.offer.metadata.jar_url.as_deref().ok_or(UNAVAILABLE)?){return Err(UNAVAILABLE)}
    Ok(())
}
fn confirm_candidate(state:&NativeReaderState,catalog:&NativePolicyCatalog,c:&InstallCandidate,confirm:impl FnOnce(&str)->bool)->Result<bool>{
    candidate(state,catalog,c)?;
    let description=format!("Verify signed Reader extension compatibility?\nPackage: {}\nVersion: {} ({})\nRepository: {}\nPublisher certificate SHA-256: {}\nPublished JAR SHA-256: {}\nBytes: {}\nDeclared source IDs: {}\nThe isolated host will only verify its complete factory inventory and close. No extension is activated, no source is installed, and no source network permission is granted.",
        c.offer.package,c.offer.metadata.version,c.offer.code,c.offer.repo,c.offer.signer,c.offer.sha,c.size,c.offer.ids.iter().cloned().collect::<Vec<_>>().join(", "));
    if !confirm(&description){return Ok(false)}
    candidate(state,catalog,c)?;
    Ok(true)
}
impl NativeReaderState {
    /// A native-only compatibility probe, not an installation path. The
    /// trusted runtime owns the held catalog. The exact current source offer
    /// must still belong to the approved publisher and official Keiyoushi
    /// transfer route; require a published hash rather than a computed guess.
    /// Never constructs PendingAdmission/VerifiedAdmission, nor calls
    /// activate_verified_candidate. No durable executable receipt escapes.
    pub(crate) fn verify_generic_signed_extension(&self,action:&ReadAction,runtime:Rc<TrustedRuntime>,
        cancel:&AtomicBool,confirm:impl FnOnce(&str)->bool)->Result<Option<Value>>{
        production_profile(self)?;runtime.verify_retained()?;check_stop(cancel)?;
        let catalog=runtime.catalog().ok_or(UNAVAILABLE)?;
        let downloads=self.download_root.as_ref().ok_or(UNAVAILABLE)?;
        let owned_sources=downloads.path().parent().ok_or(UNAVAILABLE)?.join("reader-sources");
        CurrentUser::get()?.verify(&owned_sources,true)?;
        let reviewed=self.review_jar_target(action)?;target(catalog,&reviewed.target)?;
        let url=reviewed.target.metadata.jar_url.as_deref().ok_or(UNAVAILABLE)?;
        let official=crate::read_runtime::official_keiyoushi_jar_metadata(&reviewed.target.repo,url)?;
        if official.url()!=url{return Err(UNAVAILABLE)}
        let expected=official.sha().filter(|s|hex(s)).ok_or("Generic compatibility verification requires an independently published JAR SHA-256.")?;
        if official.size()==0||official.size()>32*1024*1024{return Err(UNAVAILABLE)}
        check_stop(cancel)?;
        let bytes=crate::read_runtime::download_reviewed_keiyoushi_jar(&reviewed.target.repo,url)?;
        if bytes.len()!=official.size()||sha(&bytes)!=expected{return Err(UNAVAILABLE)}
        check_stop(cancel)?;
        let published=PublishedAsset{owner:self.instance,target:reviewed.target.clone(),sha:expected.into(),size:official.size(),evidence:DigestEvidence::Published};
        self.verify_generic_acquired(action,runtime,reviewed,published,bytes,cancel,confirm)
    }
    // Same exact post-transfer path for future native acquisition and the
    // test-only immutable official distribution fixture below. No new action.
    fn verify_generic_acquired(&self,action:&ReadAction,runtime:Rc<TrustedRuntime>,reviewed:ReviewedJarTarget,published:PublishedAsset,
        bytes:Vec<u8>,cancel:&AtomicBool,confirm:impl FnOnce(&str)->bool)->Result<Option<Value>>{
        production_profile(self)?;runtime.verify_retained()?;check_stop(cancel)?;
        let catalog=runtime.catalog().ok_or(UNAVAILABLE)?;
        self.check_jar_target(action,&reviewed)?;target(catalog,&reviewed.target)?;
        check_published(&reviewed,Some(&published))?;
        if published.evidence!=DigestEvidence::Published||published.size!=bytes.len()||published.sha!=sha(&bytes){return Err(UNAVAILABLE)}
        let downloads=self.download_root.as_ref().ok_or(UNAVAILABLE)?;
        let owned_sources=downloads.path().parent().ok_or(UNAVAILABLE)?.join("reader-sources");
        CurrentUser::get()?.verify(&owned_sources,true)?;
        let tool=PassiveVerifier{java:runtime.passive_verifier_java().to_owned(),classpath:runtime.passive_verifier_classpath().to_owned()};
        let mut passive=self.passive_jar_bytes(action,reviewed,Some(published),&bytes,&tool)?;
        drop(bytes);runtime.verify_retained()?;passive.verify_retained()?;check_stop(cancel)?;
        #[cfg(test)] eprintln!("GENERIC_FIXTURE_PASSIVE_SIGNED_MANIFEST_PASSED");
        if !confirm_candidate(self,catalog,&passive.candidate,confirm)?{return Ok(None)}
        passive.verify_retained()?;candidate(self,catalog,&passive.candidate)?;check_stop(cancel)?;
        let c=&passive.candidate;
        // Never set requested_source. The only possible operation is Inventory
        // followed by natural Job closure, not any publisher callback route.
        let id=LaunchIdentity{generation:review_token()?,package:c.offer.package.clone(),signer:c.offer.signer.clone(),sha:c.offer.sha.clone(),size:c.size,
            version:c.offer.metadata.version.clone(),code:c.offer.code,entrypoint:passive.entrypoint.clone(),source_ids:c.offer.ids.clone(),requested_source:None};
        {
            let proof=NativeLaunchProof{id:&id,path:&passive.path,file:&passive.jar};
            #[cfg(test)] eprintln!("GENERIC_FIXTURE_CONTAINED_FACTORY_START");
            let (host,witness)=runtime.clone().launch_source(&proof,&owned_sources,cancel)?;
            if let Some(host)=host{host.close()?;return Err(UNAVAILABLE)}
            if !witness.is_closed_admission(){return Err(UNAVAILABLE)}
            check_factory(&proof,&witness)?;
        }
        runtime.verify_retained()?;passive.verify_retained()?;candidate(self,catalog,&passive.candidate)?;check_stop(cancel)?;
        // Descriptive ephemeral evidence only. Future durable verification
        // state needs separate schema/consent review and selected-source
        // runtime capability proof before any actual Reader route is wired.
        Ok(Some(json!({"status":"verified-not-installed","package":id.package,"versionName":id.version,
            "versionCodeLong":id.code.to_string(),"jarSha256":id.sha,"publisherSha256":id.signer,
            "sourceCount":id.source_ids.len(),"sourceIds":id.source_ids,"factoryVerified":true,
            "candidateInstalled":false,"activationChanged":false,"candidateReadabilityVerified":false,"sourcePermissionsGranted":false})))
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    const REPO:&str="https://github.com/keiyoushi/extensions/raw/repo/index.json";
    const PKG:&str="eu.kanade.tachiyomi.extension.en.tsugigenericfixture";
    // Authored metadata only, never fetched. A realistic route shape is not a
    // published artifact or actual signer/factory proof. This test never runs a JAR.
    const JAR:&str="https://github.com/keiyoushi/extensions/releases/download/fixture/tachiyomi-en.tsugigenericfixture-v1.6.1.jar";
    fn index(signer:&str,code:i64)->Vec<u8>{
        serde_json::to_vec(&json!({"name":"Owned test metadata","signingKey":signer,"extensionList":{"extensions":[{
            "name":"Owned generic fixture","packageName":PKG,"resources":{"jarUrl":JAR},"extensionLib":"1.6",
            "versionCode":code.to_string(),"versionName":"1.6.1","contentWarning":"CONTENT_WARNING_SAFE","sources":[
                {"id":i64::MIN.to_string(),"name":"Fixture English","language":"en","homeUrl":"https://fixture.invalid"},
                {"id":i64::MAX.to_string(),"name":"Fixture French","language":"fr","homeUrl":"https://fixture.invalid"}
            ]}]}})).unwrap()
    }
    fn register(s:&mut NativeReaderState,signer:&str,code:i64,approve:bool)->Result<Value>{
        let r=s.review_repository(REPO,&index(signer,code))?;let id=r.id().to_owned();s.commit_repository(r,&id,approve)
    }
    fn count(s:&NativeReaderState,table:&str)->i64{
        assert!(["extension_active","extension_source","extension_source_policy","extension_source_media_origin"].contains(&table));
        s.db.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get(0)).unwrap()
    }
    #[test]
    #[ignore="requires exact reviewed policy catalogue, no external traffic or publisher execution"]
    fn generic_passive_identity_and_consent_are_separate_from_activation(){
        let catalog_root=std::path::PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_POLICY_QA_ROOT").unwrap());
        let catalog=NativePolicyCatalog::load(&catalog_root).unwrap().unwrap();
        let mut nonce=[0u8;16];getrandom::fill(&mut nonce).unwrap();
        let parent=std::env::temp_dir().join(format!("tsugi-generic-passive-qa-{}",u128::from_ne_bytes(nonce)));
        std::fs::create_dir(&parent).unwrap();
        let profile=parent.join("reading-native");let (mut state,_)=crate::read_native_state_dispatch::open_private_reader(&profile).unwrap();
        let signer="1".repeat(64);let other="2".repeat(64);let action=ReadAction::InstallExtension{package:PKG.into()};
        let ids=BTreeSet::from([i64::MIN.to_string(),i64::MAX.to_string()]);
        assert!(identity(&catalog,PKG,106001,&ids).is_ok());
        assert!(identity(&catalog,"eu.kanade.tachiyomi.extension.en.baetoon",106999,&ids).is_err());
        assert!(identity(&catalog,PKG,106001,&BTreeSet::from(["6907136690809864188".into(),i64::MAX.to_string()])).is_err());
        assert!(identity(&catalog,"eu.kanade.tachiyomi.extension.en.atsumaru",106999,&ids).is_err());
        assert!(identity(&catalog,PKG,106001,&BTreeSet::from(["2327480808438768017".into(),i64::MAX.to_string()])).is_err());
        assert!(identity(&catalog,PKG,106001,&BTreeSet::from(["0".into()])).is_err());
        assert!(identity(&catalog,PKG,106001,&(1..=129).map(|id|id.to_string()).collect()).is_err());
        register(&mut state,&signer,106001,false).unwrap();
        assert!(state.review_jar_target(&action).is_err()); // no publisher permission
        register(&mut state,&signer,106001,true).unwrap();
        let reviewed=state.review_jar_target(&action).unwrap();target(&catalog,&reviewed.target).unwrap();
        assert_eq!(reviewed.target.ids,ids);
        let bytes=b"PK\x03\x04synthetic-not-an-archive";let hash=sha(bytes);
        // Test-only expected asset metadata illustrates identity and consent
        // guards; no real published record nor valid JAR is asserted here.
        let mut c=state.review_install_action(&action,ExpectedArtifact{owner:state.instance,offer:reviewed.target.with_hash(&hash),size:bytes.len(),action:reviewed.action,evidence:DigestEvidence::Published}).unwrap();
        assert!(candidate(&state,&catalog,&c).is_ok());
        assert!(!confirm_candidate(&state,&catalog,&c,|message|{assert!(message.contains(&hash)&&message.contains("No extension is activated"));false}).unwrap());
        assert!(confirm_candidate(&state,&catalog,&c,|_|true).unwrap()); // only a decision, not activation
        c.evidence=DigestEvidence::AuthoredFixture;
        assert!(confirm_candidate(&state,&catalog,&c,|_|panic!("fixture evidence cannot prompt")).is_err());
        c.evidence=DigestEvidence::Published;
        assert!(register(&mut state,&other,106001,true).is_err()); // no silent signer change
        let wrong=PublishedAsset{owner:state.instance,target:reviewed.target.clone(),sha:"3".repeat(64),size:bytes.len(),evidence:DigestEvidence::Published};
        let dummy=PassiveVerifier{java:profile.join("must-not-start.exe"),classpath:profile.join("must-not-start")};
        assert!(state.passive_jar_bytes(&action,reviewed,Some(wrong),bytes,&dummy).is_err()); // digest fails before verifier
        for table in ["extension_active","extension_source","extension_source_policy","extension_source_media_origin"]{assert_eq!(count(&state,table),0)}
        // Existing historical fixture rows only: verify old ownership and
        // downgrade/replaced same-version hash rules remain prior to generic use.
        let old="eu.kanade.tachiyomi.extension.en.tsugihistoricalfixture";
        let metadata=package_json(&c.offer.metadata).unwrap();
        state.db.execute("INSERT INTO extension_active(package,repo,signer,version,code,sha,library,jar_url,entrypoint,metadata) VALUES(?1,?2,?3,'1.6.1',106001,?4,'1.6',?5,'fixture.Factory',?6)",params![old,REPO,signer,hash,JAR,metadata]).unwrap();
        state.db.execute("INSERT INTO extension_source(id,package) VALUES(?1,?2)",params![i64::MIN.to_string(),old]).unwrap();
        assert!(state.review_jar_target(&action).is_err()); // ownership collision
        state.db.execute("DELETE FROM extension_source WHERE package=?1",[old]).unwrap();state.db.execute("DELETE FROM extension_active WHERE package=?1",[old]).unwrap();
        state.db.execute("INSERT INTO extension_active(package,repo,signer,version,code,sha,library,jar_url,entrypoint,metadata) VALUES(?1,?2,?3,'1.6.1',106002,?4,'1.6',?5,'fixture.Factory',?6)",params![PKG,REPO,signer,hash,JAR,metadata]).unwrap();
        let update=ReadAction::UpdateExtension{package:PKG.into()};assert!(state.review_jar_target(&update).is_err()); // downgrade
        state.db.execute("UPDATE extension_active SET code=106001 WHERE package=?1",[PKG]).unwrap();
        assert!(state.resolve_offer(None,PKG,&"4".repeat(64)).is_err()); // replaced same-version digest
        state.db.execute("UPDATE extension_active SET signer=?1,code=106000 WHERE package=?2",params![other,PKG]).unwrap();
        assert!(state.review_jar_target(&update).is_err()); // different existing signer, even newer offer
        assert_eq!(count(&state,"extension_source_policy"),0);assert_eq!(count(&state,"extension_source_media_origin"),0);
        state.db.execute("DELETE FROM extension_active WHERE package=?1",[PKG]).unwrap();
        assert_eq!(count(&state,"extension_active"),0);assert_eq!(count(&state,"extension_source"),0);
        drop(state);std::fs::remove_dir_all(parent).unwrap();
    }
}

// Actual comparative factory QA only. The test owns a fresh disposable
// ordinary hosted worker TEMP, never product/previous profile storage.
#[cfg(test)]
#[path="read_native_generic_factory_fixture.rs"]
mod factory_fixture;
