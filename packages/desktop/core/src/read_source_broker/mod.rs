//! Native Reader source broker. Internal-only policy and callback adapter; no bridge route or process launcher.
//! Caller retains one SourceBroker per approved source, checks exact registry approval/current package, binds live actor generation, and uses the existing bounded Job/pipe actor to send replies. Never enable ureq debug/trace for source requests; errors here are redacted enums. Image bytes require native decode validation before rendering.
//! Source/package/route approval and current operation identity are native-owned;
//! the child can only request a bounded callback while that operation is active.
use serde::Deserialize;
use std::{
    collections::HashSet,
    fmt, io::{self, Read},
    net::{IpAddr, SocketAddr},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use ureq::{
    Agent, Error as HttpError, http::{HeaderMap, Uri},
    config::Config,
    unversioned::{resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver}, transport::{Buffers, Connector, ConnectionDetails, DefaultConnector, NextTimeout, Transport}},
};
use url::{Host, Url};

const MAX_META: usize = 32 * 1024;
const MAX_REQUEST_BODY: usize = 256 * 1024;
const MAX_DOCUMENT: usize = 4 * 1024 * 1024;
const MAX_IMAGE: usize = 16 * 1024 * 1024;
const MAX_URL: usize = 8192;
const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_HOPS: usize = 2;
const MAX_NETWORK_CALLS: u8 = 24;
const MAX_OPERATION: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub(crate) enum Method { Get, Head, Post }
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind { Document, Image, RepositoryMetadata }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure { Rejected, Busy, Cancelled, Timeout, Unavailable, AccessDenied, TooLarge, UnsupportedContent }

// Diagnostics contain only fixed native stages and the closed refusal enum.
// Never format a request, response, URL, header, source ID or transport error.
fn report_failure(stage:&'static str,failure:Failure)->Failure{
    #[cfg(all(windows,feature="native-reader"))]
    if failure!=Failure::Cancelled{log::warn!("Native Reader broker stage={} reason={:?}",stage,failure);}
    #[cfg(not(all(windows,feature="native-reader")))]
    let _=stage;
    failure
}
fn diagnose<T>(stage:&'static str,result:Result<T,Failure>)->Result<T,Failure>{
    result.map_err(|failure|report_failure(stage,failure))
}

