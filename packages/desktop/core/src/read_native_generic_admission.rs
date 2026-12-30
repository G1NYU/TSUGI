//! Generic trusted signed-JAR admission, separate from the narrower pinned
//! catalog. No actor/renderer route is enabled by this source-only layer.
//! The existing held passive verifier and sealed zero-network factory
//! witness remain the only execution-admission authorities.
use super::*;
use std::sync::atomic::{AtomicBool,Ordering};

const GENERIC_UNAVAILABLE:&str="This extension does not have a supported generic signed-JAR admission route.";
fn stop(cancel:&AtomicBool)->Result<()>{
    if cancel.load(Ordering::Acquire){Err("Extension acquisition cancelled.")}else{Ok(())}
}
#[derive(Clone,Debug,PartialEq,Eq)]
enum TransferRoute{OfficialKeiyoushi,ReviewedDirect{origin:String}}
fn transfer_route(repo:&str,url:&str)->Result<TransferRoute>{
    if crate::read_runtime::official_keiyoushi_index(repo).is_some(){
        if !crate::read_runtime::reviewed_keiyoushi_jar(repo,url){return Err(GENERIC_UNAVAILABLE);}
        return Ok(TransferRoute::OfficialKeiyoushi)
    }
    // A nonofficial index may declare a direct JAR, but it does not grant
    // consent to that destination. Native review before transfer is required.
    crate::read_runtime::native_repository_direct_index(repo).ok_or(GENERIC_UNAVAILABLE)?;
    crate::read_runtime::extension_download(url,".jar")?;
    let origin=crate::read_source_broker::reviewed_repository_jar_origin(url).map_err(|_|GENERIC_UNAVAILABLE)?;
    Ok(TransferRoute::ReviewedDirect{origin})
}
fn generic_identity(catalog:&NativePolicyCatalog,package:&str,code:i64,source_ids:&BTreeSet<String>)->Result<()>{
    catalog.verify_retained()?;
    // Refuse any catalog-owned package or source identity across versions,
    // even when its narrow policy is intentionally unavailable or stale.
    // A corrupted/missing
    // pinned catalog is not generic authority; callers need a held catalog.
    if catalog.reserves_identity(package,source_ids)||code<=0||code>i64::from(i32::MAX)||source_ids.is_empty()||source_ids.len()>128||
        source_ids.iter().any(|id|!source(id)||id=="0")||!crate::read_source_broker::approved_origin::generic_origin_eligible_identity(package,source_ids){
        return Err(GENERIC_UNAVAILABLE);
    }
    Ok(())
}
fn check_target(catalog:&NativePolicyCatalog,t:&ArtifactTarget)->Result<TransferRoute>{
    generic_identity(catalog,&t.package,t.code,&t.ids)?;
    if !hex(&t.signer)||!eligible_jar(&t.metadata){return Err(GENERIC_UNAVAILABLE);}
    transfer_route(&t.repo,t.metadata.jar_url.as_deref().ok_or(GENERIC_UNAVAILABLE)?)
}
fn check_candidate(state:&NativeReaderState,catalog:&NativePolicyCatalog,c:&InstallCandidate)->Result<()>{
    state.recheck_install_candidate(c,&c.id)?;
    generic_identity(catalog,&c.offer.package,c.offer.code,&c.offer.ids)?;
    if c.evidence==DigestEvidence::AuthoredFixture||!eligible_jar(&c.offer.metadata)||!hex(&c.offer.signer)||!hex(&c.offer.sha){return Err(GENERIC_UNAVAILABLE);}
    transfer_route(&c.offer.repo,c.offer.metadata.jar_url.as_deref().ok_or(GENERIC_UNAVAILABLE)?)?;
    Ok(())
}
/// Only a native verified immutable JAR and explicit install review can
/// create this object. No catalog descriptor is needed for an unknown package,
/// and none of its source-origin permissions are granted by this receipt.
pub(crate) struct GenericApprovedArtifact{passive:PassiveArtifact,consent:AdmissionConsent,id:LaunchIdentity}
impl GenericApprovedArtifact{
    pub(crate) fn launch_proof(&mut self)->Result<NativeLaunchProof<'_>>{
        if self.consent.consumed||self.passive.candidate.created.elapsed()>Duration::from_secs(600){return Err(NOT_READY);}
        self.passive.verify_retained()?;
        Ok(NativeLaunchProof{id:&self.id,path:&self.passive.path,file:&self.passive.jar})
    }
}
/// Exact current active generic JAR, retained under private native handles.
/// This is a process identity proof, NOT an origin/callback approval.
pub(crate) struct GenericActiveArtifact{
    owner:[u8;16],repo:String,id:LaunchIdentity,jar:File,root:super::super::super::super::storage::RootPin,path:PathBuf
}
impl GenericActiveArtifact{
    pub(crate) fn source(&self)->&str{self.id.requested_source.as_deref().unwrap_or("")}
    pub(crate) fn package(&self)->&str{&self.id.package}
    pub(crate) fn version_code(&self)->i64{self.id.code}
    pub(crate) fn jar_sha256(&self)->&str{&self.id.sha}
    pub(crate) fn signer_sha256(&self)->&str{&self.id.signer}
    pub(crate) fn launch_proof(&mut self)->Result<NativeLaunchProof<'_>>{
        if self.path.parent()!=Some(self.root.path())||hash_pinned_artifact(&mut self.jar)?!=(self.id.sha.clone(),self.id.size){return Err(NOT_READY);}
        Ok(NativeLaunchProof{id:&self.id,path:&self.path,file:&self.jar})
    }
}
impl NativeReaderState{
    /// Source-only alternative to the existing repository registration. A
    /// signer disclosed by an index is a fingerprint to explicitly review,
    /// not trust. The direct repository metadata fetch is separately approved;
    /// each nonofficial artifact destination will require its own native review.
    pub(crate) fn add_generic_repository(&mut self,action:&ReadAction,cancel:&AtomicBool,
        confirm_origin:impl FnOnce(&str)->bool,confirm_signer:impl FnOnce(&str)->bool)->Result<Value>{
        production_profile(self)?;stop(cancel)?;
        let ReadAction::AddStore{index}=action else{return Err(NOT_READY)};
        let direct=crate::read_runtime::native_repository_direct_index(index).ok_or("Unsupported Reader repository index format.")?;
        let bytes=if crate::read_runtime::official_keiyoushi_index(index).is_some(){
            crate::read_runtime::fetch_public_keiyoushi_index(index)?
        }else{
            if !confirm_origin(&format!("Inspect only this repository's metadata?\nRequested: {index}\nExact direct address: {}\nNo extensions or other origins will be accessed.",direct.as_str())){
                return Ok(json!({"status":"cancelled"}));
            }
            crate::read_source_broker::fetch_reviewed_repository_index(direct.as_str(),cancel)
                .map_err(|_|"The reviewed repository metadata could not be fetched securely.")?
        };
        stop(cancel)?;
        let review=self.review_add_store_action(action,&bytes)?;
        if review.direct!=direct.as_str(){return Err(NOT_READY);}
        let approve=review.signer.as_ref().is_some_and(|s|hex(s))&&review.packages.values().any(|p|
            eligible_jar(p)&&p.jar_url.as_deref().is_some_and(|u|transfer_route(index,u).is_ok()));
        let message=if approve{
            format!("Register repository and approve this publisher certificate for separate signed-JAR installation reviews?\nRepository: {}\nCatalogue: {} packages\nCertificate SHA-256: {}\nAn extension is never activated by registration. Publisher code is untrusted until separately reviewed, and no source network permission is granted.",
                review.index,review.packages.len(),review.signer.as_deref().ok_or(NOT_READY)?)
        }else{
            format!("Register metadata-only Reader repository?\nRepository: {}\nCatalogue: {} packages\nNo supported direct signed JAR is declared. No extension will be activated.",review.index,review.packages.len())
        };
        if !confirm_signer(&message){return Ok(json!({"status":"cancelled"}));}
        stop(cancel)?;
        let consent=RepositoryConsent{owner:review.owner,review_id:review.id.clone(),index:review.index.clone(),
            digest:review.digest.clone(),signer:review.signer.clone(),approve_signer:approve};
        self.commit_reviewed_repository(review,consent)
    }
    /// Native exact acquisition, with independently published size/hash when
    /// available on the official route. For other direct approved JAR URLs
    /// the held bytes must satisfy the exact reviewed signer/manifest before
    /// their computed digest can become consent evidence.
    pub(crate) fn acquire_generic_passive(&self,action:&ReadAction,runtime:&TrustedRuntime,catalog:&NativePolicyCatalog,
        cancel:&AtomicBool,confirm_artifact_origin:impl FnOnce(&str)->bool)->Result<Option<PassiveArtifact>>{
        production_profile(self)?;runtime.verify_retained()?;stop(cancel)?;
        let target=self.review_jar_target(action)?;
        let route=check_target(catalog,&target.target)?;
        let url=target.target.metadata.jar_url.as_deref().ok_or(NOT_READY)?;
        let (bytes,published)=match route{
            TransferRoute::OfficialKeiyoushi=>{
                let official=crate::read_runtime::official_keiyoushi_jar_metadata(&target.target.repo,url)?;
                if official.url()!=url{return Err(NOT_READY);}
                stop(cancel)?;
                let bytes=crate::read_runtime::download_reviewed_keiyoushi_jar(&target.target.repo,url)?;
                if bytes.len()!=official.size(){return Err(NOT_READY);}
                let published=official.sha().map(|sha|PublishedAsset{owner:self.instance,target:target.target.clone(),
                    sha:sha.into(),size:official.size(),evidence:DigestEvidence::Published});
                (bytes,published)
            },
            TransferRoute::ReviewedDirect{origin}=>{
                let description=format!("Download the exact declared signed JAR for passive verification only?\nPackage: {}\nVersion: {}\nRepository: {}\nArtifact origin: {}\nExact address: {}\nNo redirects, credentials or publisher execution.",
                    target.target.package,target.target.code,target.target.repo,origin,url);
                if !confirm_artifact_origin(&description){return Ok(None);}
                stop(cancel)?;self.check_jar_target(action,&target)?;check_target(catalog,&target.target)?;
                let bytes=crate::read_source_broker::fetch_reviewed_repository_jar(url,cancel)
                    .map_err(|_|"The reviewed JAR could not be acquired securely.")?;
                (bytes,None)
            }
        };
        stop(cancel)?;
        let tool=PassiveVerifier{java:runtime.passive_verifier_java().to_owned(),classpath:runtime.passive_verifier_classpath().to_owned()};
        let mut passive=self.passive_jar_bytes(action,target,published,&bytes,&tool)?;
        runtime.verify_retained()?;passive.verify_retained()?;check_candidate(self,catalog,&passive.candidate)?;stop(cancel)?;
        Ok(Some(passive))
    }
    /// This native review is independent of repository trust and artifact
    /// transfer. It is the only constructor for sealed generic launch proof.
    pub(crate) fn approve_generic_install(&self,mut passive:PassiveArtifact,catalog:&NativePolicyCatalog,
        confirm:impl FnOnce(&str)->bool)->Result<Option<GenericApprovedArtifact>>{
        production_profile(self)?;passive.verify_retained()?;
        let c=&passive.candidate;check_candidate(self,catalog,c)?;
        let description=format!("{} signed Reader extension?\nPackage: {}\nVersion: {} ({})\nRepository: {}\nPublisher certificate SHA-256: {}\nJAR SHA-256: {} ({})\nBytes: {}\nDeclared source IDs: {}\nThis generic compatibility tier requires trust in this publisher. The isolated host (not a complete hostile-code sandbox) verifies the complete factory inventory before activation. It has no direct network access; every source needs a separate explicit public-origin approval. No old version permissions transfer automatically.",
            if c.action==AdmissionAction::Install{"Install"}else{"Update"},c.offer.package,c.offer.metadata.version,c.offer.code,c.offer.repo,
            c.offer.signer,c.offer.sha,c.evidence.label(),c.size,c.offer.ids.iter().cloned().collect::<Vec<_>>().join(", "));
        if !confirm(&description){return Ok(None);}
        passive.verify_retained()?;let c=&passive.candidate;check_candidate(self,catalog,c)?;
        let consent=AdmissionConsent{owner:c.owner,review_id:c.id.clone(),offer:c.offer.clone(),size:c.size,action:c.action,evidence:c.evidence,consumed:false};
        let id=LaunchIdentity{generation:review_token()?,package:c.offer.package.clone(),signer:c.offer.signer.clone(),sha:c.offer.sha.clone(),size:c.size,
            version:c.offer.metadata.version.clone(),code:c.offer.code,entrypoint:passive.entrypoint.clone(),source_ids:c.offer.ids.clone(),requested_source:None};
        Ok(Some(GenericApprovedArtifact{passive,consent,id}))
    }
    /// Same actual closed Job0 factory witness as the pinned policy path.
    /// No receipt is constructed from a manifest, test assertion or renderer.
    pub(crate) fn pair_generic_contained(&self,mut approved:GenericApprovedArtifact,catalog:&NativePolicyCatalog,
        witness:&ContainedFactoryWitness)->Result<PendingAdmission>{
        production_profile(self)?;check_candidate(self,catalog,&approved.passive.candidate)?;
        {let proof=approved.launch_proof()?;check_factory(&proof,witness)?;}
        let GenericApprovedArtifact{passive,consent,..}=approved;
        self.recheck_install_candidate(&passive.candidate,&consent.review_id)?;
        let PassiveArtifact{candidate,jar,root,path,entrypoint}=passive;
        let verified=VerifiedAdmission{owner:candidate.owner,review_id:candidate.id.clone(),offer:candidate.offer.clone(),size:candidate.size,
            evidence:candidate.evidence,jar,root,artifact_path:path,entrypoint,consumed:false};
        Ok(PendingAdmission{candidate,consent,verified})
    }
    /// Explicit source selection may start its exact contained host. No
    /// current callback/origin grant exists unless the actor independently
    /// loads its durable exact generic permission and builds a broker.
    pub(crate) fn generic_active_artifact_for_source(&self,catalog:&NativePolicyCatalog,source_id:&str)->Result<GenericActiveArtifact>{
        production_profile(self)?;
        let (package,old,entrypoint,source_ids)=active_record_identity(self,source_id)?;
        generic_identity(catalog,&package,old.code,&source_ids)?;
        transfer_route(&old.repo,old.metadata.jar_url.as_deref().ok_or(NOT_READY)?)?;
        let downloads=self.download_root.as_ref().ok_or(NOT_READY)?;
        let directory=downloads.path().join("extension-jars");
        CurrentUser::get()?.verify_descendant(&directory,true)?;
        let root=super::super::super::super::storage::pin_root(&directory)?;
        let path=root.path().join(format!("{}.jar",old.sha));
        let mut jar=super::super::super::super::storage::pinned_file(&path,false,true)?;
        let (sha,size)=hash_pinned_artifact(&mut jar)?;
        if sha!=old.sha{return Err(NOT_READY);}
        let id=LaunchIdentity{generation:review_token()?,package,signer:old.signer,sha,size,version:old.metadata.version,
            code:old.code,entrypoint,source_ids,requested_source:Some(source_id.to_owned())};
        Ok(GenericActiveArtifact{owner:self.instance,repo:old.repo,id,jar,root,path})
    }
    pub(crate) fn validate_generic_active(&self,artifact:&GenericActiveArtifact,catalog:&NativePolicyCatalog)->Result<()>{
        production_profile(self)?;
        if artifact.owner!=self.instance{return Err(NOT_READY);}
        let source_id=artifact.id.requested_source.as_deref().ok_or(NOT_READY)?;
        let (pkg,old,entrypoint,ids)=active_record_identity(self,source_id)?;
        generic_identity(catalog,&pkg,old.code,&ids)?;
        transfer_route(&old.repo,old.metadata.jar_url.as_deref().ok_or(NOT_READY)?)?;
        if pkg!=artifact.id.package||old.repo!=artifact.repo||old.signer!=artifact.id.signer||old.sha!=artifact.id.sha||
           old.code!=artifact.id.code||old.metadata.version!=artifact.id.version||entrypoint!=artifact.id.entrypoint||ids!=artifact.id.source_ids{return Err(NOT_READY);}
        Ok(())
    }
    pub(crate) fn validate_generic_factory(&self,artifact:&mut GenericActiveArtifact,catalog:&NativePolicyCatalog,
        witness:&ContainedFactoryWitness)->Result<()>{
        self.validate_generic_active(artifact,catalog)?;
        check_factory(&artifact.launch_proof()?,witness)
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn generic_transfer_requires_exact_public_jar_no_artifact_fallback(){
        let official="https://github.com/keiyoushi/extensions/raw/repo/index.pb";
        let jar="https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.mangakakalot-v1.6.33.jar";
        assert_eq!(transfer_route(official,jar).unwrap(),TransferRoute::OfficialKeiyoushi);
        assert!(transfer_route(official,"https://other.example.org/extension.jar").is_err());
        let index="https://fixture.example.org/index.pb";
        assert_eq!(transfer_route(index,"https://packages.example.org/extensions/signed.jar").unwrap(),TransferRoute::ReviewedDirect{origin:"https://packages.example.org".into()});
        for url in ["https://packages.example.org/extension.apk","http://packages.example.org/extension.jar",
            "https://user:fixture@packages.example.org/extension.jar","https://packages.example.org/extension.jar?token=fixture",
            "https://127.0.0.1/extension.jar","https://packages.internal/extension.jar","https://packages.example.org/a/../extension.jar"]{
            assert!(transfer_route(index,url).is_err(),"{url}");
        }
    }
    #[test]
    #[ignore="requires exact private catalog and authored signed registry fixture"]
    fn generic_passive_consent_does_not_activate_or_authorize_origins(){
        use crate::read_native_state::registry::tests::{fixture_index_at,register,PKG};
        let catalog_root=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_POLICY_QA_ROOT").unwrap());
        let catalog=NativePolicyCatalog::load(&catalog_root).unwrap().unwrap();
        let fixture=PathBuf::from(std::env::var_os("TSUGI_REGISTRY_FIXTURE_ROOT").unwrap());
        let runtime_root=PathBuf::from(std::env::var_os("TSUGI_NATIVE_READER_RUNTIME_QA_ROOT").unwrap());
        let signer=fs::read_to_string(fixture.join("signer.txt")).unwrap().trim().to_owned();
        let data=fs::read(fixture.join("v1.jar")).unwrap();
        let parent=crate::read_native_state::tests::TestDir::new();
        let owned_runtime=parent.path().join("reader-runtime");
        let user=CurrentUser::get().unwrap();user.create_root(&owned_runtime).unwrap();user.verify(&owned_runtime,true).unwrap();
        let runtime=TrustedRuntime::open_or_prepare(&runtime_root,&owned_runtime).unwrap();
        runtime.verify_retained().unwrap();
        let verifier=PassiveVerifier{java:runtime.passive_verifier_java().to_owned(),classpath:runtime.passive_verifier_classpath().to_owned()};
        let (mut state,_)=crate::read_native_state_dispatch::open_private_reader(&parent.path().join("generic-native-artifact")).unwrap();
        let repo="https://fixture.example.org/index.pb";
        let url="https://packages.example.org/authored/extension.jar";
        let ids=[i64::MIN,i64::MAX];
        register(&mut state,repo,&fixture_index_at(&signer,PKG,106001,&ids,url),true);
        let action:ReadAction=serde_json::from_value(json!({"kind":"install-extension","package":PKG})).unwrap();
        let passive=|state:&NativeReaderState|{
            let target=state.review_jar_target(&action).unwrap();
            assert!(check_target(&catalog,&target.target).is_ok());
            // These are actual owned signed fixture bytes; no transport and
            // no classloading. Computed digest follows real passive proof.
            state.passive_jar_bytes(&action,target,None,&data,&verifier).unwrap()
        };
        assert!(state.approve_generic_install(passive(&state),&catalog,|_|false).unwrap().is_none());
        assert!(active(&state,PKG).unwrap().is_none());
        let mut approved=state.approve_generic_install(passive(&state),&catalog,|message|
            message.contains(&signer)&&message.contains(&sha(&data))&&message.contains("separate explicit public-origin approval")).unwrap().unwrap();
        {
            let proof=approved.launch_proof().unwrap();
            assert_eq!(proof.package(),PKG);assert_eq!(proof.jar_sha(),sha(&data));assert_eq!(proof.signer_sha(),signer);
            assert_eq!(proof.source_ids(),&ids.iter().map(i64::to_string).collect::<BTreeSet<_>>());
            assert!(proof.requested_source().is_none());
        }
        // Consent and passive verifier are not an activation receipt. Only
        // the actual closed contained factory witness can reach pair/commit.
        assert!(active(&state,PKG).unwrap().is_none());
        assert_eq!(state.registry_source_inventory().unwrap()["totalCount"],1);
        assert!(state.generic_active_artifact_for_source(&catalog,&i64::MIN.to_string()).is_err());
        let permission_count:i64=state.db.query_row("SELECT count(*) FROM extension_source_policy",[],|row|row.get(0)).unwrap();
        assert_eq!(permission_count,0);
        // A refresh/changed reviewed offer cannot consume earlier consent.
        register(&mut state,repo,&fixture_index_at(&signer,PKG,106002,&ids,url),false);
        assert!(check_candidate(&state,&catalog,&approved.passive.candidate).is_err());
        assert!(active(&state,PKG).unwrap().is_none());
        runtime.verify_retained().unwrap();
    }

}
