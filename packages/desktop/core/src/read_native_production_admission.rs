//! Native production admission authority, enabled only by a future reviewed
//! native-reader build. The renderer never supplies an artifact, hash, path,
//! approval flag or source inventory. The contained runtime owns its witness.
use super::*;
use crate::read_native_host_runtime::{TrustedRuntime,NativePolicyCatalog,ContainedFactoryWitness};
use crate::read_source_broker::manifest::PolicyDescriptor;
#[path="read_native_source_permission.rs"]
mod permission;
pub(crate) use permission::{NativePolicyApproval,NativeMediaOriginApproval};
const NOT_READY:&str="The Reader extension approval or source inventory changed. Review it again.";

struct LaunchIdentity{
    generation:String,package:String,signer:String,sha:String,size:usize,version:String,code:i64,
    entrypoint:String,source_ids:BTreeSet<String>,requested_source:Option<String>,
}
/// The only production runtime launch input. Private fields bind exact held
/// bytes and reviewed identity; no constructor accepts renderer fields.
pub(crate) struct NativeLaunchProof<'a>{id:&'a LaunchIdentity,path:&'a Path,file:&'a File}
impl NativeLaunchProof<'_>{
    pub(crate) fn launch_generation(&self)->&str{&self.id.generation}
    pub(crate) fn package(&self)->&str{&self.id.package}
    pub(crate) fn signer_sha(&self)->&str{&self.id.signer}
    pub(crate) fn jar_sha(&self)->&str{&self.id.sha}
    pub(crate) fn jar_size(&self)->usize{self.id.size}
    pub(crate) fn version_name(&self)->&str{&self.id.version}
    pub(crate) fn version_code(&self)->i64{self.id.code}
    pub(crate) fn entrypoint(&self)->&str{&self.id.entrypoint}
    pub(crate) fn source_ids(&self)->&BTreeSet<String>{&self.id.source_ids}
    pub(crate) fn requested_source(&self)->Option<&str>{self.id.requested_source.as_deref()}
    pub(crate) fn jar_path(&self)->&Path{self.path}
    pub(crate) fn jar_file(&self)->&File{self.file}
}
/// User approved the exact passively verified candidate. The original held
/// file/root remain pinned while the isolated host validates its factory.
pub(crate) struct ApprovedPassiveArtifact{passive:PassiveArtifact,consent:AdmissionConsent,id:LaunchIdentity,policy_catalog_digest:[u8;32]}
impl ApprovedPassiveArtifact{
    pub(crate) fn launch_proof(&mut self)->Result<NativeLaunchProof<'_>>{
        if self.consent.consumed||self.passive.candidate.created.elapsed()>Duration::from_secs(600){return Err(NOT_READY);}
        self.passive.verify_retained()?;
        Ok(NativeLaunchProof{id:&self.id,path:&self.passive.path,file:&self.passive.jar})
    }
}
/// Prior atomic native activation; exact stored digest is checked again
/// before any process can execute the requested source.
pub(crate) struct ActiveArtifact{
    owner:[u8;16],repo:String,id:LaunchIdentity,jar:File,root:super::super::super::storage::RootPin,path:PathBuf,policy:NativePolicyApproval
}
impl ActiveArtifact{
    pub(crate) fn policy_approval(&self)->&NativePolicyApproval{&self.policy}
    pub(crate) fn launch_proof(&mut self)->Result<NativeLaunchProof<'_>>{
        if self.path.parent()!=Some(self.root.path())||hash_pinned_artifact(&mut self.jar)?!=(self.id.sha.clone(),self.id.size){return Err(NOT_READY);}
        Ok(NativeLaunchProof{id:&self.id,path:&self.path,file:&self.jar})
    }
}
/// Native actor retains this on database failure; successful commit burns
/// both exact approvals. An old active version remains unchanged until then.
pub(crate) struct PendingAdmission{candidate:InstallCandidate,consent:AdmissionConsent,verified:VerifiedAdmission}
impl PendingAdmission{
    pub(crate) fn package(&self)->&str{&self.candidate.offer.package}
    pub(crate) fn is_update(&self)->bool{self.candidate.action==AdmissionAction::Update}
    /// Native actor must cancel/reap the exact old package host before an
    /// update commit; the state actor is single-owner and never kills processes.
    pub(crate) fn commit(&mut self,state:&mut NativeReaderState)->Result<Value>{
        state.activate_verified_candidate(&self.candidate,&mut self.consent,&mut self.verified)?;
        Ok(json!({"status":"installed","package":self.candidate.offer.package,
          "versionName":self.candidate.offer.metadata.version,"versionCodeLong":self.candidate.offer.code.to_string(),
          "action":self.candidate.action.label()}))
    }
}
fn production_profile(state:&NativeReaderState)->Result<()>{
    if !state.private||state.download_root.is_none(){return Err(NOT_READY);}
    // The production route must never adopt the authored experiment profile.
    let root=state.download_root.as_ref().ok_or(NOT_READY)?.path();
    if root.ancestors().any(|p|p.file_name().and_then(|n|n.to_str()).is_some_and(|n|
       matches!(n,"native-reader-authored-admission-v1"|"native-reader-fixture-v2"|"native-reader-fixture-v3")||
       n.starts_with("TSUGI-native-reader-fixture-"))){return Err(NOT_READY);}
    Ok(())
}
fn check_factory(proof:&NativeLaunchProof<'_>,w:&ContainedFactoryWitness)->Result<()>{
    if w.launch_generation()!=proof.launch_generation()||w.package()!=proof.package()||w.version_code()!=proof.version_code()||
       w.version_name()!=proof.version_name()||w.signer_sha()!=proof.signer_sha()||w.jar_sha()!=proof.jar_sha()||
       w.jar_size()!=proof.jar_size()||w.entrypoint()!=proof.entrypoint()||w.source_ids()!=proof.source_ids()||w.jar_path()!=proof.jar_path()||
       w.requested_source()!=proof.requested_source()||w.is_closed_admission()!=proof.requested_source().is_none(){return Err(NOT_READY);}
    // Real process/AC generation, complete typed inventory, exact held file
    // identity and clean process/job witness come only from the host runtime.
    w.matches_held_artifact(proof.jar_file())?;
    w.verify_process_witness()
}
fn check_current_catalog(catalog:&NativePolicyCatalog,c:&InstallCandidate,descriptors:&[PolicyDescriptor])->Result<()>{
    catalog.verify_retained()?;
    permission::validate_candidate_descriptors(c,descriptors)?;
    let current=catalog.descriptors_for(&c.offer.package,c.offer.code,permission::sha_bytes(&c.offer.sha)?,&c.offer.ids)
        .map_err(|_|NOT_READY)?;
    permission::validate_candidate_descriptors(c,&current)?;
    if current[0].catalog_digest()!=descriptors[0].catalog_digest(){return Err(NOT_READY);}
    Ok(())
}
fn active_record(state:&NativeReaderState,source_id:&str)->Result<(String,Active,String,BTreeSet<String>)>{
    if !source(source_id){return Err(NOT_READY);}
    let pkg:String=db(state.db.query_row("SELECT package FROM extension_source WHERE id=?1",[source_id],|r|r.get(0)))?;
    let old=active(state,&pkg)?.ok_or(NOT_READY)?;
    let url=old.metadata.jar_url.as_deref().ok_or(NOT_READY)?;
    if !crate::read_runtime::reviewed_keiyoushi_jar(&old.repo,url)||!hex(&old.sha)||!hex(&old.signer)||
       old.code>i64::from(i32::MAX)||old.metadata.sources.len()>128{return Err(NOT_READY);}
    let trusted:bool=db(state.db.query_row("SELECT EXISTS(SELECT 1 FROM extension_repo WHERE index_url=?1 AND registered=1 AND signer=?2 AND approved_signer=?2)",params![old.repo,old.signer],|r|r.get(0)))?;
    if !trusted{return Err("The repository signer is no longer approved.");}
    let entrypoint:String=db(state.db.query_row("SELECT entrypoint FROM extension_active WHERE package=?1",[&pkg],|r|r.get(0)))?;
    if !java_entrypoint(&entrypoint){return Err(NOT_READY);}
    let mut q=db(state.db.prepare("SELECT id FROM extension_source WHERE package=?1 ORDER BY id LIMIT 257"))?;
    let rows=db(q.query_map([&pkg],|r|r.get::<_,String>(0)))?;
    let stored=db(rows.collect::<rusqlite::Result<BTreeSet<_>>>())?;
    if stored!=ids(&old.metadata)||stored.len()>256||!stored.contains(source_id){return Err(NOT_READY);}
    Ok((pkg,old,entrypoint,stored))
}
impl NativeReaderState{