#[cfg(test)]
#[test]
fn diagnostics_preserve_result_and_every_refusal(){
    for failure in [Failure::Rejected,Failure::Busy,Failure::Cancelled,Failure::Timeout,
        Failure::Unavailable,Failure::AccessDenied,Failure::TooLarge,Failure::UnsupportedContent]{
        assert_eq!(diagnose::<()>("authored-test",Err(failure)),Err(failure));
    }
    assert_eq!(diagnose("authored-test",Ok(42)),Ok(42));
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Header { name: String, value: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireRequest {
    version: u8,
    seq: u64,
    source: String,
    method: Method,
    url: String,
    headers: Vec<Header>,
    body_len: usize,
}

// Construct these only from reviewed native policy. Never deserialize from a host/caller.
#[derive(Clone)]
struct Route {
    host: String,
    path: String,
    methods: &'static [Method],
    query_keys: &'static [&'static str],
    post_keys: &'static [&'static str],
    kind: Kind,
    max_response: usize,
    referrer_paths: &'static [&'static str],
    allow_rsc: bool,
    require_rsc: bool,
    request_shape: Option<fn(&Url)->bool>,
    expected_query: Option<std::collections::BTreeMap<String,String>>,
}
#[derive(Clone)]
struct Policy {
    source: String,
    routes: Vec<Route>,
    // Exact secondary origins (e.g. original site for a reviewed API Referer).
    referrer_hosts: Vec<String>,
    operation_referrer: Option<String>,
    min_gap: Duration,
    allow_redirect: bool,
    canonical_query: bool,
}
struct Admitted<'a> {
    url: Url,
    route: &'a Route,
    headers: Vec<(String, String)>,
}
pub struct Reply {
    pub seq: u64,
    pub source: String,
    pub status: u16,
    pub mime: Option<String>,
    // No remote headers, redirects, cookies, auth challenges, or raw exception.
    pub body: Vec<u8>,
}
struct State { next_seq: u64, sent: u8 }
/// Native session owns one shared entry per admitted source. Never constructed from child frames.
struct SourceRate { source: String, gap: Duration, last: Mutex<Option<Instant>> }
impl SourceRate {
    fn new(policy: &Policy) -> Arc<Self> {
        Arc::new(Self {source:policy.source.clone(),gap:policy.min_gap,last:Mutex::new(None)})
    }
}
struct Broker {
    policy: Policy,
    state: Mutex<State>,
    source_rate: Arc<SourceRate>,
    deadline: Instant,
}
fn canonical_source(value: &str) -> bool {
    value.parse::<i64>().ok().is_some_and(|id| id != 0 && id.to_string() == value)
}
fn domain(host: &str) -> bool {
    host.len() <= 253 && host.contains('.') && !host.ends_with('.') &&
        !["arpa", "example", "internal", "invalid", "local", "localhost", "onion", "test"]
            .iter().any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}"))) &&
        host.split('.').all(|label| {
            (1..=63).contains(&label.len()) && !label.starts_with('-') && !label.ends_with('-') &&
                label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}
fn public_url(raw: &str) -> Result<Url, Failure> {
    if raw.len() > MAX_URL || !raw.starts_with("https://") || raw.chars().any(|c| c.is_control() || c == '\\' || c == ' ') {
        return Err(Failure::Rejected);
    }
    let before_query = raw.split('?').next().ok_or(Failure::Rejected)?;
    if before_query[8..].split('/').next().is_some_and(|authority|authority.contains('@')){return Err(Failure::Rejected);}
    let lower = before_query.to_ascii_lowercase();
    // Disallow ambiguous path normalization and encoding of path delimiters.
    if ["%2f", "%5c", "%2e", "%00", "%0d", "%0a", "%25"].iter().any(|p| lower.contains(p)) ||
        before_query.split('/').any(|p| matches!(p, "." | "..")) {
        return Err(Failure::Rejected);
    }
    let url = Url::parse(raw).map_err(|_| Failure::Rejected)?;
    let Some(Host::Domain(host)) = url.host() else { return Err(Failure::Rejected); };
    if url.scheme() != "https" || url.port_or_known_default() != Some(443) ||
        !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() ||
        !domain(host) { return Err(Failure::Rejected); }
    Ok(url)
}
/// Parse a declared source base for dormant Scancore factory identity only.
/// This grants no network route. The existing broker still independently
/// pins public DNS, exact approved path, headers and bounded response.
pub(crate) fn scancore_declared_base(raw:&str)->Result<(String,String),Failure>{
    let url=public_url(raw)?;
    let origin=url.origin().ascii_serialization();
    if url.query().is_some()||!(raw==url.as_str()||raw==origin&&url.path()=="/"){return Err(Failure::Rejected)}
    Ok((origin,url.path().to_owned()))
}
const MAX_REPOSITORY_INDEX:usize=8*1024*1024;
/// Native metadata inspection only: caller has confirmed this exact direct
/// repository origin before transfer. No extension route, auth or delegation.
pub(crate) fn fetch_reviewed_repository_index(exact_url:&str,cancel:&AtomicBool)->Result<Vec<u8>,Failure>{
    fetch_repository_index_with(exact_url,cancel,public_agent)
}
fn fetch_repository_index_with(exact_url:&str,cancel:&AtomicBool,make:impl FnOnce(&str,Duration,usize)->Attempt)->Result<Vec<u8>,Failure>{
    let url=public_url(exact_url)?;
    if exact_url!=url.as_str()||url.query().is_some()||
        !matches!(url.path_segments().and_then(|s|s.last()),Some("index.pb"|"index.min.json"|"repo.json")){
        return Err(Failure::Rejected);
    }
    let deadline=Instant::now()+Duration::from_secs(15);
    let time=remaining(cancel,deadline)?;
    let host=url.host_str().ok_or(Failure::Rejected)?.to_owned();
    let route=Route{host,path:url.path().to_owned(),methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::RepositoryMetadata,
        max_response:MAX_REPOSITORY_INDEX,referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None,expected_query:None};
    let attempt=make(&route.host,time,MAX_REPOSITORY_INDEX);
    let admitted=Admitted{url,route:&route,headers:vec![]};
    match cancellable_send(attempt,&admitted,Method::Get,&[],cancel,deadline)?{
        Hop::Reply{status:200,body,..} if !body.is_empty()=>Ok(body),
        Hop::Redirect(_)=>Err(Failure::Rejected),
        _=>Err(Failure::Unavailable)
    }
}

fn check_query(url: &Url, route: &Route) -> Result<(), Failure> {
    let mut keys = HashSet::new();
    for (key, value) in url.query_pairs() {
        if !(route.query_keys.contains(&key.as_ref())||route.expected_query.as_ref().is_some_and(|q|q.contains_key(key.as_ref()))) || !keys.insert(key.into_owned()) ||
            value.len() > 1024 || value.chars().any(|c| c.is_control()) {
            return Err(Failure::Rejected);
        }
    }
    Ok(())
}
fn clean_headers(policy: &Policy, route: &Route, method: Method, headers: &[Header], body: &[u8]) -> Result<Vec<(String, String)>, Failure> {
    if headers.len() > 24 { return Err(Failure::Rejected); }
    let mut names = HashSet::new();
    let mut total = 0usize;
    let mut result = Vec::new();
    let mut post_type = false;
    let mut rsc_seen=false;
    for h in headers {
        total = total.checked_add(h.name.len()).and_then(|v| v.checked_add(h.value.len())).ok_or(Failure::Rejected)?;
        if total > MAX_HEADER_BYTES || h.name.len() > 64 || h.value.len() > 4096 ||
            h.value.bytes().any(|b| !matches!(b, b' '..=b'~')) {
            return Err(Failure::Rejected);
        }
        let name = h.name.to_ascii_lowercase();
        if !names.insert(name.clone()) { return Err(Failure::Rejected); }
        let mut value=h.value.clone();
        match name.as_str() {
            "accept" | "accept-language" if policy.canonical_query=>continue,
            "accept" | "accept-language" => (),
            "x-requested-with" if h.value == "XMLHttpRequest"&&policy.canonical_query=>continue,
            "x-requested-with" if h.value == "XMLHttpRequest" => (),
            "content-type" if method == Method::Post && matches!(h.value.as_str(),"application/json"|"application/json; charset=utf-8") => {
                let PostFields(object)=serde_json::from_slice::<PostFields>(body).map_err(|_|Failure::Rejected)?;
                if object.is_empty() || object.iter().any(|(k,v)| !route.post_keys.contains(&k.as_str()) || !scalar(v)) { return Err(Failure::Rejected); }
                post_type = true;value="application/json".into();
            }
            // Discard only an exact already-approved metadata host's root
            // hint. For metadata, require the same route host and GET/HEAD;
            // media still requires the exact selected page GET. Never send
            // Referer, Origin, arbitrary source headers or an added origin.
            "referer" if policy.canonical_query && policy.referrer_hosts.iter().any(|host|
                h.value == format!("https://{host}/") &&
                    ((route.kind == Kind::Image && method == Method::Get) ||
                     (route.kind == Kind::Document && matches!(method,Method::Get|Method::Head) && &route.host==host))) => continue,
            "origin" | "referer" if policy.canonical_query=>return Err(Failure::Rejected),
            "origin" | "referer" => {
                let url = public_url(&h.value)?;
                let host = url.host_str().ok_or(Failure::Rejected)?;
                if !policy.referrer_hosts.iter().any(|h|h==host)||url.query().is_some(){return Err(Failure::Rejected);}
                if name=="origin"{
                    if h.value!=url.origin().ascii_serialization(){return Err(Failure::Rejected);}
                }else if url.path()!="/" {
                    // A non-root Referer requires the native actor's exact
                    // approved current locator plus a reviewed route pattern.
                    if policy.operation_referrer.as_deref()!=Some(h.value.as_str())||
                        !route.referrer_paths.iter().any(|p|path_matches(p,url.path())) {return Err(Failure::Rejected);}
                }
            }
            "rsc" if route.allow_rsc && method==Method::Get && h.value=="1" => {rsc_seen=true;},
            // Inert source presentation/cache hints are bounded and stripped,
            // not forwarded as a browser identity. Native owns UA/encoding.
            "user-agent"|"accept-encoding"|"cache-control"|"pragma"|
            "sec-fetch-site"|"sec-fetch-mode"|"sec-fetch-dest"|"sec-fetch-user"|
            "sec-ch-ua"|"sec-ch-ua-mobile"|"sec-ch-ua-platform" => {
                if h.value.len()>512{return Err(Failure::Rejected);}continue;
            }
            "content-length" => {
                if h.value!=body.len().to_string(){return Err(Failure::Rejected);}
                continue; // native transport generates framing
            }
            // No cookies/auth/API keys, arbitrary forwarding headers,
            // proxy/framing overrides, browser challenges, or solver state.
            _ => return Err(Failure::Rejected),
        }
        result.push((name, value));
    }
    if policy.canonical_query{result.push(("accept".into(),if route.kind==Kind::Image{"image/png,image/jpeg,image/webp,image/gif,image/avif"}else{"application/json,text/html,text/plain,application/xhtml+xml"}.into()));}
    if route.require_rsc&&!rsc_seen{return Err(Failure::Rejected);}
    if method == Method::Post {
        if !post_type || body.is_empty() || body.len() > MAX_REQUEST_BODY { return Err(Failure::Rejected); }
    } else if !body.is_empty() { return Err(Failure::Rejected); }
    Ok(result)
}
struct PostFields(Vec<(String, serde_json::Value)>);
impl<'de> Deserialize<'de> for PostFields {
    fn deserialize<D:serde::Deserializer<'de>>(d:D)->Result<Self,D::Error>{
        struct Object;
        impl<'de> serde::de::Visitor<'de> for Object {
            type Value=PostFields;
            fn expecting(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{f.write_str("bounded unique flat JSON object")}
            fn visit_map<M:serde::de::MapAccess<'de>>(self,mut map:M)->Result<Self::Value,M::Error>{
                let mut keys=HashSet::new();let mut entries=Vec::new();
                while let Some((key,value))=map.next_entry::<String,serde_json::Value>()?{
                    if entries.len()>=32||!keys.insert(key.clone()){return Err(serde::de::Error::custom("duplicate or oversized fields"));}
                    entries.push((key,value));
                }
                Ok(PostFields(entries))
            }
        }
        d.deserialize_map(Object)
    }
}
fn scalar(v:&serde_json::Value)->bool {
    match v {
        serde_json::Value::String(s)=>s.len()<=1024&&!s.chars().any(|c|c.is_control()),
        serde_json::Value::Number(_) | serde_json::Value::Bool(_) | serde_json::Value::Null=>true,
        _=>false,
    }
}
fn approved_key(k:&str)->bool {
    let lower=k.to_ascii_lowercase();
    !k.is_empty()&&k.len()<=64&&k.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'))&&
        !["token","apikey","api_key","api-key","password","secret","session","authorization","credential","cookie","signature"]
            .iter().any(|needle|lower.contains(needle))&&lower!="auth"
}

