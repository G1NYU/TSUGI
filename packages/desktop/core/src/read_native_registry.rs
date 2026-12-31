//! Native extension metadata/trust and immutable install offers. No external
//! requests, APK conversion, publisher execution or production activation here.
use super::{db,source,NativeReaderState,Result};
#[path="read_native_artifact.rs"]
pub(crate) mod artifact;
use crate::read_runtime::extension_languages::store_catalogue_lab::{self,Document,Package,Warning};
use crate::bridge::{ReadAction,ReadContentWarning};
use rusqlite::{params,OptionalExtension,TransactionBehavior};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{collections::{BTreeMap,BTreeSet},time::{Duration,Instant}};
const MAX_REPOS:i64=32;
const MAX_OFFERS:i64=20_000;
const MAX_REPO_METADATA:usize=16*1024*1024;
const MAX_PACKAGE_METADATA:usize=2*1024*1024;
const INVALID:&str="Invalid Reader repository metadata.";
fn sha(bytes:&[u8])->String{Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect()}
fn hex(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn code(s:&str)->Result<i64>{s.parse::<i64>().ok().filter(|n|*n>0&&n.to_string()==s).ok_or(INVALID)}
fn language(s:&str)->bool{!s.is_empty()&&s.len()<=24&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_')}
fn token(s:&str,max:usize)->bool{!s.is_empty()&&s.len()<=max&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b"._-".contains(&b))}
fn review_token()->Result<String>{let mut n=[0u8;16];getrandom::fill(&mut n).map_err(|_|"Reader review unavailable.")?;Ok(n.iter().map(|b|format!("{b:02x}")).collect())}
fn warning(w:&Warning)->Option<&'static str>{match w{Warning::Unspecified=>None,Warning::Safe=>Some("SAFE"),Warning::Mixed=>Some("MIXED"),Warning::Nsfw=>Some("NSFW")}}
fn package_languages(p:&Package)->BTreeSet<&str>{
    if p.sources.is_empty(){p.legacy_language.iter().map(String::as_str).collect()}
    else{p.sources.iter().map(|s|s.language.as_str()).collect()}
}
fn package_lang(p:&Package)->&str{let langs=package_languages(p);if langs.len()==1{*langs.iter().next().unwrap()}else{"all"}}
fn package_json(p:&Package)->Result<String>{let text=serde_json::to_string(p).map_err(|_|INVALID)?;if text.len()>MAX_PACKAGE_METADATA{return Err(INVALID);}Ok(text)}
fn stored_package(text:&str)->Result<Package>{
    if text.len()>MAX_PACKAGE_METADATA{return Err(INVALID);}
    let p:Package=serde_json::from_str(text).map_err(|_|INVALID)?;
    code(&p.code)?;
    let ids:BTreeSet<_>=p.sources.iter().map(|s|s.id.as_str()).collect();
    if ids.len()!=p.sources.len()||ids.len()>256||ids.iter().any(|id|!source(id)){return Err(INVALID);}
    Ok(p)
}
fn ids(p:&Package)->BTreeSet<String>{p.sources.iter().map(|s|s.id.clone()).collect()}
fn eligible_jar(p:&Package)->bool{
    p.library.as_deref()==Some("1.6")&&p.jar_url.as_ref().is_some_and(|s|
      crate::read_runtime::extension_download(s,".jar").is_ok()&&url::Url::parse(s).is_ok_and(|u|u.as_str()==s))
      &&!p.sources.is_empty()&&token(&p.version,128)
}

pub struct RepositoryReview{
    id:String,owner:[u8;16],created:Instant,index:String,direct:String,name:String,
    signer:Option<String>,digest:String,legacy:bool,suggested:Option<String>,packages:BTreeMap<String,Package>,
}
/// Native confirmation binds the exact review and fingerprint. The
/// repository metadata alone never grants trust. Future native dialog creates
/// this receipt; today only the authored test helper can construct it.
pub(crate) struct RepositoryConsent{owner:[u8;16],review_id:String,index:String,digest:String,signer:Option<String>,approve_signer:bool}
impl RepositoryReview{
    pub fn id(&self)->&str{&self.id}
    pub fn preview(&self)->Value{json!({"reviewId":self.id,"indexUrl":self.index,"directIndexUrl":self.direct,"name":self.name,
        "signingKey":self.signer,"publisherApprovalSupported":self.signer.as_ref().is_some_and(|s|hex(s)),
        "indexSha256":self.digest,"packageCount":self.packages.len(),"isLegacy":self.legacy,
        "suggestedIndex":self.suggested})}
}
#[derive(Clone,Debug,PartialEq,Eq)]
struct ArtifactTarget{repo:String,index_sha:String,signer:String,package:String,metadata:Package,code:i64,ids:BTreeSet<String>}
impl ArtifactTarget{
    fn with_hash(&self,sha:&str)->Offer{
        Offer{repo:self.repo.clone(),index_sha:self.index_sha.clone(),signer:self.signer.clone(),package:self.package.clone(),
            metadata:self.metadata.clone(),sha:sha.into(),code:self.code,ids:self.ids.clone()}
    }
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum DigestEvidence{Published,SignerVerifiedComputed,AuthoredFixture}
impl DigestEvidence{
    fn label(self)->&'static str{match self{Self::Published=>"official-asset-metadata",Self::SignerVerifiedComputed=>"computed-after-signer-verification",Self::AuthoredFixture=>"pinned-authored-fixture"}}
}
#[derive(Clone,Debug,PartialEq,Eq)]
struct Offer{repo:String,index_sha:String,signer:String,package:String,metadata:Package,sha:String,code:i64,ids:BTreeSet<String>}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum AdmissionAction{Install,Update}
impl AdmissionAction{
    fn from_read(action:&ReadAction)->Result<(Self,&str)>{
        match action{
            ReadAction::InstallExtension{package}=>Ok((Self::Install,package)),
            ReadAction::UpdateExtension{package}=>Ok((Self::Update,package)),
            _=>Err("Invalid extension admission action.")
        }
    }
    fn label(self)->&'static str{match self{Self::Install=>"install",Self::Update=>"update"}}
}
/// Sealed expected artifact: native verified published metadata when
/// available, otherwise computed bytes only after exact passive signer proof.
/// The index's JAR URL alone is not digest/size or publisher evidence.
pub(crate) struct ExpectedArtifact{owner:[u8;16],offer:Offer,size:usize,action:AdmissionAction,evidence:DigestEvidence}
pub struct InstallCandidate{id:String,owner:[u8;16],created:Instant,offer:Offer,size:usize,action:AdmissionAction,evidence:DigestEvidence}
/// Separate native dialog decision for exact reviewed offer and held verification.
/// No renderer fields or ordinary production constructor can authorize this.
pub(crate) struct AdmissionConsent{owner:[u8;16],review_id:String,offer:Offer,size:usize,action:AdmissionAction,evidence:DigestEvidence,consumed:bool}
impl InstallCandidate{
    pub fn id(&self)->&str{&self.id}
    pub fn preview(&self)->Value{
        let o=&self.offer;json!({"reviewId":self.id,"package":o.package,"name":o.metadata.name,"versionName":o.metadata.version,
            "versionCodeLong":o.code.to_string(),"storeIndexUrl":o.repo,"indexSha256":o.index_sha,
            "signingKey":o.signer,"jarUrl":o.metadata.jar_url,"jarSha256":o.sha,"extensionLib":o.metadata.library,
            "sourceIds":o.ids,"jarBytes":self.size,"jarDigestEvidence":self.evidence.label(),"action":self.action.label(),"status":"review-required"})
    }
}
#[derive(Clone)]
struct Active{repo:String,signer:String,code:i64,sha:String,metadata:Package}
#[derive(Clone)]
struct RowOffer{repo:String,approved:Option<String>,signer:Option<String>,metadata:Package}
type PolicyAvailability<'a>=Option<&'a dyn Fn(&str,i64,&BTreeSet<String>)->Option<&'static str>>;
fn transport_supported(package:&str,row:&RowOffer,policy:PolicyAvailability<'_>)->bool{
    #[cfg(feature="native-reader")]
    {return row.metadata.jar_url.as_deref().is_some_and(|url|crate::read_runtime::reviewed_keiyoushi_jar(&row.repo,url))
        &&code(&row.metadata.code).is_ok_and(|version|version<=i64::from(i32::MAX)
            &&row.metadata.sources.len()<=128
            &&policy.and_then(|check|check(package,version,&ids(&row.metadata))).is_some());}
    #[cfg(not(feature="native-reader"))]
    {let _=(package,row,policy);true}
}
fn admissible(package:&str,row:&RowOffer,policy:PolicyAvailability<'_>)->bool{row.approved.is_some()&&row.approved==row.signer&&eligible_jar(&row.metadata)&&transport_supported(package,row,policy)}
fn can_update(package:&str,active:&Active,row:&RowOffer,policy:PolicyAvailability<'_>)->bool{
    active.repo==row.repo&&row.approved.as_deref()==Some(active.signer.as_str())&&admissible(package,row,policy)
        &&code(&row.metadata.code).is_ok_and(|n|n>active.code)&&ids(&active.metadata).is_subset(&ids(&row.metadata))
}
// Disabled packages keep their immutable source ownership tombstone; a
// different package/signer cannot inherit saved chapter/progress identities.
fn extension_record(state:&NativeReaderState,package:&str,installed_only:bool)->Result<Option<Active>>{
    let row:Option<(String,String,i64,String,String)>=db(state.db.query_row(
        "SELECT repo,signer,code,sha,metadata FROM extension_active WHERE package=?1 AND (?2=0 OR installed=1)",
        params![package,installed_only],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional())?;
    row.map(|(repo,signer,code,sha,metadata)|Ok(Active{repo,signer,code,sha,metadata:stored_package(&metadata)?})).transpose()
}
fn active(state:&NativeReaderState,package:&str)->Result<Option<Active>>{extension_record(state,package,true)}
fn artifact_target(state:&NativeReaderState,repo:&str,package:&str)->Result<ArtifactTarget>{
    if !token(package,200)||!package.starts_with("eu.kanade.tachiyomi.extension."){return Err("Invalid Reader extension offer.");}
    crate::read_runtime::extension_package(package)?;
    let (digest,signer,approved,text):(String,Option<String>,Option<String>,String)=db(state.db.query_row(
        "SELECT r.digest,r.signer,r.approved_signer,e.metadata FROM extension_repo r JOIN extension_offer e ON r.index_url=e.repo
          WHERE r.registered=1 AND r.index_url=?1 AND e.package=?2",params![repo,package],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))))?;
    let signer=signer.filter(|s|hex(s)&&approved.as_deref()==Some(s.as_str())).ok_or("Approve the repository signing fingerprint first.")?;
    let metadata=stored_package(&text)?;
    if !eligible_jar(&metadata){return Err("This repository has no supported explicit JAR candidate; APK conversion is not available.");}
    let code=code(&metadata.code)?;let ids=ids(&metadata);
    if let Some(old)=extension_record(state,package,false)?{
        if old.repo!=repo||old.signer!=signer{return Err("Extension is owned by a different repository signer.");}
        if code<old.code{return Err("Extension downgrade refused.");}
        if !self::ids(&old.metadata).is_subset(&ids){return Err("Source removal requires reviewed migration.");}
    }
    for id in &ids{
        let owner:Option<String>=db(state.db.query_row("SELECT package FROM extension_source WHERE id=?1",[id],|r|r.get(0)).optional())?;
        if owner.as_deref().is_some_and(|p|p!=package){return Err("Extension source identity is already owned.");}
    }
    Ok(ArtifactTarget{repo:repo.into(),index_sha:digest,signer,package:package.into(),metadata,code,ids})
}
fn offer(state:&NativeReaderState,repo:&str,package:&str,artifact_sha:&str)->Result<Offer>{
    if !hex(artifact_sha){return Err(INVALID);}
    let target=artifact_target(state,repo,package)?;
    if extension_record(state,package,false)?.is_some_and(|old|old.code==target.code&&old.sha!=artifact_sha){
        return Err("Replaced same-version JAR refused.");
    }
    Ok(target.with_hash(artifact_sha))
}
impl NativeReaderState{
    /// Typed renderer AddStore carries only the requested index. The native
    /// acquisition/explicit approval caller owns the actual bytes and decision.
    pub(crate) fn review_add_store_action(&self,action:&ReadAction,bytes:&[u8])->Result<RepositoryReview>{
        match action{ReadAction::AddStore{index}=>self.review_repository(index,bytes),_=>Err(INVALID)}
    }
    /// Native actor obtains bytes through its reviewed transport; no caller URL
    /// is accessed by this method and no trust is changed during preview.
    pub fn review_repository(&self,index:&str,bytes:&[u8])->Result<RepositoryReview>{
        let (direct,doc)=store_catalogue_lab::decode_native(index,bytes)?;
        let digest=sha(bytes);
        let (name,signer,legacy,suggested,packages)=match doc{
            Document::Catalogue(cat)=>(cat.name.unwrap_or_else(||url::Url::parse(index).ok().and_then(|u|u.host_str().map(str::to_owned)).unwrap_or_else(||"Repository".into())),
                cat.signing_key,!index.ends_with("/index.pb")&&cat.packages.values().all(|p|p.library.is_none()),None,cat.packages),
            Document::LegacyMetadata{index:_,name,signing_key,suggested_index}=>(name,Some(signing_key),true,suggested_index,BTreeMap::new()),
        };
        Ok(RepositoryReview{id:review_token()?,owner:self.instance,created:Instant::now(),index:index.into(),direct,name,signer,digest,legacy,suggested,packages})
    }
    /// Native confirmation, not renderer metadata, grants the exact reviewed
    /// signing fingerprint. Both review and consent are consumed by value.
    pub(crate) fn commit_reviewed_repository(&mut self,review:RepositoryReview,consent:RepositoryConsent)->Result<Value>{
        if review.owner!=self.instance||consent.owner!=self.instance||review.id!=consent.review_id||
           review.index!=consent.index||review.digest!=consent.digest||review.signer!=consent.signer||
           review.created.elapsed()>Duration::from_secs(600){return Err("Repository review expired or changed.");}
        let approve_signer=consent.approve_signer;
        let mut encoded=Vec::with_capacity(review.packages.len());let mut total=0usize;
        for (pkg,metadata) in &review.packages{let text=package_json(metadata)?;total=total.checked_add(text.len()).ok_or(INVALID)?;
            if total>MAX_REPO_METADATA{return Err("Reader repository metadata exceeded its size limit.");}encoded.push((pkg,text));}
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let alias:bool=db(tx.query_row("SELECT EXISTS(SELECT 1 FROM extension_repo WHERE direct_url=?1 AND index_url<>?2)",params![review.direct,review.index],|r|r.get(0)))?;
        if alias{return Err("This repository is already registered under another canonical address.");}
        let old:Option<(Option<String>,String)>=db(tx.query_row("SELECT approved_signer,direct_url FROM extension_repo WHERE index_url=?1",[&review.index],|r|Ok((r.get(0)?,r.get(1)?))).optional())?;
        if old.as_ref().is_some_and(|(_,direct)|direct!=&review.direct){return Err("Repository canonical target changed; separate review required.");}
        let approved=if let Some((Some(prior),direct))=&old{
            if review.signer.as_deref()!=Some(prior.as_str())||direct!=&review.direct{return Err("Repository signer or canonical target changed; separate review required.");}
            Some(prior.clone())
        }else if approve_signer{
            Some(review.signer.as_ref().filter(|s|hex(s)).ok_or("Repository signing fingerprint cannot be approved.")?.clone())
        }else{None};
        let count:i64=db(tx.query_row("SELECT count(*) FROM extension_repo WHERE registered=1 AND index_url<>?1",[&review.index],|r|r.get(0)))?;
        let (offers,bytes):(i64,i64)=db(tx.query_row("SELECT count(*),coalesce(sum(length(CAST(metadata AS BLOB))),0) FROM extension_offer WHERE repo<>?1",[&review.index],|r|Ok((r.get(0)?,r.get(1)?))))?;
        if count>=MAX_REPOS||offers+encoded.len() as i64>MAX_OFFERS||bytes+total as i64>64*1024*1024{return Err("Reader repository limit exceeded.");}
        db(tx.execute("INSERT INTO extension_repo(index_url,direct_url,name,signer,approved_signer,digest,registered,legacy,suggested_index)
          VALUES(?1,?2,?3,?4,?5,?6,1,?7,?8)
          ON CONFLICT(index_url) DO UPDATE SET name=excluded.name,signer=excluded.signer,approved_signer=excluded.approved_signer,
           digest=excluded.digest,registered=1,legacy=excluded.legacy,suggested_index=excluded.suggested_index",
          params![review.index,review.direct,review.name,review.signer,approved,review.digest,review.legacy,review.suggested]))?;
        db(tx.execute("DELETE FROM extension_offer WHERE repo=?1",[&review.index]))?;
        for (package,metadata) in encoded{db(tx.execute("INSERT INTO extension_offer(repo,package,metadata) VALUES(?1,?2,?3)",params![review.index,package,metadata]))?;}
        db(tx.commit())?;
        Ok(json!({"extensionStore":{"indexUrl":review.index,"name":review.name,"badgeLabel":null,"signingKey":review.signer,
            "isLegacy":review.legacy,"trusted":approved.is_some()}}))
    }
    /// Compatibility for authored metadata-only actor tests. Never compiled
    /// into a normal app, and no renderer route exposes this boolean.
    #[cfg(test)]
    pub(crate) fn commit_repository(&mut self,review:RepositoryReview,review_id:&str,approve_signer:bool)->Result<Value>{
        let consent=RepositoryConsent{owner:review.owner,review_id:review_id.into(),index:review.index.clone(),
            digest:review.digest.clone(),signer:review.signer.clone(),approve_signer};
        self.commit_reviewed_repository(review,consent)
    }
    pub fn stores(&self)->Result<Value>{
        let mut q=db(self.db.prepare("SELECT index_url,name,signer,approved_signer,legacy FROM extension_repo WHERE registered=1 ORDER BY index_url"))?;
        let rows=db(q.query_map([],|r|Ok(json!({"indexUrl":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,
            "signingKey":r.get::<_,Option<String>>(2)?,"trusted":r.get::<_,Option<String>>(3)?.is_some(),
            "isLegacy":r.get::<_,bool>(4)?,"badgeLabel":null}))))?;
        let nodes=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
        Ok(json!({"totalCount":nodes.len(),"nodes":nodes}))
    }
    /// Unregister catalogue only; active artifacts/source ownership remain intact.
    pub fn remove_repository(&mut self,index:&str)->Result<Value>{
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let name:String=db(tx.query_row("SELECT name FROM extension_repo WHERE index_url=?1 AND registered=1",[index],|r|r.get(0)))?;
        db(tx.execute("UPDATE extension_repo SET registered=0 WHERE index_url=?1",[index]))?;
        db(tx.execute("DELETE FROM extension_offer WHERE repo=?1",[index]))?;
        db(tx.commit())?;Ok(json!({"extensionStore":{"indexUrl":index,"name":name}}))
    }
    pub fn extension_catalogue(&self,offset:u32,term:&str,store:Option<&str>,languages:&[String],installed:Option<bool>,
        updates_only:bool,obsolete_only:bool,content:Option<ReadContentWarning>)->Result<Value>{
        self.extension_catalogue_checked(offset,term,store,languages,installed,updates_only,obsolete_only,content,None,false)
    }
    fn extension_catalogue_checked(&self,offset:u32,term:&str,store:Option<&str>,languages:&[String],installed:Option<bool>,
        updates_only:bool,obsolete_only:bool,content:Option<ReadContentWarning>,policy:PolicyAvailability<'_>,reviewed_only:bool)->Result<Value>{
        if offset>100000||term.len()>512||languages.len()>256||languages.iter().any(|x|!language(x))
            ||term.chars().any(char::is_control){return Err("Invalid Reader extension filter.");}
        if let Some(store)=store{
            let registered:bool=db(self.db.query_row("SELECT EXISTS(SELECT 1 FROM extension_repo WHERE index_url=?1 AND registered=1)",[store],|r|r.get(0)))?;
            if !registered{return Err("Extension repository is not registered.");}
        }
        let mut options:BTreeMap<String,Vec<RowOffer>>=BTreeMap::new();
        {
            let mut q=db(self.db.prepare("SELECT e.package,e.repo,r.approved_signer,r.signer,e.metadata FROM extension_offer e
              JOIN extension_repo r ON r.index_url=e.repo WHERE r.registered=1 AND (?1 IS NULL OR e.repo=?1)
              ORDER BY e.package,e.repo LIMIT 20001"))?;
            let rows=db(q.query_map([store],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,Option<String>>(3)?,r.get::<_,String>(4)?))))?;
            let mut count=0i64;
            for row in rows{let (pkg,repo,approved,signer,text)=db(row)?;count+=1;if count>MAX_OFFERS{return Err(INVALID);}
                options.entry(pkg).or_default().push(RowOffer{repo,approved,signer,metadata:stored_package(&text)?});}
        }
        {
            let mut q=db(self.db.prepare("SELECT package FROM extension_active WHERE installed=1 AND (?1 IS NULL OR repo=?1) ORDER BY package LIMIT 10001"))?;
            let rows=db(q.query_map([store],|r|r.get::<_,String>(0)))?;
            for row in rows{options.entry(db(row)?).or_default();}
        }
        let mut nodes=Vec::new();let mut total=0usize;let mut incomplete=false;let needle=term.to_lowercase();
        for (pkg,offers) in options{
            let owned=active(self,&pkg)?;
            let owned_elsewhere=owned.as_ref().is_some_and(|a|store.is_some_and(|s|a.repo!=s));
            let owned=owned.filter(|a|store.is_none_or(|s|a.repo==s));
            let exact=if let Some(a)=&owned{offers.iter().find(|r|r.repo==a.repo)}else{offers.first()};
            let ambiguous=owned.is_none()&&offers.len()>1;
            let metadata=owned.as_ref().map(|a|&a.metadata).or_else(||exact.map(|r|&r.metadata)).ok_or(INVALID)?;
            let obsolete=owned.is_some()&&exact.is_none();
            let update=owned.as_ref().zip(exact).is_some_and(|(a,r)|can_update(&pkg,a,r,policy));
            if installed.is_some_and(|b|b!=owned.is_some())||updates_only&&!update||obsolete_only&&!obsolete
                ||(!metadata.name.to_lowercase().contains(&needle)&&!pkg.to_lowercase().contains(&needle)){continue;}
            let langs=package_languages(metadata);
            if !languages.is_empty()&&!langs.iter().any(|l|languages.iter().any(|s|s==l)){
                incomplete|=langs.is_empty()||(metadata.sources.is_empty()&&metadata.legacy_language.as_deref()==Some("all"));continue;
            }
            let warn=warning(&metadata.warning);
            if content.as_ref().is_some_and(|c|warn!=Some(match c{ReadContentWarning::Safe=>"SAFE",ReadContentWarning::Mixed=>"MIXED",ReadContentWarning::Nsfw=>"NSFW"})){continue;}
            // Admission filtering belongs before pagination, but the unfiltered catalogue
            // need not evaluate expensive transport descriptors for rows off the page.
            if reviewed_only && owned.is_none() && (owned_elsewhere || ambiguous || !exact.is_some_and(|r|admissible(&pkg,r,policy))) {continue;}
            if total>=offset as usize&&nodes.len()<100{
                let admission=if owned_elsewhere{"owned-elsewhere"}else if ambiguous{"ambiguous"}else if obsolete{"obsolete"}else if owned.is_some(){"installed"}
                    else if exact.is_some_and(|r|admissible(&pkg,r,policy)){"review-required"}else if !eligible_jar(metadata)||exact.is_some_and(|r|!transport_supported(&pkg,r,policy)){"metadata-only"}else{"untrusted"};
                let routes=if matches!(admission,"review-required"|"installed"){
                    policy.and_then(|check|check(&pkg,code(&metadata.code).ok()?,&ids(metadata)))
                }else{None};
                nodes.push(json!({"nativeRoutes":routes,"pkgName":pkg,"name":metadata.name,"lang":package_lang(metadata),
                    "versionName":metadata.version,"versionCodeLong":metadata.code,
                    "storeIndexUrl":if ambiguous{None}else{owned.as_ref().map(|a|a.repo.as_str()).or_else(||exact.map(|r|r.repo.as_str()))},
                    "isInstalled":owned.is_some(),"isObsolete":obsolete,"hasUpdate":update,"contentWarning":warn,
                    "admission":admission,"admissionReason":if admission=="metadata-only"{Some(if !eligible_jar(metadata){
                        "This repository offers metadata only, an APK, or an unsupported extension version."
                    }else{"This package/version/source set does not yet have a reviewed native execution policy."})}else{None},"repositoryCount":offers.len()}));
            }
            total+=1;
        }
        Ok(json!({"nodes":nodes,"totalCount":total,"languageMetadataIncomplete":incomplete}))
    }
    // Internal lookup only: a digest alone never creates acquisition or
    // activation authority. Callers must also prove official asset metadata.
    fn resolve_repository(&self,repo:Option<&str>,package:&str)->Result<String>{
        let actual_repo=if let Some(repo)=repo{repo.to_owned()}else if let Some(a)=extension_record(self,package,false)?{a.repo}
        else{
            let mut q=db(self.db.prepare("SELECT e.repo FROM extension_offer e JOIN extension_repo r ON r.index_url=e.repo WHERE e.package=?1 AND r.registered=1 ORDER BY e.repo LIMIT 2"))?;
            let rows=db(q.query_map([package],|r|r.get::<_,String>(0)))?;
            let rows=db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
            if rows.len()!=1{return Err("Choose an exact extension repository before installation.");}rows[0].clone()
        };
        Ok(actual_repo)
    }
    fn resolve_offer(&self,repo:Option<&str>,package:&str,artifact_sha:&str)->Result<Offer>{
        offer(self,&self.resolve_repository(repo,package)?,package,artifact_sha)
    }
    fn check_action(&self,action:AdmissionAction,o:&Offer)->Result<()>{
        match (action,active(self,&o.package)?){
            (AdmissionAction::Install,None)=>Ok(()),
            (AdmissionAction::Update,Some(old)) if old.repo==o.repo&&old.signer==o.signer&&o.code>old.code=>Ok(()),
            _=>Err("Extension install/update request no longer matches installed state.")
        }
    }
    /// Native metadata review binds typed user intent to sealed exact asset
    /// identity. No downloaded bytes and no renderer digest can substitute it.
    pub(crate) fn review_install_action(&self,action:&ReadAction,expected:ExpectedArtifact)->Result<InstallCandidate>{
        let (kind,package)=AdmissionAction::from_read(action)?;
        let o=expected.offer;
        if expected.owner!=self.instance||expected.action!=kind||package!=o.package||expected.size==0||expected.size>32*1024*1024
            ||self.resolve_offer(None,package,&o.sha)?!=o{return Err(INVALID);}
        self.check_action(kind,&o)?;
        Ok(InstallCandidate{id:review_token()?,owner:self.instance,created:Instant::now(),offer:o,size:expected.size,action:kind,evidence:expected.evidence})
    }
    pub fn recheck_install_candidate(&self,candidate:&InstallCandidate,review_id:&str)->Result<()>{
        if candidate.owner!=self.instance||candidate.id!=review_id||candidate.created.elapsed()>Duration::from_secs(600)
            ||offer(self,&candidate.offer.repo,&candidate.offer.package,&candidate.offer.sha)?!=candidate.offer {
            return Err("Extension install review expired or changed.");
        }
        self.check_action(candidate.action,&candidate.offer)
    }
    // Read-only inventory of genuinely activated records, never catalogue-only
    // IDs. The actual host must independently verify runtime inventory before use.
    pub fn registry_source_inventory(&self)->Result<Value>{
        self.registry_source_inventory_checked(None)
    }
    fn registry_source_inventory_checked(&self,policy:PolicyAvailability<'_>)->Result<Value>{
        let mut rows=vec![Self::local_source()];
        let mut q=db(self.db.prepare("SELECT s.id,a.package,a.repo,a.metadata,r.registered,r.signer,r.approved_signer,e.metadata,a.signer,a.code,a.sha
            FROM extension_source s JOIN extension_active a ON a.package=s.package JOIN extension_repo r ON r.index_url=a.repo
            LEFT JOIN extension_offer e ON e.repo=a.repo AND e.package=a.package WHERE a.installed=1 ORDER BY s.id LIMIT 1000"))?;
        let values=db(q.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,
            r.get::<_,bool>(4)?,r.get::<_,Option<String>>(5)?,r.get::<_,Option<String>>(6)?,r.get::<_,Option<String>>(7)?,
            r.get::<_,String>(8)?,r.get::<_,i64>(9)?,r.get::<_,String>(10)?))))?;
        for value in values{let (id,pkg,repo,text,registered,signer,approved,current,active_signer,active_code,active_sha)=db(value)?;let p=stored_package(&text)?;
            let obsolete=!registered||current.is_none();
            let update=if registered{current.as_deref().map(stored_package).transpose()?.is_some_and(|metadata|can_update(&pkg,
                &Active{repo:repo.clone(),signer:active_signer,code:active_code,sha:active_sha,metadata:p.clone()},
                &RowOffer{repo:repo.clone(),approved,signer,metadata},policy))}else{false};
            let src=p.sources.iter().find(|s|s.id==id).ok_or(INVALID)?;
            if rows.len()>=1000{return Err("Reader source inventory exceeded its supported limit.");}
            rows.push(json!({"id":id,"name":src.name,"displayName":src.name,"lang":src.language,
                "supportsLatest":false,"isConfigurable":null,"capabilitiesVerified":false,"contentWarning":warning(&p.warning),
                "extension":{"name":p.name,"pkgName":pkg,"versionName":p.version,"versionCodeLong":p.code,
                    "storeIndexUrl":repo,"isInstalled":true,"hasUpdate":update,"isObsolete":obsolete}}));
        }
        Ok(json!({"nodes":rows,"totalCount":rows.len(),"complete":true}))
    }
}


/// A sealed native admission receipt retains exact artifact/root handles.
/// No normal constructor or renderer action exists; a future approved contained
/// verifier must independently prove signer, manifest and actual runtime source IDs.
pub(crate) struct VerifiedAdmission{
    owner:[u8;16],review_id:String,offer:Offer,size:usize,evidence:DigestEvidence,jar:std::fs::File,root:super::storage::RootPin,artifact_path:std::path::PathBuf,entrypoint:String,consumed:bool
}
fn hash_pinned_artifact(file:&mut std::fs::File)->Result<(String,usize)>{
    use std::io::{Read,Seek};
    super::storage::verify_file_handle(file,true)?;
    file.rewind().map_err(|_|INVALID)?;
    let mut h=Sha256::new();let mut size=0usize;let mut buf=[0u8;65536];
    loop{let n=file.read(&mut buf).map_err(|_|INVALID)?;if n==0{break;}
        size+=n;if size>32*1024*1024{return Err(INVALID);}h.update(&buf[..n]);}
    if size==0{return Err(INVALID);}
    file.rewind().map_err(|_|INVALID)?;
    Ok((h.finalize().iter().map(|b|format!("{b:02x}")).collect(),size))
}
fn java_entrypoint(value:&str)->bool{
    value.len()<=512&&value.contains('.')&&value.split('.').all(|part|{
        let mut b=part.bytes();
        b.next().is_some_and(|x|x.is_ascii_alphabetic()||b"_$".contains(&x))&&b.all(|x|x.is_ascii_alphanumeric()||b"_$".contains(&x))
    })
}
impl NativeReaderState{
    /// Only a sealed native verified receipt can reach this transaction. No
    /// production constructor exists until the contained verifier is integrated.
    pub(crate) fn activate_verified_candidate(&mut self,candidate:&InstallCandidate,consent:&mut AdmissionConsent,verified:&mut VerifiedAdmission)->Result<()>{
        self.recheck_install_candidate(candidate,&consent.review_id)?;
        let o=&candidate.offer;
        let expected_name=format!("{}.jar",o.sha);
        if consent.consumed||verified.consumed||consent.owner!=self.instance||&consent.offer!=o||consent.size!=candidate.size
            ||consent.action!=candidate.action||consent.evidence!=candidate.evidence||verified.evidence!=candidate.evidence||verified.owner!=self.instance||verified.review_id!=candidate.id||&verified.offer!=o
            ||verified.size!=candidate.size||hash_pinned_artifact(&mut verified.jar)?!=(o.sha.clone(),candidate.size)
            ||verified.artifact_path.parent()!=Some(verified.root.path())
            ||verified.artifact_path.file_name().and_then(|n|n.to_str())!=Some(expected_name.as_str())
            ||!verified.root.path().is_absolute()||!java_entrypoint(&verified.entrypoint){return Err(INVALID);}
        // Exact single native actor; receipt cannot be supplied by renderer JSON.
        let tx=db(self.db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        db(tx.execute("INSERT INTO extension_active(package,repo,signer,version,code,sha,library,jar_url,entrypoint,metadata)
          VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
          ON CONFLICT(package) DO UPDATE SET installed=1,version=excluded.version,code=excluded.code,sha=excluded.sha,
           library=excluded.library,jar_url=excluded.jar_url,entrypoint=excluded.entrypoint,metadata=excluded.metadata",
          params![o.package,o.repo,o.signer,o.metadata.version,o.code,o.sha,o.metadata.library,o.metadata.jar_url,verified.entrypoint,package_json(&o.metadata)?]))?;
        for id in &o.ids{
            let owner:Option<String>=db(tx.query_row("SELECT package FROM extension_source WHERE id=?1",[id],|r|r.get(0)).optional())?;
            if owner.as_deref().is_some_and(|p|p!=o.package){return Err("Source identity collision.");}
            db(tx.execute("INSERT OR IGNORE INTO extension_source(id,package) VALUES(?1,?2)",params![id,o.package]))?;
        }
        db(tx.commit())?;
        // A failed transaction leaves the exact consent and receipt retryable;
        // success burns both even if a caller attempts same-offer replay.
        consent.consumed=true;verified.consumed=true;Ok(())
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    use std::{fs::{self,OpenOptions},io::Write,path::Path,process::Command};

    // Exact protobuf fixture metadata, same wire contract as live admitted
    // store parser, with original signed fixture-only identities.
    fn num(out:&mut Vec<u8>,mut n:u64){while n>=128{out.push(n as u8|128);n>>=7;}out.push(n as u8);}
    fn blob(out:&mut Vec<u8>,tag:u64,bytes:&[u8]){num(out,tag<<3|2);num(out,bytes.len() as u64);out.extend(bytes);}
    fn string(out:&mut Vec<u8>,tag:u64,value:&str){blob(out,tag,value.as_bytes());}
    fn integer(out:&mut Vec<u8>,tag:u64,n:i64){num(out,tag<<3);num(out,n as u64);}
    pub(super) fn fixture_index(signer:&str,pkg:&str,version:i64,source_ids:&[i64])->Vec<u8>{
        let mut r=vec![];string(&mut r,1,"Owned fixture extension");string(&mut r,2,pkg);
        let mut resources=vec![];string(&mut resources,501,"https://fixture.invalid/extension.jar");blob(&mut r,3,&resources);
        string(&mut r,4,"1.6");integer(&mut r,5,version);string(&mut r,6,"1.6.1");integer(&mut r,7,1);
        for (i,id) in source_ids.iter().enumerate(){let mut s=vec![];integer(&mut s,1,*id);string(&mut s,2,"Owned fixture source");
            string(&mut s,3,if i==0{"en"}else{"fr"});string(&mut s,4,"https://fixture.invalid/source");blob(&mut r,8,&s);}
        let mut list=vec![];blob(&mut list,1,&r);let mut out=vec![];
        string(&mut out,1,"Owned fixture repo");string(&mut out,3,signer);blob(&mut out,101,&list);out
    }
    pub(super) const REPO:&str="https://fixture.invalid/index.pb";
    pub(super) const PKG:&str="eu.kanade.tachiyomi.extension.en.tsugilab";
    pub(super) fn register(s:&mut NativeReaderState,repo:&str,bytes:&[u8],approve:bool){
        let action:ReadAction=serde_json::from_value(json!({"kind":"add-store","index":repo})).unwrap();
        let review=s.review_add_store_action(&action,bytes).unwrap();let token=review.id().to_owned();
        s.commit_repository(review,&token,approve).unwrap();
    }
    // Only owned fixtures construct asset metadata. A future normal constructor
    // must verify the exact official release/asset record and canonical URL.
    fn request(s:&NativeReaderState,repo:Option<&str>,package:&str,bytes:&[u8],kind:AdmissionAction)->Result<InstallCandidate>{
        let action:ReadAction=serde_json::from_value(json!({"kind":format!("{}-extension",kind.label()),"package":package})).map_err(|_|INVALID)?;
        let offer=s.resolve_offer(repo,package,&sha(bytes))?;
        let expected=ExpectedArtifact{owner:s.instance,offer,size:bytes.len(),action:kind,evidence:DigestEvidence::Published};
        s.review_install_action(&action,expected)
    }
    fn approved(candidate:&InstallCandidate,verified:&VerifiedAdmission)->AdmissionConsent{
        assert_eq!(verified.review_id,candidate.id);
        assert_eq!(verified.owner,candidate.owner);
        assert_eq!(verified.offer,candidate.offer);
        assert_eq!(verified.size,candidate.size);
        AdmissionConsent{owner:candidate.owner,review_id:candidate.id.clone(),offer:candidate.offer.clone(),size:candidate.size,action:candidate.action,evidence:candidate.evidence,consumed:false}
    }
    // This verifier executes only the authored fixture class and is compiled
    // solely in a disposable CI test. No production constructor for this receipt.
    fn verify_owned(candidate:&InstallCandidate,stage:&Path,bytes:&[u8],java:&Path,verifier:&Path)->Result<VerifiedAdmission>{
        let o=&candidate.offer;if bytes.len()!=candidate.size||bytes.len()>32*1024*1024||sha(bytes)!=o.sha{return Err(INVALID);}
        let root=super::super::storage::pin_root(stage)?;
        let path=root.path().join(format!("{}.jar",o.sha));
        let mut options=OpenOptions::new();options.write(true).create_new(true);
        use std::os::windows::fs::OpenOptionsExt;options.share_mode(1).custom_flags(0x0020_0000);
        match options.open(&path){
            Ok(mut f)=>{super::super::storage::verify_file_handle(&f,true)?;f.write_all(bytes).map_err(|_|INVALID)?;f.sync_all().map_err(|_|INVALID)?;}
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},Err(_)=>return Err(INVALID),
        }
        let mut jar=super::super::storage::pinned_file(&path,false,true)?;
        if hash_pinned_artifact(&mut jar)?!=(o.sha.clone(),candidate.size){return Err(INVALID);}
        let version_code=o.code.to_string();let lib=o.metadata.library.as_deref().ok_or(INVALID)?;
        let out=Command::new(java).env_remove("JAVA_TOOL_OPTIONS").env_remove("JDK_JAVA_OPTIONS").env_remove("_JAVA_OPTIONS")
            .arg("-cp").arg(verifier).arg("VerifyJar").arg(&path)
            .args([o.sha.as_str(),o.signer.as_str(),o.package.as_str(),&version_code,&o.metadata.version,lib,"owned-fixture"]).output().map_err(|_|INVALID)?;
        if !out.status.success()||out.stdout.len()>8192{return Err("Owned signed fixture rejected.");}
        let text=std::str::from_utf8(&out.stdout).map_err(|_|INVALID)?;
        let v=text.trim_end_matches(['\r','\n']).split('\t').collect::<Vec<_>>();
        if v.len()!=9||v[0]!="ADMISSION"||v[1]!=o.sha||v[2]!=o.signer||v[3]!=o.package||v[4]!=version_code||v[5]!=o.metadata.version
            ||v[6]!=lib||v[7]!="fixture.SourceFactory"||v[8].split(',').map(str::to_owned).collect::<BTreeSet<_>>()!=o.ids||hash_pinned_artifact(&mut jar)?!=(o.sha.clone(),candidate.size){
            return Err("Owned signed fixture receipt disagrees.");
        }
        Ok(VerifiedAdmission{owner:candidate.owner,review_id:candidate.id.clone(),offer:o.clone(),size:candidate.size,evidence:candidate.evidence,jar,root,artifact_path:path,entrypoint:v[7].into(),consumed:false})
    }
    #[test]
    fn native_registry_owned_signed_and_repository_dto(){
        let fixture=std::path::PathBuf::from(std::env::var("TSUGI_REGISTRY_FIXTURE_ROOT").unwrap());
        let java=std::path::PathBuf::from(std::env::var("TSUGI_REGISTRY_JAVA").unwrap());
        let signer=fs::read_to_string(fixture.join("signer.txt")).unwrap().trim().to_owned();
        let verifier=fixture.join("verifier");
        let parent=super::super::tests::TestDir::new();
        let profile=parent.path().join("native-reader-registry");
        let (mut s,downloads)=crate::read_native_state_dispatch::open_private_reader(&profile).unwrap();
        let stage=downloads.join("owned-jars");fs::create_dir(&stage).unwrap();
        let ids=[i64::MIN,i64::MAX];
        let index=fixture_index(&signer,PKG,106001,&ids);
        let bytes=|name:&str|fs::read(fixture.join(format!("{name}.jar"))).unwrap();
        let before=fs::read(profile.join("reader.sqlite")).unwrap();
        let action:ReadAction=serde_json::from_value(json!({"kind":"add-store","index":REPO})).unwrap();
        let review=s.review_add_store_action(&action,&index).unwrap();
        assert_eq!(s.stores().unwrap()["totalCount"],0);assert_eq!(fs::read(profile.join("reader.sqlite")).unwrap(),before);
        let token=review.id().to_owned();
        s.commit_repository(review,&token,false).unwrap();
        assert!(request(&s,Some(REPO),PKG,&bytes("v1"),AdmissionAction::Install).is_err());
        register(&mut s,REPO,&index,true);
        let dispatch=|s:&mut NativeReaderState,v:Value| crate::read_native_state_dispatch::dispatch(s,serde_json::from_value(v).unwrap(),None).ok().unwrap().unwrap();
        let stores=dispatch(&mut s,json!({"kind":"stores"}));assert_eq!(stores["nodes"][0]["trusted"],true);
        let extensions=dispatch(&mut s,json!({"kind":"extensions","offset":0,"query":"fixture","languages":["fr"]}));
        assert_eq!(extensions["nodes"][0]["versionCodeLong"],"106001");
        assert_eq!(extensions["nodes"][0]["isInstalled"],false);
        assert_eq!(dispatch(&mut s,json!({"kind":"source-inventory"}))["totalCount"],1); // only local, never catalogue IDs
        // Explicit read-only legacy metadata, no invented JAR or signer.
        let legacy=br#"[{"name":"Legacy","pkg":"eu.kanade.tachiyomi.extension.en.legacy","apk":"legacy.apk","lang":"en","version":"1.4.0","code":7,"nsfw":0}]"#;
        register(&mut s,"https://legacy.invalid/index.min.json",legacy,false);
        let delegated=br#"{"meta":{"name":"Legacy descriptor","signingKeyFingerprint":"not-approved"},"index_v2":"https://unreviewed.invalid/index.pb"}"#;
        let r=s.review_repository("https://legacy.invalid/repo.json",delegated).unwrap();
        assert_eq!(r.preview()["suggestedIndex"],"https://unreviewed.invalid/index.pb");
        let token=r.id().to_owned();s.commit_repository(r,&token,false).unwrap();
        assert_eq!(s.extension_catalogue(0,"",Some("https://legacy.invalid/repo.json"),&[],None,false,false,None).unwrap()["totalCount"],0);
        let rows=s.extension_catalogue(0,"legacy",None,&["en".into()],None,false,false,None).unwrap();
        assert_eq!(rows["nodes"][0]["admission"],"metadata-only");
        let reviewed=s.extension_catalogue_checked(0,"legacy",None,&["en".into()],None,false,false,None,None,true).unwrap();
        assert_eq!(reviewed["totalCount"],0);assert_eq!(reviewed["nodes"],json!([]));
        assert!(request(&s,None,"eu.kanade.tachiyomi.extension.en.legacy",&bytes("v1"),AdmissionAction::Install).is_err());
        let other_repo="https://other.invalid/index.pb";register(&mut s,other_repo,&index,true);
        assert!(request(&s,None,PKG,&bytes("v1"),AdmissionAction::Install).is_err());
        s.remove_repository(other_repo).unwrap();
        for bad in ["unsigned","extra","tampered","wrong-signer","bad-manifest","bad-class"]{
            let data=bytes(bad);let candidate=request(&s,Some(REPO),PKG,&data,AdmissionAction::Install).unwrap();
            assert!(verify_owned(&candidate,&stage,&data,&java,&verifier).is_err(),"{bad}");
        }
        let data=bytes("v1");
        let install:ReadAction=serde_json::from_value(json!({"kind":"install-extension","package":PKG})).unwrap();
        let update:ReadAction=serde_json::from_value(json!({"kind":"update-extension","package":PKG})).unwrap();
        let exact=s.resolve_offer(None,PKG,&sha(&data)).unwrap();
        let wrong_kind=ExpectedArtifact{owner:s.instance,offer:exact.clone(),size:data.len(),action:AdmissionAction::Update,evidence:DigestEvidence::Published};
        assert!(s.review_install_action(&install,wrong_kind).is_err());
        let wrong_package=ExpectedArtifact{owner:s.instance,offer:exact.clone(),size:data.len(),action:AdmissionAction::Install,evidence:DigestEvidence::Published};
        assert!(s.review_install_action(&update,wrong_package).is_err());
        let wrong_size=ExpectedArtifact{owner:s.instance,offer:exact,size:data.len()+1,action:AdmissionAction::Install,evidence:DigestEvidence::Published};
        let wrong_size=s.review_install_action(&install,wrong_size).unwrap();
        assert!(verify_owned(&wrong_size,&stage,&data,&java,&verifier).is_err());
        let candidate=request(&s,None,PKG,&data,AdmissionAction::Install).unwrap();
        let mut verified=verify_owned(&candidate,&stage,&data,&java,&verifier).unwrap();
        let mut consent=approved(&candidate,&verified);
        consent.size+=1;
        assert!(s.activate_verified_candidate(&candidate,&mut consent,&mut verified).is_err());
        consent.size-=1;
        assert_eq!(candidate.preview()["jarBytes"],data.len());
        assert_eq!(candidate.preview()["action"],"install");
        assert!(request(&s,None,PKG,&data,AdmissionAction::Update).is_err());
        let unrelated=request(&s,None,PKG,&data,AdmissionAction::Install).unwrap();
        assert!(s.activate_verified_candidate(&unrelated,&mut consent,&mut verified).is_err());
        // A receipt tied to another private profile/instance cannot activate
        // an identical offer, even though its bytes and signature are valid.
        {
            let other_profile=parent.path().join("native-reader-other-profile");
            let (mut other,_)=crate::read_native_state_dispatch::open_private_reader(&other_profile).unwrap();
            register(&mut other,REPO,&index,true);
            let other_candidate=request(&other,None,PKG,&data,AdmissionAction::Install).unwrap();
            assert!(other.activate_verified_candidate(&other_candidate,&mut consent,&mut verified).is_err());
            assert!(active(&other,PKG).unwrap().is_none());
        }
        let changed=fixture_index(&signer,PKG,106002,&ids);register(&mut s,REPO,&changed,false);
        assert!(s.activate_verified_candidate(&candidate,&mut consent,&mut verified).is_err());
        assert_eq!(s.registry_source_inventory().unwrap()["totalCount"],1);
        register(&mut s,REPO,&index,false);
        let candidate=request(&s,Some(REPO),PKG,&data,AdmissionAction::Install).unwrap();
        assert!(s.activate_verified_candidate(&candidate,&mut consent,&mut verified).is_err());
        let mut verified=verify_owned(&candidate,&stage,&data,&java,&verifier).unwrap();
        let mut consent=approved(&candidate,&verified);
        // Force actual SQLite transaction abort after package insert and first
        // source insertion. No partial installed record or source survives.
        s.db.execute_batch("CREATE TEMP TRIGGER fail_second_source BEFORE INSERT ON extension_source WHEN NEW.id='9223372036854775807' BEGIN SELECT RAISE(ABORT,'fixture atomic rollback'); END;").unwrap();
        assert!(s.activate_verified_candidate(&candidate,&mut consent,&mut verified).is_err());
        assert!(active(&s,PKG).unwrap().is_none());
        assert_eq!(s.registry_source_inventory().unwrap()["totalCount"],1);
        s.db.execute_batch("DROP TRIGGER fail_second_source;").unwrap();
        assert!(!consent.consumed&&!verified.consumed);
        s.activate_verified_candidate(&candidate,&mut consent,&mut verified).unwrap();
        assert!(consent.consumed&&verified.consumed);
        assert!(s.activate_verified_candidate(&candidate,&mut consent,&mut verified).is_err());
        let reviewed=s.extension_catalogue_checked(0,"",None,&[],None,false,false,None,None,true).unwrap();
        assert_eq!(reviewed["totalCount"],1);assert_eq!(reviewed["nodes"][0]["pkgName"],PKG);
        assert_eq!(reviewed["nodes"][0]["isInstalled"],true);
        assert_eq!(s.extension_catalogue_checked(1,"",None,&[],None,false,false,None,None,true).unwrap()["nodes"],json!([]));
        let sources=s.registry_source_inventory().unwrap();
        assert_eq!(sources["totalCount"],3);
        assert!(sources["nodes"].as_array().unwrap().iter().any(|r|r["id"]==i64::MIN.to_string()));
        assert!(sources["nodes"].as_array().unwrap().iter().any(|r|r["id"]==i64::MAX.to_string()));
        assert!(request(&s,None,PKG,&bytes("same-version"),AdmissionAction::Update).is_err());
        register(&mut s,REPO,&changed,false);
        // In the experimental registry the owned signed fixture can report
        // an update. The production actor requires a reviewed exact native
        // policy catalogue; this deliberately fictional package has none.
        let updates=s.extension_catalogue(0,"fixture",None,&[],Some(true),true,false,None).unwrap();
        #[cfg(not(feature="native-reader"))]
        assert_eq!(updates["totalCount"],1);
        #[cfg(feature="native-reader")]
        {
            assert_eq!(updates["totalCount"],0);
            let installed=s.extension_catalogue(0,"fixture",None,&[],Some(true),false,false,None).unwrap();
            assert_eq!(installed["totalCount"],1);
            assert_eq!(installed["nodes"][0]["pkgName"],PKG);
            assert_eq!(installed["nodes"][0]["versionCodeLong"],"106001");
            assert_eq!(installed["nodes"][0]["hasUpdate"],false);
            assert_eq!(installed["nodes"][0]["isInstalled"],true);
        }
        let data=bytes("v2");
        assert!(request(&s,None,PKG,&data,AdmissionAction::Install).is_err());
        let candidate=request(&s,None,PKG,&data,AdmissionAction::Update).unwrap();
        let mut verified2=verify_owned(&candidate,&stage,&data,&java,&verifier).unwrap();
        let mut consent2=approved(&candidate,&verified2);
        s.activate_verified_candidate(&candidate,&mut consent2,&mut verified2).unwrap();
        assert!(consent2.consumed&&verified2.consumed);
        register(&mut s,REPO,&index,false);assert!(request(&s,None,PKG,&bytes("v1"),AdmissionAction::Update).is_err());
        let fewer=fixture_index(&signer,PKG,106003,&ids[..1]);register(&mut s,REPO,&fewer,false);
        assert!(request(&s,None,PKG,&bytes("removed-source"),AdmissionAction::Update).is_err());
        let conflicting=fixture_index(&signer,&format!("{PKG}other"),106001,&ids[..1]);register(&mut s,other_repo,&conflicting,false);
        assert!(request(&s,Some(other_repo),&format!("{PKG}other"),&bytes("other"),AdmissionAction::Install).is_err());
        let wrong=fixture_index(&"0".repeat(64),PKG,106003,&ids);
        let r=s.review_repository(REPO,&wrong).unwrap();let token=r.id().to_owned();assert!(s.commit_repository(r,&token,true).is_err());
        // Unregister must never uninstall or lose source ownership.
        assert_eq!(dispatch(&mut s,json!({"kind":"remove-store","index":REPO}))["extensionStore"]["indexUrl"],REPO);
        assert_eq!(s.registry_source_inventory().unwrap()["totalCount"],3);
        assert_eq!(s.extension_catalogue(0,"fixture",None,&[],Some(true),false,true,None).unwrap()["totalCount"],1);
        drop(verified);drop(verified2);drop(s);
        let (s,_)=crate::read_native_state_dispatch::open_private_reader(&profile).unwrap();
        let a=active(&s,PKG).unwrap().unwrap();assert_eq!(a.code,106002);
        assert_eq!(s.registry_source_inventory().unwrap()["totalCount"],3);
        assert!(stage.join(format!("{}.jar",sha(&bytes("v1")))).exists());
        assert!(stage.join(format!("{}.jar",sha(&bytes("v2")))).exists());
        #[cfg(all(windows,feature="native-reader"))]
        {
            // Actual owned signed fixture was admitted above; no publisher
            // execution or network. Seed disposable permission rows only to
            // verify exact uninstall removes them while keeping user state.
            let mut s=s;
            use crate::read_native_state::{MangaInput,ChapterInput,ChapterManifest};
            let source_id=i64::MIN.to_string();
            let manga=s.upsert_manga(MangaInput{source:&source_id,locator:"/owned/manga",title:"Owned reading title",
                author:"",artist:"",description:"",genres:&[],raw:json!({"url":"/owned/manga","title":"Owned reading title"})}).unwrap();
            let chapter=s.upsert_chapters(manga,&source_id,"/owned/manga",&[ChapterInput{locator:"/owned/chapter",
                name:"Owned chapter",number:Some(1.0),source_order:1,scanlator:None,raw:json!({"url":"/owned/chapter","name":"Owned chapter"})}]).unwrap()[0];
            s.set_library(manga,true).unwrap();s.chapter_flags(&[chapter],None,Some(true)).unwrap();
            let open=s.open_chapter(chapter,ChapterManifest{source:&source_id,manga_locator:"/owned/manga",chapter_locator:"/owned/chapter",pages:3,digest:[9;32]}).unwrap();
            let session=open["session"].as_str().unwrap();
            s.record_verified_page(chapter,session,[9;32],1).unwrap();s.save_progress(chapter,session,[9;32],1,false).unwrap();
            s.close_chapter(chapter,session).unwrap();s.enqueue_downloads(&[chapter]).unwrap();
            let keep=downloads.join("owned-local-sentinel.cbz");fs::write(&keep,b"owned local archive sentinel").unwrap();
            let cached=s.cached_manga(manga).unwrap();let history=s.history().unwrap();let downloads_before=s.download_status().unwrap();
            let digest=[7u8;32];let catalog=[8u8;32];
            s.db.execute("INSERT INTO extension_source_policy VALUES(?1,?2,106002,?3,?4,'[]','[]',8)",params![source_id,PKG,digest.as_slice(),catalog.as_slice()]).unwrap();
            s.db.execute("INSERT INTO extension_source_media_origin VALUES(?1,'https://fixture.example.com',?2,106002,?3,?4)",params![source_id,PKG,digest.as_slice(),catalog.as_slice()]).unwrap();
            let uninstall:ReadAction=serde_json::from_value(json!({"kind":"uninstall-extension","package":PKG})).unwrap();
            let receipt=s.uninstall_native_extension(&uninstall).unwrap();
            assert_eq!(receipt["status"],"uninstalled");assert_eq!(receipt["retainedData"],true);
            assert!(active(&s,PKG).unwrap().is_none());
            assert_eq!(s.registry_source_inventory().unwrap()["totalCount"],1);
            let owners:i64=s.db.query_row("SELECT count(*) FROM extension_source WHERE package=?1",[PKG],|r|r.get(0)).unwrap();
            assert_eq!(owners,2);
            let policies:i64=s.db.query_row("SELECT count(*) FROM extension_source_policy WHERE package=?1",[PKG],|r|r.get(0)).unwrap();
            let media:i64=s.db.query_row("SELECT count(*) FROM extension_source_media_origin WHERE package=?1",[PKG],|r|r.get(0)).unwrap();
            assert_eq!((policies,media),(0,0));
            assert_eq!(s.cached_manga(manga).unwrap(),cached);assert_eq!(s.history().unwrap(),history);
            assert_eq!(s.download_status().unwrap(),downloads_before);assert_eq!(fs::read(&keep).unwrap(),b"owned local archive sentinel");
            assert_eq!(fs::read(stage.join(format!("{}.jar",sha(&bytes("v2"))))).unwrap(),bytes("v2"));
            // Uninstalled source identity remains owned; different package
            // cannot claim old manga. Same exact reviewed package is eligible
            // for a new explicit review, not silently installed.
            register(&mut s,other_repo,&conflicting,false);
            assert!(request(&s,Some(other_repo),&format!("{PKG}other"),&bytes("other"),AdmissionAction::Install).is_err());
            register(&mut s,REPO,&changed,true);
            assert!(request(&s,Some(REPO),PKG,&bytes("v2"),AdmissionAction::Install).is_ok());
            println!("ACTUAL_NATIVE_UNINSTALL_TOMBSTONE_AND_USER_STATE_RETAINED");
        }
    }
}