    /// Actual typed Extensions projection uses the same trusted pinned
    /// catalog availability as install admission; no Java process is needed.
    pub(crate) fn extensions_with_catalog(&self,action:ReadAction,catalog:Option<&NativePolicyCatalog>)->Result<Value>{
        production_profile(self)?;if let Some(catalog)=catalog{catalog.verify_retained()?;}
        let ReadAction::Extensions{offset,query,store,language,languages,installed,updates_only,obsolete_only,content_warning,reviewed_only}=action else{return Err(NOT_READY);};
        let languages=languages.unwrap_or_else(||language.into_iter().collect());
        let available=|package:&str,code:i64,ids:&BTreeSet<String>|catalog.and_then(|c|c.reviewed_routes(package,code,ids));
        self.extension_catalogue_checked(offset,query.as_deref().unwrap_or(""),store.as_deref(),&languages,installed,
            updates_only,obsolete_only,content_warning,Some(&available),reviewed_only)
    }
    /// Registry inventory stays native; live source capability is separately
    /// verified by the contained factory and exact durable source permission.
    pub(crate) fn inventory_with_catalog(&self,catalog:Option<&NativePolicyCatalog>)->Result<Value>{
        production_profile(self)?;if let Some(catalog)=catalog{catalog.verify_retained()?;}
        let available=|package:&str,code:i64,ids:&BTreeSet<String>|catalog.and_then(|c|c.reviewed_routes(package,code,ids));
        let mut inventory=self.registry_source_inventory_checked(Some(&available))?;
        let nodes=inventory["nodes"].as_array_mut().ok_or(NOT_READY)?;
        for node in nodes.iter_mut(){
            let id=node["id"].as_str().ok_or(NOT_READY)?;
            if id=="0"{continue;}
            // A persisted row is not a current executable policy; descriptor
            // digest and exact active artifact are revalidated on source use.
            let recorded:bool=db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM extension_source_policy p JOIN extension_source s ON s.id=p.source_id JOIN extension_active a ON a.package=s.package
                WHERE p.source_id=?1 AND p.package=a.package AND p.version_code=a.code AND lower(hex(p.jar_sha))=a.sha)",[id],|r|r.get(0)))?;
            let fixture_popular=catalog.and_then(|c|{
                active_record(self,id).ok().and_then(|(package,old,_,ids)|
                    permission::sha_bytes(&old.sha).ok().and_then(|sha|
                        c.source_fixture_popular(&package,old.code,sha,&ids,id)))
            });
            if let Some(popular)=fixture_popular{
                node["nativePageEvidence"]=json!("authored-fixture");
                node["nativePopularSupported"]=json!(popular);
            }
            node["permissionRecordedForVersion"]=json!(recorded);
            node["networkPolicyVerified"]=json!(false);
        }
        Ok(inventory)
    }
    /// Resolve only the exact current active source and independently pinned
    /// catalog. No Java wake, source-id guessing or publisher metadata trust.
    pub(crate) fn descriptor_for_source(&self,catalog:&NativePolicyCatalog,source_id:&str)->Result<Option<PolicyDescriptor>>{
        production_profile(self)?;catalog.verify_retained()?;
        let (package,old,_,ids)=active_record(self,source_id)?;
        if !catalog.has_reviewed_package_sources(&package,old.code,&ids){return Ok(None);}
        let descriptors=match catalog.descriptors_for(&package,old.code,permission::sha_bytes(&old.sha)?,&ids){
            Ok(found)=>found,Err(_)=>{catalog.verify_retained()?;return Ok(None);},
        };
        let source=source_id.parse::<i64>().map_err(|_|NOT_READY)?;
        let mut matches=descriptors.into_iter().filter(|d|d.source()==source);
        let selected=matches.next();
        if matches.next().is_some(){return Err(NOT_READY);}
        Ok(selected)
    }
    /// Exact native Uninstall after the actor's explicit confirmation and
    /// cancel/reap of the package's live source host. Deactivate rather than
    /// deleting ownership: saved source-qualified reading state must never
    /// become associated with a different package or signer.
    pub(crate) fn uninstall_native_extension(&mut self,action:&ReadAction)->Result<Value>{
        production_profile(self)?;
        let ReadAction::UninstallExtension{package}=action else{return Err(NOT_READY);};
        let old=active(self,package)?.ok_or("This extension is not installed.")?;
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        db(tx.execute("DELETE FROM extension_source_media_origin WHERE package=?1",[package]))?;
        db(tx.execute("DELETE FROM extension_source_policy WHERE package=?1",[package]))?;
        if db(tx.execute("UPDATE extension_active SET installed=0 WHERE package=?1 AND installed=1 AND code=?2 AND sha=?3 AND signer=?4",
            params![package,old.code,old.sha,old.signer]))?!=1{return Err(NOT_READY);}
        db(tx.commit())?;
        Ok(json!({"status":"uninstalled","package":package,"versionCodeLong":old.code.to_string(),"retainedData":true}))
    }
    /// Actual typed AddStore user action. The exact public Keiyoushi route
    /// permits reviewed JAR execution only after separate native consent.
    /// Other compatible indexes require explicit direct-origin permission
    /// before metadata-only access; never grant unreviewed publisher execution.
    pub(crate) fn add_native_repository(&mut self,action:&ReadAction,cancel:&std::sync::atomic::AtomicBool,
        confirm_origin:impl FnOnce(&str)->bool,confirm_review:impl FnOnce(&str)->bool)->Result<Value>{
        production_profile(self)?;
        if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Repository inspection cancelled.");}
        let ReadAction::AddStore{index}=action else{return Err(NOT_READY);};
        let direct=crate::read_runtime::native_repository_direct_index(index).ok_or("Unsupported Reader repository index format.")?;
        let official=crate::read_runtime::official_keiyoushi_index(index).is_some();
        let bytes=if official{crate::read_runtime::fetch_public_keiyoushi_index(index)?}else{
            let description=format!("Inspect only the metadata of this Reader repository?\nRequested index: {index}\nExact direct address: {}\nNo extensions, credentials or other origins will be accessed.",direct.as_str());
            if !confirm_origin(&description){return Ok(json!({"status":"cancelled"}));}
            crate::read_source_broker::fetch_reviewed_repository_index(direct.as_str(),cancel)
                .map_err(|_|"The reviewed repository metadata could not be fetched securely.")?
        };
        if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Repository inspection cancelled.");}
        let review=self.review_add_store_action(action,&bytes)?;
        if review.direct!=direct.as_str(){return Err(NOT_READY);}
        let signer=review.signer.as_ref().filter(|s|hex(s));
        let executable=official&&review.packages.values().any(|p|eligible_jar(p)&&p.jar_url.as_deref().is_some_and(|url|crate::read_runtime::reviewed_keiyoushi_jar(index,url)));
        let approve=signer.is_some()&&executable;
        let description=format!("Register Reader repository?\nRepository: {}\nCatalogue: {} packages\n{}",
            review.index,review.packages.len(),if approve{format!("Publisher certificate SHA-256: {}\nApprove this signer for separate per-extension reviews?",signer.unwrap())}
            else{format!("Metadata only. {} No extension is activated.",
                if !official{"This origin does not yet have a reviewed native execution policy."}else{"No supported JAR/publisher proof is available."})});
        if !confirm_review(&description){return Ok(json!({"status":"cancelled"}));}
        if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Repository inspection cancelled.");}
        let consent=RepositoryConsent{owner:review.owner,review_id:review.id.clone(),index:review.index.clone(),
            digest:review.digest.clone(),signer:review.signer.clone(),approve_signer:approve};
        self.commit_reviewed_repository(review,consent)
    }
    /// Explicit refresh only for registered direct origins already approved
    /// for metadata. No redirected/delegated origin or new signer approval.
    pub(crate) fn refresh_native_repositories(&mut self,action:&ReadAction,cancel:&std::sync::atomic::AtomicBool)->Result<Value>{
        production_profile(self)?;
        if !matches!(action,ReadAction::RefreshExtensions){return Err(NOT_READY);}
        let indices={
            let mut query=db(self.db.prepare("SELECT index_url,direct_url FROM extension_repo WHERE registered=1 ORDER BY index_url LIMIT 33"))?;
            let rows=db(query.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))))?;
            db(rows.collect::<rusqlite::Result<Vec<_>>>())?
        };
        if indices.len()>32{return Err(NOT_READY);}
        let mut count=0usize;
        for (index,approved_direct) in indices{
            if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Repository refresh cancelled.");}
            let direct=crate::read_runtime::native_repository_direct_index(&index).ok_or(NOT_READY)?;
            if direct.as_str()!=approved_direct{return Err("The repository direct address changed. Review it again.");}
            let bytes=if crate::read_runtime::official_keiyoushi_index(&index).is_some(){crate::read_runtime::fetch_public_keiyoushi_index(&index)?}
            else{crate::read_source_broker::fetch_reviewed_repository_index(direct.as_str(),cancel)
                .map_err(|_|"The reviewed repository metadata could not be fetched securely.")?};
            if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Repository refresh cancelled.");}
            let review=self.review_repository(&index,&bytes)?;
            if review.direct!=approved_direct{return Err(NOT_READY);}
            let consent=RepositoryConsent{owner:review.owner,review_id:review.id.clone(),index:review.index.clone(),
                digest:review.digest.clone(),signer:review.signer.clone(),approve_signer:false};
            self.commit_reviewed_repository(review,consent)?;count+=1;
        }
        Ok(json!({"status":"refreshed","repositories":count}))
    }
    /// Acquire from the exact current official JAR offer. The public GitHub
    /// asset record is mandatory; if its digest is explicitly absent the
    /// candidate uses signer-verified computed SHA, never a fabricated one.
    pub(crate) fn acquire_keiyoushi_passive(&self,action:&ReadAction,runtime:&TrustedRuntime,catalog:&NativePolicyCatalog,cancel:&std::sync::atomic::AtomicBool)->Result<(PassiveArtifact,Vec<PolicyDescriptor>)>{
        production_profile(self)?;
        runtime.verify_retained()?;catalog.verify_retained()?;
        if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Extension acquisition cancelled.");}
        let target=self.review_jar_target(action)?;
        let url=target.target.metadata.jar_url.as_deref().ok_or(NOT_READY)?;
        if !crate::read_runtime::reviewed_keiyoushi_jar(&target.target.repo,url){return Err("This repository has no supported reviewed JAR. APK conversion is not available.");}
        if target.target.code>i64::from(i32::MAX)||target.target.ids.len()>128{return Err("This extension manifest exceeds native host identity limits.");}
        if !catalog.has_reviewed_package_sources(&target.target.package,target.target.code,&target.target.ids){
            return Err("This package/version/source set does not yet have a reviewed native source policy.");
        }
        let official=crate::read_runtime::official_keiyoushi_jar_metadata(&target.target.repo,url)?;
        if official.url()!=url{return Err(NOT_READY);}
        let descriptors=if let Some(expected)=official.sha(){
            let sha=permission::sha_bytes(expected)?;
            let found=catalog.descriptors_for(&target.target.package,target.target.code,sha,&target.target.ids)
                .map_err(|_|"The published JAR has no reviewed native source policy.")?;
            permission::validate_descriptors(&target.target.package,target.target.code,sha,&target.target.ids,&found)?;
            Some(found)
        }else{None};
        if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Extension acquisition cancelled.");}
        let bytes=crate::read_runtime::download_reviewed_keiyoushi_jar(&target.target.repo,url)?;
        if bytes.len()!=official.size(){return Err(NOT_READY);}
        if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Extension acquisition cancelled.");}
        let published=official.sha().map(|sha|PublishedAsset{owner:self.instance,target:target.target.clone(),
            sha:sha.into(),size:official.size(),evidence:DigestEvidence::Published});
        let tool=PassiveVerifier{java:runtime.passive_verifier_java().to_owned(),classpath:runtime.passive_verifier_classpath().to_owned()};
        let mut passive=self.passive_jar_bytes(action,target,published,&bytes,&tool)?;
        runtime.verify_retained()?;catalog.verify_retained()?;passive.verify_retained()?;
        if cancel.load(std::sync::atomic::Ordering::Acquire){return Err("Extension acquisition cancelled.");}
        let c=&passive.candidate;
        let descriptors=match descriptors{
            Some(found)=>found,
            None=>catalog.descriptors_for(&c.offer.package,c.offer.code,permission::sha_bytes(&c.offer.sha)?,&c.offer.ids)
                .map_err(|_|"The signer-verified JAR has no reviewed native source policy.")?,
        };
        permission::validate_candidate_descriptors(c,&descriptors)?;
        Ok((passive,descriptors))
    }
    /// Separate native user confirmation after held passive verification,
    /// before the publisher class is ever loaded in the isolated runtime.
    pub(crate) fn approve_install(&self,mut passive:PassiveArtifact,catalog:&NativePolicyCatalog,descriptors:&[PolicyDescriptor],confirm:impl FnOnce(&str)->bool)->Result<Option<ApprovedPassiveArtifact>>{
        production_profile(self)?;
        passive.verify_retained()?;
        let c=&passive.candidate;
        self.recheck_install_candidate(c,&c.id)?;
        if c.evidence==DigestEvidence::AuthoredFixture||!crate::read_runtime::reviewed_keiyoushi_jar(&c.offer.repo,c.offer.metadata.jar_url.as_deref().ok_or(NOT_READY)?){return Err(NOT_READY);}
        check_current_catalog(catalog,c,descriptors)?;
        let description=format!("{} Reader extension?\nPackage: {}\nVersion: {} ({})\nRepository: {}\nPublisher certificate SHA-256: {}\nJAR SHA-256: {} ({})\nBytes: {}\nDeclared source IDs: {}\nThe isolated host verifies the complete factory inventory before activation. Each source needs separate native metadata/media origin permission before network use.",
            if c.action==AdmissionAction::Install{"Install"}else{"Update"},c.offer.package,c.offer.metadata.version,c.offer.code,c.offer.repo,
            c.offer.signer,c.offer.sha,c.evidence.label(),c.size,c.offer.ids.iter().cloned().collect::<Vec<_>>().join(", "));
        if !confirm(&description){return Ok(None);}
        passive.verify_retained()?;
        let c=&passive.candidate;
        self.recheck_install_candidate(c,&c.id)?;
        check_current_catalog(catalog,c,descriptors)?;
        let consent=AdmissionConsent{owner:c.owner,review_id:c.id.clone(),offer:c.offer.clone(),size:c.size,action:c.action,evidence:c.evidence,consumed:false};
        let id=LaunchIdentity{generation:review_token()?,package:c.offer.package.clone(),signer:c.offer.signer.clone(),sha:c.offer.sha.clone(),size:c.size,
            version:c.offer.metadata.version.clone(),code:c.offer.code,entrypoint:passive.entrypoint.clone(),source_ids:c.offer.ids.clone(),requested_source:None};
        Ok(Some(ApprovedPassiveArtifact{passive,consent,id,policy_catalog_digest:descriptors[0].catalog_digest()}))
    }
    /// Pair only the sealed actual contained factory witness. A failed
    /// inventory or binding check cannot mutate native installed state.
    pub(crate) fn pair_contained(&self,mut approved:ApprovedPassiveArtifact,catalog:&NativePolicyCatalog,descriptors:&[PolicyDescriptor],w:&ContainedFactoryWitness)->Result<PendingAdmission>{
        production_profile(self)?;
        check_current_catalog(catalog,&approved.passive.candidate,descriptors)?;
        if descriptors[0].catalog_digest()!=approved.policy_catalog_digest{return Err(NOT_READY);}
        {
            let proof=approved.launch_proof()?;
            check_factory(&proof,w)?;
        }
        let ApprovedPassiveArtifact{passive,consent,..}=approved;
        self.recheck_install_candidate(&passive.candidate,&consent.review_id)?;
        let PassiveArtifact{candidate,jar,root,path,entrypoint}=passive;
        let verified=VerifiedAdmission{owner:candidate.owner,review_id:candidate.id.clone(),offer:candidate.offer.clone(),size:candidate.size,
            evidence:candidate.evidence,jar,root,artifact_path:path,entrypoint,consumed:false};
        Ok(PendingAdmission{candidate,consent,verified})
    }
    /// Restart: exact signed source ownership and current reviewed signer,
    /// exact active held JAR hash and no unreviewed alternate/source fallback.
    pub(crate) fn active_artifact_for_source(&self,policy:NativePolicyApproval)->Result<ActiveArtifact>{
        production_profile(self)?;
        permission::check_stored_policy(self,&policy)?;
        let source_id=policy.source().to_string();
        let (package,old,entrypoint,source_ids)=active_record(self,&source_id)?;
        let downloads=self.download_root.as_ref().ok_or(NOT_READY)?;
        let directory=downloads.path().join("extension-jars");
        CurrentUser::get()?.verify_descendant(&directory,true)?;
        let root=super::super::super::storage::pin_root(&directory)?;
        let path=root.path().join(format!("{}.jar",old.sha));
        let mut jar=super::super::super::storage::pinned_file(&path,false,true)?;
        let (sha,size)=hash_pinned_artifact(&mut jar)?;
        if sha!=old.sha{return Err(NOT_READY);}
        let id=LaunchIdentity{generation:review_token()?,package,signer:old.signer,sha,size,version:old.metadata.version,
            code:old.code,entrypoint,source_ids,requested_source:Some(source_id)};
        Ok(ActiveArtifact{owner:self.instance,repo:old.repo,id,jar,root,path,policy})
    }
    /// Before each operation/callback grant, use the currently trusted exact
    /// descriptor and recheck durable permission. On failure native actor
    /// must stop/reap its source host, not continue with cached permissions.
    pub(crate) fn validate_active_permission(&self,artifact:&ActiveArtifact,descriptor:&PolicyDescriptor)->Result<()>{
        production_profile(self)?;
        if artifact.owner!=self.instance{return Err(NOT_READY);}
        permission::validate_descriptor_approval(self,descriptor,&artifact.policy)?;
        permission::check_stored_policy(self,&artifact.policy)
    }
    pub(crate) fn validate_active_factory(&self,artifact:&mut ActiveArtifact,w:&ContainedFactoryWitness)->Result<()>{
        production_profile(self)?;
        if artifact.owner!=self.instance{return Err(NOT_READY);}
        permission::check_stored_policy(self,&artifact.policy)?;
        let source_id=artifact.id.requested_source.as_deref().ok_or(NOT_READY)?;
        let (pkg,old,entrypoint,ids)=active_record(self,source_id)?;
        if pkg!=artifact.id.package||old.repo!=artifact.repo||old.signer!=artifact.id.signer||old.sha!=artifact.id.sha||
           old.code!=artifact.id.code||old.metadata.version!=artifact.id.version||entrypoint!=artifact.id.entrypoint||ids!=artifact.id.source_ids{return Err(NOT_READY);}
        check_factory(&artifact.launch_proof()?,w)
    }
}