fn route_sample(template:&str)->Result<String,Failure>{
    if !template.starts_with('/')||template.len()>2048||template.contains('?')||template.contains('#'){return Err(Failure::Rejected);}
    let mut sample=String::new();
    for (i,p) in template.split('/').enumerate(){
        if i>0 {sample.push('/');}
        if p=="{id}"{sample.push_str("tsugi-probe");}
        else {
            if p.contains('{')||p.contains('}')||matches!(p,"."|".."){return Err(Failure::Rejected);}
            sample.push_str(p);
        }
    }
    Ok(sample)
}
fn path_matches(template:&str,path:&str)->bool{
    let mut t=template.split('/');let mut p=path.split('/');
    loop{
        match (t.next(),p.next()){
            (None,None)=>return true,
            (Some("{id}"),Some(v)) if !v.is_empty()&&v.len()<=128&&!matches!(v,"."|"..")&&v.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'|b'.'))=>(),
            (Some(a),Some(b)) if a==b&&a!="{id}"=>(),
            _=>return false,
        }
    }
}
impl Policy {
    fn new(source: &str, routes: Vec<Route>, referrer_hosts: Vec<String>, min_gap: Duration) -> Result<Self, Failure> {
        if !canonical_source(source) || routes.is_empty() || routes.len() > 32 ||
            referrer_hosts.len() > 16 || referrer_hosts.iter().any(|h| !domain(h)) ||
            !(Duration::from_millis(250)..=Duration::from_secs(2)).contains(&min_gap) {
            return Err(Failure::Rejected);
        }
        let mut keys = HashSet::new();
        for r in &routes {
            let sample=route_sample(&r.path)?;
            if r.referrer_paths.len()>8||(!r.referrer_paths.is_empty()&&referrer_hosts.is_empty())||
                ((r.require_rsc&&!r.allow_rsc)||(r.allow_rsc&&(r.kind!=Kind::Document||!r.methods.contains(&Method::Get)))) {return Err(Failure::Rejected);}
            for path in r.referrer_paths{
                let sample=route_sample(path)?;
                let u=public_url(&format!("https://fixture.example.com{sample}"))?;
                if u.path()!=sample||u.query().is_some(){return Err(Failure::Rejected);}
            }
            let url = public_url(&format!("https://{}{}", r.host, sample))?;
            if !domain(&r.host) || url.host_str() != Some(r.host.as_str()) || url.path()!=sample || url.query().is_some() ||
                r.methods.is_empty() || r.max_response == 0 || r.kind==Kind::RepositoryMetadata ||
                r.max_response > (if r.kind == Kind::Image { MAX_IMAGE } else { MAX_DOCUMENT }) ||
                r.query_keys.iter().chain(r.post_keys.iter()).any(|k|!approved_key(k)) ||
                (r.methods.contains(&Method::Post) && r.post_keys.is_empty()) ||
                !keys.insert((r.host.as_str(), r.path.as_str())) || (r.kind == Kind::Image && r.methods.contains(&Method::Post)) {
                return Err(Failure::Rejected);
            }
        }
        Ok(Self { source: source.to_owned(), routes, referrer_hosts, operation_referrer:None, min_gap,allow_redirect:true,canonical_query:false })
    }
    fn route(&self, raw: &str, method: Method) -> Result<(Url, &Route), Failure> {
        let mut url = public_url(raw)?;
        let mut matches=self.routes.iter().filter(|r| {
            url.host_str() == Some(r.host.as_str()) && path_matches(&r.path,url.path()) && r.methods.contains(&method) && r.request_shape.is_none_or(|f|f(&url))
        });
        let route=matches.next().ok_or(Failure::Rejected)?;
        if matches.next().is_some(){return Err(Failure::Rejected);}
        check_query(&url, route)?;
        if let Some(expected)=&route.expected_query{
            if url.query_pairs().map(|(k,v)|(k.into_owned(),v.into_owned())).collect::<std::collections::BTreeMap<_,_>>()!=*expected{return Err(Failure::Rejected);}
            if self.canonical_query{url.set_query(None);if !expected.is_empty(){url.query_pairs_mut().extend_pairs(expected);}}
        }
        Ok((url, route))
    }
    fn admit(&self, req: &WireRequest, body: &[u8]) -> Result<Admitted<'_>, Failure> {
        let (url, route) = diagnose("request-route",self.route(&req.url, req.method))?;
        let headers = diagnose("request-headers",clean_headers(self, route, req.method, &req.headers, body))?;
        Ok(Admitted { url, route, headers })
    }
}


