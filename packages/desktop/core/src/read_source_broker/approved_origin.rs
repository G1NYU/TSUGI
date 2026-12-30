//! Private, native-only generic origin broker prototype. No activation or UI
//! bridge. The caller must establish signed package identity, verify the
//! app-owned catalog has no entry (including metadata-only), and reload exact
//! durable consent before each operation. Origin-wide metadata consent is not
//! a claim that arbitrary GET endpoints are side-effect free.
use super::*;
use super::manifest::{MediaOriginApproval,MediaOriginReview,selected_media_review,reviewed_media_route};
use super::profiles::{StoredPageLocator,fixed_identity_reserved};
use sha2::{Digest,Sha256};
use std::collections::{BTreeMap,BTreeSet};

const GAP:Duration=Duration::from_secs(1);
const MAX_ORIGINS:usize=16;
const MAX_OPERATION_BYTES:usize=16*1024*1024;
const MAX_QUERY:usize=4096;

#[derive(Clone,Copy)]
pub(crate) struct GenericIdentity<'a>{
    pub(crate) source:i64,pub(crate) package:&'a str,pub(crate) version_code:i64,
    pub(crate) package_sha256:[u8;32],pub(crate) signer_sha256:[u8;32],
}
impl GenericIdentity<'_>{
    pub(crate) fn policy_digest(&self)->Result<[u8;32],Failure>{Ok(Identity::new(*self)?.digest())}
}
/// Borrow only from an exact sealed durable native grant, never from a
/// publisher, repository metadata or renderer input.
pub(crate) struct GenericOriginGrant<'a>{
    pub(crate) source:i64,pub(crate) package:&'a str,pub(crate) version_code:i64,
    pub(crate) package_sha256:[u8;32],pub(crate) signer_sha256:[u8;32],
    pub(crate) policy_digest:[u8;32],pub(crate) origin:&'a str,
}
#[derive(Clone,PartialEq,Eq)]
struct Identity{source:i64,package:String,version_code:i64,package_sha256:[u8;32],signer_sha256:[u8;32]}
impl Identity{
    fn new(i:GenericIdentity<'_>)->Result<Self,Failure>{
        if i.source==0||i.version_code<=0||i.package_sha256==[0;32]||i.signer_sha256==[0;32]||
           !valid_package(i.package)||fixed_identity_reserved(i.source,i.package){return Err(Failure::Rejected)}
        Ok(Self{source:i.source,package:i.package.to_owned(),version_code:i.version_code,package_sha256:i.package_sha256,signer_sha256:i.signer_sha256})
    }
    fn digest(&self)->[u8;32]{
        let mut h=Sha256::new();h.update(b"TSUGI APPROVED PUBLIC ORIGIN 1\0");
        h.update(self.source.to_be_bytes());h.update((self.package.len()as u32).to_be_bytes());h.update(self.package.as_bytes());
        h.update(self.version_code.to_be_bytes());h.update(self.package_sha256);h.update(self.signer_sha256);h.finalize().into()
    }
    fn matches(&self,b:&ActorBinding)->bool{
        b.source==self.source&&b.package_sha256==self.package_sha256&&b.generation!=0
    }
}
fn valid_package(p:&str)->bool{
    p.len()<=255&&p.starts_with("eu.kanade.tachiyomi.extension.")&&
       p.split('.').all(|part|!part.is_empty()&&part.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'))
}
/// Native catalog entry guard is separate and mandatory. Reject an entire
/// mixed package if any declared source belongs to a specialist.
pub(crate) fn generic_origin_eligible_identity(package:&str,source_ids:&BTreeSet<String>)->bool{
    valid_package(package)&&!source_ids.is_empty()&&source_ids.len()<=256&&
        source_ids.iter().all(|id|canonical_source(id)&&!fixed_identity_reserved(id.parse().unwrap(),package))
}
fn exact_origin(raw:&str)->Result<String,Failure>{
    let url=public_url(raw)?;
    if url.path()!="/"||url.query().is_some()||url.origin().ascii_serialization()!=raw{return Err(Failure::Rejected)}
    Ok(raw.to_owned())
}
/// Native-only consent witness. Never serialize the raw URL, header, query,
/// response or credentials. The actor aborts the operation and may offer one
/// explicit review to the user (background operations must instead stop).
#[derive(Clone)]
pub(crate) struct OriginReview{identity:Identity,binding:ActorBinding,outer_seq:u64,op:ReaderOp,origin:String}
impl OriginReview{
    pub(crate) fn source(&self)->i64{self.identity.source}
    pub(crate) fn package(&self)->&str{&self.identity.package}
    pub(crate) fn version_code(&self)->i64{self.identity.version_code}
    pub(crate) fn package_sha256(&self)->[u8;32]{self.identity.package_sha256}
    pub(crate) fn signer_sha256(&self)->[u8;32]{self.identity.signer_sha256}
    pub(crate) fn policy_digest(&self)->[u8;32]{self.identity.digest()}
    pub(crate) fn generation(&self)->u64{self.binding.generation}
    pub(crate) fn outer_seq(&self)->u64{self.outer_seq}
    pub(crate) fn operation(&self)->ReaderOp{self.op}
    pub(crate) fn origin(&self)->&str{&self.origin}
}
pub(crate) struct ApprovedPublicOriginBroker{
    identity:Identity,metadata:BTreeSet<String>,rate:Arc<SourceRate>,active:AtomicBool,
}
enum OperationKind{Metadata,Image(Route)}
struct Budget{state:State,received:usize}
pub(crate) struct ApprovedOriginOperation<'a>{
    owner:&'a ApprovedPublicOriginBroker,binding:ActorBinding,outer_seq:u64,op:ReaderOp,
    deadline:Instant,kind:OperationKind,next:Mutex<u64>,budget:Mutex<Budget>,review:Mutex<Option<OriginReview>>,
}
impl ApprovedPublicOriginBroker{
    /// grants must be native durable metadata grants for
    /// this exact identity, never values from JAR/repository metadata/renderer.
    /// Empty is default deny and can surface one typed consent request.
    pub(crate) fn from_admitted(identity:GenericIdentity<'_>,grants:&[GenericOriginGrant<'_>],has_reviewed_policy:bool)->Result<Self,Failure>{
        if has_reviewed_policy||grants.len()>MAX_ORIGINS{return Err(Failure::Rejected)}
        let identity=Identity::new(identity)?;
        let mut metadata=BTreeSet::new();
        for grant in grants{
            if grant.source!=identity.source||grant.package!=identity.package||grant.version_code!=identity.version_code||
                grant.package_sha256!=identity.package_sha256||grant.signer_sha256!=identity.signer_sha256||
                grant.policy_digest!=identity.digest()||!metadata.insert(exact_origin(grant.origin)?){return Err(Failure::Rejected)}
        }
        let rate=Arc::new(SourceRate{source:identity.source.to_string(),gap:GAP,last:Mutex::new(None)});
        Ok(Self{identity,metadata,rate,active:AtomicBool::new(false)})
    }
    pub(crate) fn policy_digest(&self)->[u8;32]{self.identity.digest()}
    fn start(&self,binding:ActorBinding,outer_seq:u64,op:ReaderOp,deadline:Instant,kind:OperationKind)->Result<ApprovedOriginOperation<'_>,Failure>{
        if !self.identity.matches(&binding)||outer_seq==0||outer_seq>i64::MAX as u64||deadline<=Instant::now(){return Err(Failure::Rejected)}
        if self.active.compare_exchange(false,true,Ordering::AcqRel,Ordering::Acquire).is_err(){return Err(Failure::Busy)}
        Ok(ApprovedOriginOperation{owner:self,binding,outer_seq,op,kind,deadline:deadline.min(Instant::now()+MAX_OPERATION),
            next:Mutex::new(1),budget:Mutex::new(Budget{state:State{next_seq:1,sent:0},received:0}),review:Mutex::new(None)})
    }
    /// Current native operation already resolved exact DB target (when any).
    /// No networking for preference changes, cover guesses or arbitrary ops.
    pub(crate) fn begin(&self,binding:ActorBinding,outer_seq:u64,op:ReaderOp,deadline:Instant)->Result<ApprovedOriginOperation<'_>,Failure>{
        if !matches!(op,ReaderOp::Catalogue|ReaderOp::Details|ReaderOp::Pages|ReaderOp::Filters){return Err(Failure::Rejected)}
        self.start(binding,outer_seq,op,deadline,OperationKind::Metadata)
    }
    /// Caller proves exact current source/chapter relation, session token,
    /// ordered manifest digest and selected slot before passing stored pages.
    pub(crate) fn review_media_origin(&self,b:&ActorBinding,page:StoredPageLocator<'_>)->Result<MediaOriginReview,Failure>{
        if !self.identity.matches(b)||page.manga_locator.is_empty()||page.chapter_locator.is_empty()||
            [page.manga_locator,page.chapter_locator].iter().any(|s|s.len()>MAX_URL||s.chars().any(|c|c.is_control())){return Err(Failure::Rejected)}
        selected_media_review(b,page,self.policy_digest())
    }
    /// Separate durable media grant binds the same exact generic policy digest
    /// (which includes signer/version) and exact newly selected manifest page.
    /// No metadata grant automatically permits media.
    pub(crate) fn begin_reviewed_page_image(&self,b:ActorBinding,seq:u64,review:&MediaOriginReview,
        approval:MediaOriginApproval<'_>,deadline:Instant)->Result<ApprovedOriginOperation<'_>,Failure>{
        if !self.identity.matches(&b){return Err(Failure::Rejected)}
        let route=reviewed_media_route(&b,review,approval,self.policy_digest())?;
        self.start(b,seq,ReaderOp::Image,deadline,OperationKind::Image(route))
    }
}
impl Drop for ApprovedOriginOperation<'_>{fn drop(&mut self){self.owner.active.store(false,Ordering::Release)}}