// Test-only immutable code distribution path. Existing exact production
// approve_install/pair_contained/permission gates remain responsible for admission.
#[cfg(test)]
impl NativeReaderState {
    pub(crate) fn acquire_actor101_fixture(&mut self,root:&Path,runtime:&TrustedRuntime,catalog:&NativePolicyCatalog,
        pin:&'static crate::read_source_broker::actor_fixture::CasePin)->Result<(PassiveArtifact,Vec<PolicyDescriptor>)>{
        use crate::read_source_broker::actor_fixture::{ACTOR_CASES,hex32};
        use std::fs;
        production_profile(self)?;runtime.verify_retained()?;catalog.verify_retained()?;
        if !root.is_absolute()||!ACTOR_CASES.iter().any(|p|std::ptr::eq(p,pin))||pin.count!=1{return Err(NOT_READY)}
        const INDEX_SHA:&str="12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c";
        const INDEX_SIZE:usize=1891428;
        const SIGNER:&str="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
        const REPO:&str="https://github.com/keiyoushi/extensions/raw/repo/index.json";
        let url=format!("https://github.com/keiyoushi/extensions/releases/download/{}/{}",pin.tag,pin.filename);
        let bounded=|name:&str,limit:usize|->Result<Vec<u8>>{
            let p=root.join(name);let meta=fs::symlink_metadata(&p).map_err(|_|NOT_READY)?;
            if !meta.is_file()||meta.file_type().is_symlink()||meta.len()>limit as u64{return Err(NOT_READY)}
            let data=fs::read(&p).map_err(|_|NOT_READY)?;
            if data.len() as u64!=meta.len(){return Err(NOT_READY)}Ok(data)
        };
        let index=bounded("index.json",INDEX_SIZE)?;
        if index.len()!=INDEX_SIZE||sha(&index)!=INDEX_SHA{return Err(NOT_READY)}
        let release:Value=serde_json::from_slice(&bounded("release.json",8*1024*1024)?).map_err(|_|NOT_READY)?;
        if release["id"]!=pin.release_id||release["tag_name"]!=pin.tag||release["draft"]!=false||release["prerelease"]!=false{return Err(NOT_READY)}
        let list=release["assets"].as_array().filter(|a|a.len()<=2000).ok_or(NOT_READY)?;
        let mut rows=list.iter().filter(|a|a["name"]==pin.filename||a["browser_download_url"]==url);
        let row=rows.next().ok_or(NOT_READY)?;
        if rows.next().is_some()||row["id"]!=pin.asset_id||row["state"]!="uploaded"||row["name"]!=pin.filename||
            row["browser_download_url"]!=url||row["size"].as_u64()!=Some(pin.size as u64)||row["digest"]!=format!("sha256:{}",pin.jar_sha){return Err(NOT_READY)}
        let bytes=bounded("publisher.jar",pin.size)?;
        if bytes.len()!=pin.size||sha(&bytes)!=pin.jar_sha{return Err(NOT_READY)}
        let review=self.review_repository(REPO,&index)?;
        if review.signer.as_deref()!=Some(SIGNER){return Err(NOT_READY)}
        let id=review.id().to_owned();self.commit_repository(review,&id,true)?;
        let action=ReadAction::InstallExtension{package:pin.package.into()};let target=self.review_jar_target(&action)?;
        if target.target.metadata.jar_url.as_deref()!=Some(url.as_str())||target.target.code!=pin.code||
            target.target.metadata.version!=pin.version||target.target.ids!=BTreeSet::from([pin.source.into()])||
            target.target.signer!=SIGNER{return Err(NOT_READY)}
        let descriptors=catalog.descriptors_for(pin.package,pin.code,hex32(pin.jar_sha),&target.target.ids)?;
        if descriptors.len()!=1||descriptors[0].catalog_digest()!=hex32(pin.policy_sha)||
            descriptors[0].source().to_string()!=pin.source{return Err(NOT_READY)}
        let published=PublishedAsset{owner:self.instance,target:target.target.clone(),sha:pin.jar_sha.into(),size:pin.size,evidence:DigestEvidence::Published};
        let tool=PassiveVerifier{java:runtime.passive_verifier_java().to_owned(),classpath:runtime.passive_verifier_classpath().to_owned()};
        let mut passive=self.passive_jar_bytes(&action,target,Some(published),&bytes,&tool)?;
        runtime.verify_retained()?;catalog.verify_retained()?;passive.verify_retained()?;
        permission::validate_candidate_descriptors(&passive.candidate,&descriptors)?;
        Ok((passive,descriptors))
    }
}