mod transport;
use transport::*;

impl Broker {
    #[cfg(test)]
    fn new(policy:Policy,deadline:Instant)->Self {
        let rate=SourceRate::new(&policy);
        Self::with_source(policy,deadline,rate).unwrap()
    }
    fn with_source(policy:Policy,deadline:Instant,source_rate:Arc<SourceRate>)->Result<Self,Failure> {
        if source_rate.source!=policy.source||source_rate.gap!=policy.min_gap{return Err(Failure::Rejected);}
        Ok(Self{policy,state:Mutex::new(State{next_seq:1,sent:0}),source_rate,deadline:deadline.min(Instant::now()+MAX_OPERATION)})
    }
    pub fn execute(&self,meta:&[u8],body:&[u8],cancel:&AtomicBool)->Result<Reply,Failure> {
        self.execute_with(meta,body,cancel,public_agent)
    }
    fn execute_with(&self,meta:&[u8],body:&[u8],cancel:&AtomicBool,make:impl Fn(&str,Duration,usize)->Attempt)->Result<Reply,Failure> {
        self.execute_with_send(meta,body,cancel,|admitted,method,body,time|{
            let agent=make(&admitted.route.host,time,admitted.route.max_response);
            cancellable_send(agent,admitted,method,body,cancel,self.deadline)
        })
    }
    fn execute_with_send(&self,meta:&[u8],body:&[u8],cancel:&AtomicBool,send:impl Fn(&Admitted<'_>,Method,&[u8],Duration)->Result<Hop,Failure>)->Result<Reply,Failure> {
        remaining(cancel,self.deadline)?;
        if meta.is_empty()||meta.len()>MAX_META||body.len()>MAX_REQUEST_BODY{return Err(Failure::Rejected);}
        let req:WireRequest=serde_json::from_slice(meta).map_err(|_|Failure::Rejected)?;
        if req.version!=1||req.body_len!=body.len()||req.source!=self.policy.source||!canonical_source(&req.source)||req.seq>i64::MAX as u64 {
            return Err(Failure::Rejected);
        }
        let mut state=self.state.try_lock().map_err(|_|Failure::Busy)?;
        if req.seq!=state.next_seq{return Err(Failure::Rejected);}
        let mut last_send=self.source_rate.last.try_lock().map_err(|_|Failure::Busy)?;
        state.next_seq=state.next_seq.checked_add(1).ok_or(Failure::Rejected)?;
        let mut admitted=self.policy.admit(&req,body)?;
        let mut hops=0usize;
        loop {
            let time=diagnose("request-scheduling",before_send(&mut state,&mut last_send,self.source_rate.gap,cancel,self.deadline))?;
            match send(&admitted,req.method,body,time)? {
                Hop::Reply{status,mime,body}=>return Ok(Reply{seq:req.seq,source:self.policy.source.clone(),status,mime,body}),
                Hop::Redirect(location)=>{
                    if !self.policy.allow_redirect||hops>=MAX_HOPS{return diagnose("redirect-policy",Err(Failure::Rejected));}hops+=1;
                    // Revalidate against exact approved route and same origin, not merely public DNS.
                    if location.bytes().any(|b|b.is_ascii_control()||b==b'\\') || location.split('?').next().unwrap_or("").split('/').any(|p|matches!(p,"."|"..")) || location.contains('%') && ["%2f","%5c","%2e","%00","%0d","%0a","%25"].iter().any(|v|location.to_ascii_lowercase().contains(v)) {
                        return Err(Failure::Rejected);
                    }
                    let target=admitted.url.join(&location).map_err(|_|Failure::Rejected)?;
                    let (url,route)=self.policy.route(target.as_str(),req.method)?;
                    if url.origin()!=admitted.url.origin() || route.kind!=admitted.route.kind{return Err(Failure::Rejected);}
                    admitted.headers=clean_headers(&self.policy,route,req.method,&req.headers,body)?;
                    admitted.url=url;admitted.route=route;
                }
            }
        }
    }
}


pub(crate) const CALLBACK_OP:u8=0x7f;
pub(crate) const MAX_CALLBACK_PAYLOAD:usize=37+MAX_META+MAX_REQUEST_BODY;

/// The actor supplies these only from an already-admitted native package and
/// a live native process generation. Never deserialize from renderer or JAR.
#[derive(Clone,PartialEq,Eq)]
pub(crate) struct ActorBinding{
    pub(crate) source:i64,
    pub(crate) package_sha256:[u8;32],
    pub(crate) generation:u64,
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
#[repr(u8)]
pub(crate) enum ReaderOp { Catalogue=2,Details=3,Pages=4,Image=5,Filters=7,Preferences=8,SetPreference=9,Cover=10,ResolveImage=11 }

/// Reviewed native route definitions, scoped to a user-approved configuration
/// base by index. The extension cannot supply this definition. "{id}" is a
/// single bounded ASCII path segment, never an arbitrary path or authority.
pub(crate) struct RouteDefinition{
    pub(crate) destination:usize,
    pub(crate) relative_path:&'static str,
    pub(crate) methods:&'static [Method],
    pub(crate) query_keys:&'static [&'static str],
    pub(crate) post_keys:&'static [&'static str],
    pub(crate) kind:Kind,
    pub(crate) max_response:usize,
    pub(crate) operations:&'static [ReaderOp],
    pub(crate) referrer_paths:&'static [&'static str],
    pub(crate) allow_rsc:bool,
    pub(crate) require_rsc:bool,
    pub(crate) request_shape:Option<fn(&Url)->bool>,
}
struct ApprovedBase{host:String,path:String}
fn approval_base(raw:&str)->Result<ApprovedBase,Failure>{
    let url=public_url(raw)?;
    if url.query().is_some()|| !(raw==url.as_str()||raw==url.origin().ascii_serialization()) {
        return Err(Failure::Rejected);
    }
    let path=url.path().trim_end_matches('/').to_owned();
    if path.contains('{')||path.contains('}') {return Err(Failure::Rejected);}
    Ok(ApprovedBase{host:url.host_str().ok_or(Failure::Rejected)?.to_owned(),path})
}