fn sensitive_part(s:&str)->bool{
    let low=s.to_ascii_lowercase();
    let word=low.split('.').next().unwrap_or("");
    matches!(word,"login"|"logout"|"signin"|"sign-in"|"signout"|"sign-out"|"register"|"account"|"accounts"|"auth"|"oauth"|"admin"|"settings"|"profile"|"password"|"token"|"session"|"cookies"|"payment"|"billing"|"delete"|"upload"|"reset"|"captcha")||
        low.ends_with(".apk")||low.ends_with(".jar")||low.ends_with(".exe")||low.ends_with(".dll")
}
fn generic_document(raw:&str,method:Method)->Result<Route,Failure>{
    if !matches!(method,Method::Get|Method::Head){return Err(Failure::Rejected)}
    let url=public_url(raw)?;
    // Unsigned public document routes only. Fail closed on ambiguous percent
    // path encodings, nested URLs, obvious account/auth routes and credentials.
    if url.as_str()!=raw||url.path().len()>2048||url.path().contains('%')||url.path().contains("//")||
       url.path_segments().is_none_or(|parts|parts.clone().count()>32||parts.into_iter().any(|p|p.len()>256||sensitive_part(p)||
           !p.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.'|b'~')))){
        return Err(Failure::Rejected)
    }
    if url.query().is_some_and(|q|q.len()>MAX_QUERY||q.is_empty()){return Err(Failure::Rejected)}
    let mut query=BTreeMap::new();
    for (key,value) in url.query_pairs(){
        let low=key.to_ascii_lowercase();
        if query.len()>=24||!approved_key(&key)||matches!(low.as_str(),"key"|"code"|"auth"|"access_token"|"id_token")||
            value.len()>1024||value.chars().any(|c|c.is_control()||c=='\u{fffd}')||value.contains('%')||value.contains("://")||
            value.contains('\\')||["bearer ","token=","api_key=","apikey=","authorization=","muzo_live_","muzo_app_"].iter().any(|p|value.to_ascii_lowercase().contains(p))||
            query.insert(key.into_owned(),value.into_owned()).is_some(){return Err(Failure::Rejected)}
    }
    Ok(Route{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),path:url.path().to_owned(),methods:&[Method::Get,Method::Head],
        query_keys:&[],post_keys:&[],kind:Kind::Document,max_response:MAX_DOCUMENT,referrer_paths:&[],
        allow_rsc:false,require_rsc:false,request_shape:None,expected_query:Some(query)})
}
impl ApprovedOriginOperation<'_>{
    pub(crate) fn origin_review(&self)->Result<Option<OriginReview>,Failure>{
        self.review.lock().map(|r|r.clone()).map_err(|_|Failure::Unavailable)
    }
    pub(crate) fn callback(&self,current:&ActorBinding,f:&[u8],cancel:&AtomicBool)->Result<CallbackReply,Failure>{
        self.callback_with(current,f,cancel,public_agent)
    }
    pub(super) fn callback_with(&self,current:&ActorBinding,f:&[u8],cancel:&AtomicBool,make:impl Fn(&str,Duration,usize)->Attempt)->Result<CallbackReply,Failure>{
        // This is a terminal review result, not a child-visible response. No
        // new callback is accepted after it. Actor must stop/kill the operation.
        if self.origin_review()?.is_some(){return Err(Failure::NeedsOriginReview)}
        callback_frame_execute(current,&self.binding,self.outer_seq,self.op,&self.next,self.deadline,f,cancel,|meta,body|{
            if self.origin_review()?.is_some(){return Err(Failure::NeedsOriginReview)}
            let req:WireRequest=serde_json::from_slice(meta).map_err(|_|Failure::Rejected)?;
            let mut budget=self.budget.try_lock().map_err(|_|Failure::Busy)?;
            if req.seq!=budget.state.next_seq||!body.is_empty(){return Err(Failure::Rejected)}
            budget.state.next_seq=budget.state.next_seq.checked_add(1).ok_or(Failure::Rejected)?;
            let mut route=match &self.kind{OperationKind::Metadata=>generic_document(&req.url,req.method)?,OperationKind::Image(r)=>{if public_url(&req.url)?.as_str()!=req.url{return Err(Failure::Rejected)}r.clone()}};
            let left=MAX_OPERATION_BYTES.checked_sub(budget.received).filter(|n|*n>0).ok_or(Failure::TooLarge)?;
            route.max_response=route.max_response.min(left);
            let mut policy=Policy::new(&self.owner.rate.source,vec![route],vec![],GAP)?;
            policy.canonical_query=true;policy.allow_redirect=false;
            let admitted=policy.admit(&req,body)?;
            let origin=admitted.url.origin().ascii_serialization();
            if matches!(&self.kind,OperationKind::Metadata)&&!self.owner.metadata.contains(&origin){
                remaining(cancel,self.deadline)?;
                let mut review=self.review.lock().map_err(|_|Failure::Unavailable)?;
                *review=Some(OriginReview{identity:self.owner.identity.clone(),binding:self.binding.clone(),outer_seq:self.outer_seq,op:self.op,origin});
                return Err(Failure::NeedsOriginReview)
            }
            let mut last=self.owner.rate.last.try_lock().map_err(|_|Failure::Busy)?;
            let time=before_send(&mut budget.state,&mut last,GAP,cancel,self.deadline)?;
            let attempt=make(&admitted.route.host,time,admitted.route.max_response);
            match cancellable_send(attempt,&admitted,req.method,body,cancel,self.deadline)?{
                Hop::Reply{status,mime,body}=>{
                    budget.received=budget.received.checked_add(body.len()).filter(|n|*n<=MAX_OPERATION_BYTES).ok_or(Failure::TooLarge)?;
                    Ok(Reply{seq:req.seq,source:self.owner.rate.source.clone(),status,mime,body})
                },
                Hop::Redirect(_)=>Err(Failure::Rejected),
            }
        })
    }
}
