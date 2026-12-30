//! Durable native source-domain permissions for the exact trusted reviewed
//! policy catalog. Neither repository metadata nor the child can grant routes.
use super::*;
use crate::read_source_broker::manifest::{PolicyDescriptor,SourceApproval};
const META:u32=1|2|4|8;
const IMAGE:u32=16;

pub(crate) struct NativePolicyApproval{
    owner:[u8;16],source:i64,package:String,version_code:i64,package_sha256:[u8;32],catalog_digest:[u8;32],
    metadata_origins:Vec<String>,media_origins:Vec<String>,capabilities:u32,
}
impl NativePolicyApproval{
    pub(crate) fn source(&self)->i64{self.source}
    pub(crate) fn package(&self)->&str{&self.package}
    pub(crate) fn version_code(&self)->i64{self.version_code}
    pub(crate) fn package_sha256(&self)->[u8;32]{self.package_sha256}
    pub(crate) fn catalog_digest(&self)->[u8;32]{self.catalog_digest}
    pub(crate) fn metadata_origins(&self)->&[String]{&self.metadata_origins}
    pub(crate) fn media_origins(&self)->&[String]{&self.media_origins}
    pub(crate) fn capabilities(&self)->u32{self.capabilities}
    pub(crate) fn as_broker_approval(&self)->SourceApproval<'_>{
        SourceApproval{source:self.source,package:&self.package,version_code:self.version_code,package_sha256:self.package_sha256,
            catalog_digest:self.catalog_digest,metadata_origins:&self.metadata_origins,media_origins:&self.media_origins,capabilities:self.capabilities}
    }
}
pub(super) fn sha_bytes(s:&str)->Result<[u8;32]>{
    if !hex(s){return Err(NOT_READY);}
    let mut out=[0u8;32];
    for (i,pair) in s.as_bytes().chunks_exact(2).enumerate(){
        out[i]=u8::from_str_radix(std::str::from_utf8(pair).map_err(|_|NOT_READY)?,16).map_err(|_|NOT_READY)?;
    }
    Ok(out)
}
fn canonical_origins(raw:&[String])->Result<Vec<String>>{
    if raw.len()>16{return Err(NOT_READY);}
    let mut out=BTreeSet::new();
    for origin in raw{
        let parsed=url::Url::parse(origin).map_err(|_|NOT_READY)?;
        if parsed.scheme()!="https"||parsed.domain().is_none()||parsed.port().is_some()||!parsed.username().is_empty()||
           parsed.password().is_some()||parsed.path()!="/"||parsed.query().is_some()||parsed.fragment().is_some()||
           parsed.origin().ascii_serialization()!=*origin||!out.insert(origin.clone()){return Err(NOT_READY);}
    }
    Ok(out.into_iter().collect())
}
fn encode_origins(origins:&[String])->Result<String>{
    serde_json::to_string(origins).map_err(|_|NOT_READY)
}
fn decode_origins(raw:&str)->Result<Vec<String>>{
    if raw.len()>32*1024{return Err(NOT_READY);}
    let list:Vec<String>=serde_json::from_str(raw).map_err(|_|NOT_READY)?;
    let canonical=canonical_origins(&list)?;
    if list!=canonical||encode_origins(&canonical)?!=raw{return Err(NOT_READY);}
    Ok(canonical)
}
/// A package may inventory all declared sources while some descriptors have
/// no reviewed routes. At least one real metadata-capable source is needed
/// for an executable install; all source IDs and exact artifact identity
/// still have to match the trusted per-package policy manifest.
pub(super) fn validate_descriptors(package:&str,code:i64,sha:[u8;32],expected_ids:&BTreeSet<String>,descriptors:&[PolicyDescriptor])->Result<()>{
    if descriptors.is_empty()||descriptors.len()!=expected_ids.len()||descriptors.len()>128{return Err(NOT_READY);}
    let digest=descriptors[0].catalog_digest();
    let mut ids=BTreeSet::new();let mut useful=false;
    for d in descriptors{
        if d.source()==0||d.package()!=package||d.version_code()!=code||d.package_sha256()!=sha||
           d.catalog_digest()!=digest||d.source_ids()!=expected_ids||d.capabilities()&!(META|IMAGE)!=0||
           !ids.insert(d.source().to_string()){return Err(NOT_READY);}
        let meta=canonical_origins(d.metadata_origins())?;let media=canonical_origins(d.media_origins())?;
        if (d.capabilities()&META!=0)!=(!meta.is_empty())||(d.capabilities()&IMAGE!=0)!=(!media.is_empty()){return Err(NOT_READY);}
        useful|=d.capabilities()&META!=0&&!meta.is_empty();
    }
    if &ids!=expected_ids||!useful{return Err("This package has no reviewed native source routes.");}
    Ok(())
}
pub(super) fn validate_candidate_descriptors(c:&InstallCandidate,descriptors:&[PolicyDescriptor])->Result<()>{
    validate_descriptors(&c.offer.package,c.offer.code,sha_bytes(&c.offer.sha)?,&c.offer.ids,descriptors)
}
fn descriptor_current(state:&NativeReaderState,d:&PolicyDescriptor)->Result<()>{
    production_profile(state)?;
    let (pkg,old,_,source_ids)=active_record(state,&d.source().to_string())?;
    if d.source()==0||pkg!=d.package()||old.code!=d.version_code()||sha_bytes(&old.sha)?!=d.package_sha256()
       ||&source_ids!=d.source_ids()||d.capabilities()&!(META|IMAGE)!=0{return Err(NOT_READY);}
    canonical_origins(d.metadata_origins())?;
    canonical_origins(d.media_origins())?;
    Ok(())
}
fn policy_row(state:&NativeReaderState,source:i64)->Result<Option<NativePolicyApproval>>{
    let row:Option<(String,i64,Vec<u8>,Vec<u8>,String,String,u32)>=db(state.db.query_row(
        "SELECT package,version_code,jar_sha,catalog_sha,metadata_origins,media_origins,capabilities FROM extension_source_policy WHERE source_id=?1",
        [source.to_string()],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?))).optional())?;
    row.map(|(package,version_code,jar,catalog,meta,media,capabilities)|{
        if capabilities==0||capabilities&!(META|IMAGE)!=0{return Err(NOT_READY);}
        Ok(NativePolicyApproval{owner:state.instance,source,package,version_code,
            package_sha256:jar.try_into().map_err(|_|NOT_READY)?,catalog_digest:catalog.try_into().map_err(|_|NOT_READY)?,
            metadata_origins:decode_origins(&meta)?,media_origins:decode_origins(&media)?,capabilities})
    }).transpose()
}
fn matches_policy(a:&NativePolicyApproval,b:&NativePolicyApproval)->bool{
    a.owner==b.owner&&a.source==b.source&&a.package==b.package&&a.version_code==b.version_code&&
    a.package_sha256==b.package_sha256&&a.catalog_digest==b.catalog_digest&&
    a.metadata_origins==b.metadata_origins&&a.media_origins==b.media_origins&&a.capabilities==b.capabilities
}
pub(super) fn validate_descriptor_approval(state:&NativeReaderState,d:&PolicyDescriptor,a:&NativePolicyApproval)->Result<()>{
    descriptor_current(state,d)?;
    let meta=canonical_origins(d.metadata_origins())?;
    let media=canonical_origins(d.media_origins())?;
    if a.owner!=state.instance||a.source!=d.source()||a.package!=d.package()||a.version_code!=d.version_code()||
       a.package_sha256!=d.package_sha256()||a.catalog_digest!=d.catalog_digest()||a.capabilities&!d.capabilities()!=0||
       a.capabilities&META==0||a.metadata_origins.is_empty()||a.metadata_origins.iter().any(|o|!meta.contains(o))||
       a.media_origins.iter().any(|o|!media.contains(o))||((a.capabilities&IMAGE)!=0)!=(!a.media_origins.is_empty()){return Err(NOT_READY);}
    Ok(())
}
pub(super) fn check_stored_policy(state:&NativeReaderState,a:&NativePolicyApproval)->Result<()>{
    production_profile(state)?;
    let (package,old,_,_)=active_record(state,&a.source.to_string())?;
    if a.owner!=state.instance||package!=a.package||old.code!=a.version_code||sha_bytes(&old.sha)?!=a.package_sha256||
       !policy_row(state,a.source)?.as_ref().is_some_and(|row|matches_policy(row,a)){return Err(NOT_READY);}
    Ok(())
}
fn hex_digest(bytes:[u8;32])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
fn capability_labels(bits:u32)->Vec<&'static str>{
    [(1,"popular"),(2,"search"),(4,"details"),(8,"pages"),(16,"image")].into_iter()
        .filter_map(|(bit,label)|(bits&bit!=0).then_some(label)).collect()
}
impl NativeReaderState{
    /// Passive native status only; no JVM or source network request. A
    /// persisted permission is not a live factory/host health claim.
    pub(crate) fn source_permission_status(&self,d:&PolicyDescriptor)->Result<Value>{
        descriptor_current(self,d)?;
        let approved=self.load_source_permissions(d)?;
        let available=d.capabilities();
        let status=if available&META==0{"metadata-only"}else if approved.is_some(){"approved"}else{"review-required"};
        let approval=approved.as_ref().map(|a|json!({"metadataOrigins":a.metadata_origins(),"mediaOrigins":a.media_origins(),
            "capabilities":a.capabilities(),"operations":capability_labels(a.capabilities())}));
        Ok(json!({"source":d.source().to_string(),"package":d.package(),"versionCodeLong":d.version_code().to_string(),
            "artifactSha256":hex_digest(d.package_sha256()),"catalogSha256":hex_digest(d.catalog_digest()),"status":status,
            "reason":if available&META==0{Some("No reviewed native request routes are available for this source.")}else if approved.is_none(){Some("Review the exact metadata and optional media origins before network use.")}else{None},
            "available":{"metadataOrigins":d.metadata_origins(),"mediaOrigins":d.media_origins(),"capabilities":available,"operations":capability_labels(available)},
            "approved":approval,"networkPolicyVerified":false}))
    }
    /// An installed package can retain a source that has no current trusted
    /// route descriptor. Report that honestly without constructing one.
    pub(crate) fn source_permission_unavailable(&self,source_id:&str)->Result<Value>{
        production_profile(self)?;
        let (package,old,_,_)=active_record(self,source_id)?;
        Ok(json!({"source":source_id,"package":package,"versionCodeLong":old.code.to_string(),
            "artifactSha256":old.sha,"catalogSha256":null,"status":"metadata-only",
            "reason":"No current reviewed native route policy is available for this source.",
            "available":{"metadataOrigins":[],"mediaOrigins":[],"capabilities":0,"operations":[]},"approved":null,"networkPolicyVerified":false}))
    }
    /// Native-only explicit source permission. Descriptive repository origins
    /// are not authoritative; only a sealed trusted reviewed policy descriptor
    /// with exact package/source-set/version/digest can be offered.
    pub(crate) fn approve_source_permissions(&mut self,d:&PolicyDescriptor,
        confirm_metadata:impl FnOnce(&str)->bool,confirm_media:impl FnOnce(&str)->bool)->Result<Option<NativePolicyApproval>>{
        descriptor_current(self,d)?;
        let metadata_origins=canonical_origins(d.metadata_origins())?;
        let reviewed_media=canonical_origins(d.media_origins())?;
        let caps=d.capabilities();
        if caps&META==0||metadata_origins.is_empty(){return Err("This source has no reviewed native metadata routes.");}
        let operations=[(1,"popular titles"),(2,"search"),(4,"title details"),(8,"chapter manifests")].into_iter()
            .filter_map(|(bit,label)|(caps&bit!=0).then_some(label)).collect::<Vec<_>>().join(", ");
        let description=format!("Allow this Reader source to make the reviewed public metadata requests?\nPackage: {} ({})\nSource ID: {}\nOrigins: {}\nOperations: {}\nOnly bounded reviewed public routes; no login, cookies, credentials, private network or redirects.",
            d.package(),d.version_code(),d.source(),metadata_origins.join(", "),operations);
        if !confirm_metadata(&description){return Ok(None);}
        let mut media_origins=Vec::new();let mut approved=caps&META;
        if caps&IMAGE!=0&&!reviewed_media.is_empty(){
            let description=format!("Also allow this source to retrieve pages from its exact reviewed native chapter manifest?\nSource ID: {}\nMedia origins: {}\nNo arbitrary URL, authentication or redirect.",d.source(),reviewed_media.join(", "));
            if confirm_media(&description){media_origins=reviewed_media;approved|=IMAGE;}
        }
        descriptor_current(self,d)?;
        let a=NativePolicyApproval{owner:self.instance,source:d.source(),package:d.package().into(),version_code:d.version_code(),
            package_sha256:d.package_sha256(),catalog_digest:d.catalog_digest(),metadata_origins,media_origins,capabilities:approved};
        validate_descriptor_approval(self,d,&a)?;
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        db(tx.execute("INSERT INTO extension_source_policy(source_id,package,version_code,jar_sha,catalog_sha,metadata_origins,media_origins,capabilities)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(source_id) DO UPDATE SET package=excluded.package,version_code=excluded.version_code,
            jar_sha=excluded.jar_sha,catalog_sha=excluded.catalog_sha,metadata_origins=excluded.metadata_origins,media_origins=excluded.media_origins,capabilities=excluded.capabilities",
            params![a.source.to_string(),a.package,a.version_code,&a.package_sha256[..],&a.catalog_digest[..],encode_origins(&a.metadata_origins)?,
                encode_origins(&a.media_origins)?,a.capabilities]))?;
        db(tx.commit())?;
        Ok(Some(a))
    }
    /// Load only an exact current durable approval against the currently
    /// trusted descriptor. A new catalog or package digest requires review.
    pub(crate) fn load_source_permissions(&self,d:&PolicyDescriptor)->Result<Option<NativePolicyApproval>>{
        descriptor_current(self,d)?;
        let Some(a)=policy_row(self,d.source())? else{return Ok(None);};
        if a.package!=d.package()||a.version_code!=d.version_code()||a.package_sha256!=d.package_sha256()||a.catalog_digest!=d.catalog_digest(){
            return Ok(None); // Previous consent remains inert, never auto-upgraded.
        }
        validate_descriptor_approval(self,d,&a)?;
        Ok(Some(a))
    }
    /// Explicit revoke affects only network consent; library/progress/local
    /// downloaded bytes and installed package records are preserved.
    pub(crate) fn revoke_source_permissions(&mut self,source_id:&str)->Result<bool>{
        production_profile(self)?;
        if !source(source_id)||source_id=="0"{return Err(NOT_READY);}
        Ok(db(self.db.execute("DELETE FROM extension_source_policy WHERE source_id=?1",[source_id]))?==1)
    }
}