struct ApprovedRoute{route:Route,operations:&'static [ReaderOp]}

/// Keep one instance per approved source in the native registry/actor across
/// host wakes. This retains source-wide rate timing and one active operation.
/// It is not a registry, credential store or automatic source approval.
pub(crate) struct SourceBroker{
    source:i64,
    package_sha256:[u8;32],
    approved:Vec<ApprovedRoute>,
    policy:Policy,
    rate:Arc<SourceRate>,
    active:AtomicBool,
}
pub(crate) struct BrokerOperation<'a>{
    source:&'a SourceBroker,
    actor:ActorBinding,
    seq:u64,op:ReaderOp,
    next:Mutex<u64>,
    broker:Broker,
}
/// Exactly one V2 callback reply, including the 4-byte length prefix. Native
/// caller may map the redacted refusal enum to a local error; never pass raw
/// remote exceptions or headers to the child/renderer.
pub(crate) struct CallbackReply{
    pub(crate) bytes:Vec<u8>,
    pub(crate) refusal:Option<Failure>,
}
impl SourceBroker{
    /// approved_bases/referrer_bases must be native registry/configuration
    /// approvals (not arbitrary extension-requested URLs). No HTTP, private
    /// address, extra port, userinfo, wildcard or implicit secondary domain.
    pub(crate) fn from_registered(
        source:i64,package_sha256:[u8;32],approved_bases:&[String],referrer_bases:&[String],
        definitions:Vec<RouteDefinition>,min_gap:Duration,
    )->Result<Self,Failure>{
        if source==0||package_sha256==[0;32]||approved_bases.is_empty()||approved_bases.len()>16||
            referrer_bases.len()>16||definitions.is_empty()||definitions.len()>32{
            return Err(Failure::Rejected);
        }
        let bases=approved_bases.iter().map(|b|approval_base(b)).collect::<Result<Vec<_>,_>>()?;
        let mut keys=HashSet::new();
        if bases.iter().any(|b|!keys.insert((b.host.as_str(),b.path.as_str()))){return Err(Failure::Rejected);}
        let mut referrers=Vec::new();
        for b in referrer_bases{
            let b=approval_base(b)?;
            // No arbitrary sensitive path in Referer. A future source-specific
            // reviewed route policy may explicitly admit its own public locator.
            if !b.path.is_empty()||referrers.contains(&b.host){return Err(Failure::Rejected);}
            referrers.push(b.host);
        }
        let mut approved=Vec::with_capacity(definitions.len());
        for d in definitions{
            let base=bases.get(d.destination).ok_or(Failure::Rejected)?;
            if d.operations.is_empty()||!d.relative_path.starts_with('/')||d.relative_path.starts_with("//"){
                return Err(Failure::Rejected);
            }
            // No mixed operation/response kind: only image/cover requests may
            // produce image bytes; metadata requests cannot become images.
            if d.operations.iter().any(|op|matches!(op,ReaderOp::Image|ReaderOp::Cover)!=(d.kind==Kind::Image)){
                return Err(Failure::Rejected);
            }
            let route=Route{host:base.host.clone(),path:format!("{}{}",base.path,d.relative_path),methods:d.methods,
                query_keys:d.query_keys,post_keys:d.post_keys,kind:d.kind,max_response:d.max_response,
                referrer_paths:d.referrer_paths,allow_rsc:d.allow_rsc,require_rsc:d.require_rsc,request_shape:d.request_shape,expected_query:None};
            approved.push(ApprovedRoute{route,operations:d.operations});
        }
        let policy=Policy::new(&source.to_string(),approved.iter().map(|r|r.route.clone()).collect(),referrers,min_gap)?;
        let rate=SourceRate::new(&policy);
        Ok(Self{source,package_sha256,approved,policy,rate,active:AtomicBool::new(false)})
    }
    pub(crate) fn begin(&self,actor:ActorBinding,outer_seq:u64,op:ReaderOp,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        self.begin_with_referrer(actor,outer_seq,op,None,deadline)
    }
    /// Optional exact native-owned current public locator. The route must
    /// already permit its path pattern on an explicitly approved referrer host.
    pub(crate) fn begin_with_referrer(&self,actor:ActorBinding,outer_seq:u64,op:ReaderOp,referrer:Option<&str>,deadline:Instant)->Result<BrokerOperation<'_>,Failure>{
        let routes=self.approved.iter().filter(|r|r.operations.contains(&op)).map(|r|r.route.clone()).collect::<Vec<_>>();
        self.begin_routes(actor,outer_seq,op,referrer,deadline,routes)
    }
    // Private to the broker module and reviewed profile child module. A
    // profile may attach one exact native stored page locator to one operation.
    fn begin_routes(&self,actor:ActorBinding,outer_seq:u64,op:ReaderOp,referrer:Option<&str>,deadline:Instant,routes:Vec<Route>)->Result<BrokerOperation<'_>,Failure>{
        self.begin_routes_mode(actor,outer_seq,op,referrer,deadline,routes,false)
    }
    fn begin_routes_mode(&self,actor:ActorBinding,outer_seq:u64,op:ReaderOp,referrer:Option<&str>,deadline:Instant,routes:Vec<Route>,strict_manifest:bool)->Result<BrokerOperation<'_>,Failure>{
        self.begin_routes_policy(actor,outer_seq,op,referrer,deadline,routes,strict_manifest,false)
    }
    // Only the separately reviewed Scancore cover receipt invokes this
    // helper. Legacy cover operations keep their existing referrer policy.
    fn begin_scancore_cover_routes(&self,actor:ActorBinding,outer_seq:u64,deadline:Instant,routes:Vec<Route>)->Result<BrokerOperation<'_>,Failure>{
        self.begin_routes_policy(actor,outer_seq,ReaderOp::Cover,None,deadline,routes,true,true)
    }
    fn begin_routes_policy(&self,actor:ActorBinding,outer_seq:u64,op:ReaderOp,referrer:Option<&str>,deadline:Instant,routes:Vec<Route>,strict_manifest:bool,scancore_cover:bool)->Result<BrokerOperation<'_>,Failure>{
        if actor.source!=self.source||actor.package_sha256!=self.package_sha256||actor.generation==0||
            outer_seq==0||outer_seq>i64::MAX as u64||deadline<=Instant::now(){return Err(Failure::Rejected);}
        let referrer_hosts=if scancore_cover {
            if op!=ReaderOp::Cover||referrer.is_some()||!strict_manifest{return Err(Failure::Rejected)}
            Vec::new()
        }else{self.policy.referrer_hosts.clone()};
        let mut policy=Policy::new(&self.policy.source,routes,referrer_hosts,self.policy.min_gap)?;
        if strict_manifest{policy.allow_redirect=false;policy.canonical_query=true;}
        if let Some(raw)=referrer{
            let url=public_url(raw)?;
            if raw!=url.as_str()||url.query().is_some()||
                !url.host_str().is_some_and(|host|policy.referrer_hosts.iter().any(|h|h==host))||
                !policy.routes.iter().any(|r|r.referrer_paths.iter().any(|p|path_matches(p,url.path()))){
                return Err(Failure::Rejected);
            }
            policy.operation_referrer=Some(raw.to_owned());
        }
        let broker=Broker::with_source(policy,deadline,self.rate.clone())?;
        if self.active.compare_exchange(false,true,Ordering::AcqRel,Ordering::Acquire).is_err(){return Err(Failure::Busy);}
        Ok(BrokerOperation{source:self,actor,seq:outer_seq,op,next:Mutex::new(1),broker})
    }
}
impl Drop for BrokerOperation<'_>{fn drop(&mut self){self.source.active.store(false,Ordering::Release);}}
fn frame_u64(bytes:&[u8])->u64{u64::from_be_bytes(bytes.try_into().expect("fixed frame slice"))}
fn frame_u32(bytes:&[u8])->usize{u32::from_be_bytes(bytes.try_into().expect("fixed frame slice")) as usize}
impl BrokerOperation<'_>{
    /// Payload excludes the incoming 4-byte length prefix, already bounded by
    /// the actor. Check native current generation/package again, and exact
    /// V2 outer identity + strictly increasing nested seq. Wrong framing is
    /// fatal; ordinary denied requests produce status0 scoped reply.
    pub(crate) fn callback(&self,current:&ActorBinding,payload:&[u8],cancel:&AtomicBool)->Result<CallbackReply,Failure>{
        self.callback_with(current,payload,cancel,public_agent)
    }
    fn callback_with(&self,current:&ActorBinding,f:&[u8],cancel:&AtomicBool,make:impl Fn(&str,Duration,usize)->Attempt)->Result<CallbackReply,Failure>{
        self.callback_execute(current,f,cancel,|meta,body|self.broker.execute_with(meta,body,cancel,make))
    }
    // Private authored fixture transport: exact inert endpoint and bytes, no socket or
    // external host resolution. Only the contained fixture actor can call this. Reuse the real callback, policy and rate gates.
    #[cfg(any(test,feature="native-reader-contained-fixture"))]
    pub(crate) fn callback_authored(&self,current:&ActorBinding,f:&[u8],cancel:&AtomicBool)->Result<CallbackReply,Failure>{
        self.callback_execute(current,f,cancel,|meta,body|self.broker.execute_with_send(meta,body,cancel,|admitted,method,body,_|{
            if admitted.url.as_str()!="https://fixture.example.com/catalogue"||method!=Method::Get||!body.is_empty(){return Err(Failure::Rejected);}
            Ok(Hop::Reply{status:200,mime:Some("application/json".into()),body:br#"{"authored":true}"#.to_vec()})
        }))
    }
    // ISOLATED TEST HARNESS ONLY. Real authority/framing/route/header/rate
    // checks; replace the final transport with exact original authored bytes.
    #[cfg(test)]
    pub(crate) fn callback_scancore_fixture(&self,current:&ActorBinding,f:&[u8],cancel:&AtomicBool,
        reply:&impl Fn(&str)->Option<(String,Vec<u8>)>)->Result<CallbackReply,Failure>{
        self.callback_execute(current,f,cancel,|meta,body|self.broker.execute_with_send(meta,body,cancel,|admitted,method,body,_|{
            if method!=Method::Get||!body.is_empty(){return Err(Failure::Rejected)}
            // Strict manifest mode canonicalizes Accept and strips
            // source Accept-Language and UA; do not broaden forwarding.
            let accept=if admitted.route.kind==Kind::Image{"image/png,image/jpeg,image/webp,image/gif,image/avif"}else{"application/json,text/html,text/plain,application/xhtml+xml"};
            if admitted.headers!=[("accept".to_owned(),accept.to_owned())]{return Err(Failure::Rejected)}
            let (mime,bytes)=reply(admitted.url.as_str()).ok_or(Failure::Rejected)?;
            Ok(Hop::Reply{status:200,mime:Some(mime),body:bytes})
        }))
    }
    fn callback_execute(&self,current:&ActorBinding,f:&[u8],cancel:&AtomicBool,execute:impl FnOnce(&[u8],&[u8])->Result<Reply,Failure>)->Result<CallbackReply,Failure>{
        remaining(cancel,self.broker.deadline)?;
        if current!=&self.actor || !(37..=MAX_CALLBACK_PAYLOAD).contains(&f.len())||
            f[0]!=2||f[1]!=CALLBACK_OP||frame_u64(&f[2..10])!=self.seq||
            i64::from_be_bytes(f[10..18].try_into().unwrap())!=self.actor.source||
            f[18]!=4||f[19]!=1||f[20]!=self.op as u8{
            return Err(Failure::Rejected);
        }
        let seq=frame_u64(&f[21..29]);let m=frame_u32(&f[29..33]);let b=frame_u32(&f[33..37]);
        if seq==0||seq>MAX_NETWORK_CALLS as u64||m==0||m>MAX_META||b>MAX_REQUEST_BODY||f.len()!=37+m+b{
            return Err(Failure::Rejected);
        }
        let meta=&f[37..37+m];let body=&f[37+m..];
        let wire:WireRequest=serde_json::from_slice(meta).map_err(|_|Failure::Rejected)?;
        if wire.version!=1||wire.seq!=seq||wire.source!=self.source.policy.source||wire.body_len!=b{
            return Err(Failure::Rejected);
        }
        let mut next=self.next.try_lock().map_err(|_|Failure::Busy)?;
        if *next!=seq{return Err(Failure::Rejected);}
        *next=next.checked_add(1).ok_or(Failure::Rejected)?;
        let result=execute(meta,body);
        let (status,mime,body,refusal)=match result{
            Ok(r)=>{
                if r.seq!=seq||r.source!=self.source.policy.source{return Err(Failure::Rejected);}
                (r.status,r.mime.unwrap_or_default(),r.body,None)
            }
            Err(e @ (Failure::Busy|Failure::Cancelled|Failure::Timeout))=>return Err(e),
            Err(e)=>(0,String::new(),Vec::new(),Some(e)),
        };
        if mime.len()>128||body.len()>MAX_IMAGE{return Err(Failure::TooLarge);}
        let payload_len=36usize+mime.len()+body.len();
        let mut bytes=Vec::with_capacity(4+payload_len);
        bytes.extend_from_slice(&(payload_len as u32).to_be_bytes());
        bytes.extend_from_slice(&[2,CALLBACK_OP]);bytes.extend_from_slice(&self.seq.to_be_bytes());
        bytes.extend_from_slice(&self.actor.source.to_be_bytes());
        bytes.extend_from_slice(&[1,self.op as u8]);bytes.extend_from_slice(&seq.to_be_bytes());
        bytes.extend_from_slice(&status.to_be_bytes());bytes.extend_from_slice(&(mime.len()as u16).to_be_bytes());
        bytes.extend_from_slice(&(body.len()as u32).to_be_bytes());bytes.extend_from_slice(mime.as_bytes());bytes.extend_from_slice(&body);
        Ok(CallbackReply{bytes,refusal})
    }
}

#[cfg(feature="native-reader-experiment")]
pub mod web_chapter;
pub(crate) mod profiles;
pub(crate) mod manifest;
#[cfg(test)]
mod tests;

#[cfg(test)]
pub(crate) mod peppercarrot_qa;
