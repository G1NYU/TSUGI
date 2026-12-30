//! Isolated authored Reader source request broker lab. No production wiring.
//! Source/package/route approval and current operation identity are native-owned;
//! the child can only request a bounded callback while that operation is active.
use serde::Deserialize;
use std::{
    collections::HashSet,
    fmt, io::Read,
    net::{IpAddr, SocketAddr},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use ureq::{
    Agent, Error as HttpError, http::{HeaderMap, Uri},
    config::Config,
    unversioned::{resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver}, transport::{DefaultConnector, NextTimeout}},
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
enum Method { Get, Head, Post }
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind { Document, Image }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure { Rejected, Busy, Cancelled, Timeout, Unavailable, AccessDenied, TooLarge, UnsupportedContent }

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
struct Route {
    host: &'static str,
    path: &'static str,
    methods: &'static [Method],
    query_keys: &'static [&'static str],
    post_keys: &'static [&'static str],
    kind: Kind,
    max_response: usize,
}
struct Policy {
    source: String,
    routes: Vec<Route>,
    // Exact secondary origins (e.g. original site for a reviewed API Referer).
    referrer_hosts: Vec<&'static str>,
    min_gap: Duration,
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
fn check_query(url: &Url, route: &Route) -> Result<(), Failure> {
    let mut keys = HashSet::new();
    for (key, value) in url.query_pairs() {
        if !route.query_keys.contains(&key.as_ref()) || !keys.insert(key.into_owned()) ||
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
    for h in headers {
        total = total.checked_add(h.name.len()).and_then(|v| v.checked_add(h.value.len())).ok_or(Failure::Rejected)?;
        if total > MAX_HEADER_BYTES || h.name.len() > 64 || h.value.len() > 4096 ||
            h.value.bytes().any(|b| !matches!(b, b' '..=b'~')) {
            return Err(Failure::Rejected);
        }
        let name = h.name.to_ascii_lowercase();
        if !names.insert(name.clone()) { return Err(Failure::Rejected); }
        match name.as_str() {
            "accept" | "accept-language" => (),
            "x-requested-with" if h.value == "XMLHttpRequest" => (),
            "content-type" if method == Method::Post && h.value == "application/json" => {
                let PostFields(object)=serde_json::from_slice::<PostFields>(body).map_err(|_|Failure::Rejected)?;
                if object.is_empty() || object.iter().any(|(k,v)| !route.post_keys.contains(&k.as_str()) || !scalar(v)) { return Err(Failure::Rejected); }
                post_type = true;
            }
            "origin" | "referer" => {
                let url = public_url(&h.value)?;
                let host = url.host_str().ok_or(Failure::Rejected)?;
                if !policy.referrer_hosts.contains(&host) || url.query().is_some() ||
                    (name == "origin" && h.value != url.origin().ascii_serialization()) {
                    return Err(Failure::Rejected);
                }
            }
            // Source-supplied cookies/auth, proxy, framing, UA spoofing, arbitrary
            // X-headers and encodings are unsupported. Native owns the UA/identity encoding.
            _ => return Err(Failure::Rejected),
        }
        result.push((name, h.value.clone()));
    }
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
    !k.is_empty()&&k.len()<=64&&k.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'_'|b'-'))&&
        !["token","apikey","api_key","password","secret","session","authorization","auth","cookie","signature"]
            .contains(&k.to_ascii_lowercase().as_str())
}
impl Policy {
    fn new(source: &str, routes: Vec<Route>, referrer_hosts: Vec<&'static str>, min_gap: Duration) -> Result<Self, Failure> {
        if !canonical_source(source) || routes.is_empty() || routes.len() > 32 ||
            referrer_hosts.len() > 16 || referrer_hosts.iter().any(|h| !domain(h)) ||
            !(Duration::from_millis(250)..=Duration::from_secs(2)).contains(&min_gap) {
            return Err(Failure::Rejected);
        }
        let mut keys = HashSet::new();
        for r in &routes {
            let url = public_url(&format!("https://{}{}", r.host, r.path))?;
            if !domain(r.host) || url.host_str() != Some(r.host) || url.path()!=r.path || url.query().is_some() ||
                r.methods.is_empty() || r.max_response == 0 ||
                r.max_response > (if r.kind == Kind::Image { MAX_IMAGE } else { MAX_DOCUMENT }) ||
                r.query_keys.iter().chain(r.post_keys.iter()).any(|k|!approved_key(k)) ||
                (r.methods.contains(&Method::Post) && r.post_keys.is_empty()) ||
                !keys.insert((r.host, r.path)) || (r.kind == Kind::Image && r.methods.contains(&Method::Post)) {
                return Err(Failure::Rejected);
            }
        }
        Ok(Self { source: source.to_owned(), routes, referrer_hosts, min_gap })
    }
    fn route(&self, raw: &str, method: Method) -> Result<(Url, &Route), Failure> {
        let url = public_url(raw)?;
        let route = self.routes.iter().find(|r| {
            url.host_str() == Some(r.host) && url.path() == r.path && r.methods.contains(&method)
        }).ok_or(Failure::Rejected)?;
        check_query(&url, route)?;
        Ok((url, route))
    }
    fn admit(&self, req: &WireRequest, body: &[u8]) -> Result<Admitted<'_>, Failure> {
        let (url, route) = self.route(&req.url, req.method)?;
        let headers = clean_headers(self, route, req.method, &req.headers, body)?;
        Ok(Admitted { url, route, headers })
    }
}

// Conservative global-unicast policy; reject special-use networks including mixed
// DNS answers, mapped/translated/transition IPv6, loopback and scoped addresses.
fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a,b,c,_] = v.octets();
            !(a == 0 || a == 10 || a == 127 || a >= 224 ||
                (a==100 && (64..=127).contains(&b)) || (a==169 && b==254) ||
                (a==172 && (16..=31).contains(&b)) || (a==192 && b==168) ||
                (a==192 && b==0 && (c==0 || c==2)) || (a==192 && b==88 && c==99) ||
                (a==198 && (b==18 || b==19)) || (a==198 && b==51 && c==100) ||
                (a==203 && b==0 && c==113))
        }
        IpAddr::V6(v) => {
            let [a,b,_,_,_,_,_,_] = v.segments();
            (a & 0xe000) == 0x2000 &&
                !(a == 0x2001 && (b < 0x0200 || b == 0x0db8)) &&
                a != 0x2002 && !(a == 0x3fff && (b & 0xf000) == 0)
        }
    }
}
fn valid_addresses(iter: impl IntoIterator<Item=SocketAddr>) -> bool {
    let mut count=0usize;
    for a in iter {
        count+=1;
        if a.port()!=443 || !public_ip(a.ip()) || matches!(a, SocketAddr::V6(v) if v.scope_id()!=0 || v.flowinfo()!=0) {
            return false;
        }
    }
    (1..=16).contains(&count)
}
struct CheckedResolver<R> { host: String, delegate: R }
impl<R> fmt::Debug for CheckedResolver<R> {
    fn fmt(&self, f:&mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("CheckedReaderResolver") }
}
impl<R: Resolver> Resolver for CheckedResolver<R> {
    fn resolve(&self, uri: &Uri, config: &Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, HttpError> {
        if uri.scheme_str()!=Some("https") || uri.host()!=Some(self.host.as_str()) || uri.port_u16().unwrap_or(443)!=443 {
            return Err(HttpError::HostNotFound);
        }
        let addrs=self.delegate.resolve(uri,config,timeout)?;
        if !valid_addresses(addrs.iter().copied()) { return Err(HttpError::HostNotFound); }
        // The default connector is given these very SocketAddrs, not a hostname
        // to resolve again. No proxy and no redirect in the Agent.
        Ok(addrs)
    }
}
fn config(remaining: Duration, #[cfg(test)] fixture_tls: Option<ureq::tls::TlsConfig>) -> Config {
    #[allow(unused_mut)] let mut builder=Agent::config_builder()
        .proxy(None).max_redirects(0).max_redirects_will_error(false).http_status_as_error(false)
        .max_response_header_size(MAX_HEADER_BYTES)
        .timeout_global(Some(remaining))
        .timeout_resolve(Some(remaining.min(Duration::from_secs(2))))
        .timeout_connect(Some(remaining.min(Duration::from_secs(4))))
        .timeout_per_read(Some(remaining.min(Duration::from_secs(5))))
        .timeout_per_write(Some(remaining.min(Duration::from_secs(4))));
    #[cfg(test)] if let Some(tls)=fixture_tls {builder=builder.tls_config(tls);}
    builder.build()
}
fn public_agent(host: &str, remaining: Duration) -> Agent {
    #[cfg(test)] let cfg=config(remaining,None);
    #[cfg(not(test))] let cfg=config(remaining);
    Agent::with_parts(cfg, DefaultConnector::default(),
        CheckedResolver { host: host.to_owned(), delegate: DefaultResolver::default() })
}
fn remaining(cancel: &AtomicBool, deadline: Instant) -> Result<Duration, Failure> {
    if cancel.load(Ordering::Acquire) { return Err(Failure::Cancelled); }
    deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or(Failure::Timeout)
}
fn before_send(state: &mut State, last_send: &mut Option<Instant>, gap: Duration, cancel: &AtomicBool, deadline: Instant) -> Result<Duration, Failure> {
    if state.sent>=MAX_NETWORK_CALLS { return Err(Failure::Rejected); }
    if let Some(last)=*last_send {
        while let Some(left)=(last+gap).checked_duration_since(Instant::now()) {
            if left.is_zero() { break; }
            let time=remaining(cancel,deadline)?;
            thread::sleep(left.min(time).min(Duration::from_millis(20)));
        }
    }
    let time=remaining(cancel,deadline)?;
    state.sent+=1; *last_send=Some(Instant::now());
    Ok(time)
}
fn one_header<'a>(map: &'a HeaderMap,name:&str) -> Result<Option<&'a str>,Failure> {
    let all=map.get_all(name);
    let mut values=all.iter();
    let Some(v)=values.next() else { return Ok(None); };
    if values.next().is_some() { return Err(Failure::Rejected); }
    v.to_str().map(Some).map_err(|_| Failure::Rejected)
}
fn acceptable_mime(raw: &str, kind: Kind) -> Option<String> {
    let mime=raw.split(';').next()?.trim().to_ascii_lowercase();
    match kind {
        Kind::Document if matches!(mime.as_str(),"application/json"|"text/html"|"application/xhtml+xml"|"text/plain"|"text/x-component")=>Some(mime),
        Kind::Image if matches!(mime.as_str(),"image/png"|"image/jpeg"|"image/webp"|"image/gif"|"image/avif")=>Some(mime),
        _=>None,
    }
}
fn image_magic(mime:&str,b:&[u8])->bool {
    match mime {
        "image/png"=>b.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg"=>b.starts_with(&[0xff,0xd8,0xff]),
        "image/webp"=>b.starts_with(b"RIFF") && b.get(8..12)==Some(b"WEBP"),
        "image/gif"=>b.starts_with(b"GIF87a")||b.starts_with(b"GIF89a"),
        "image/avif"=>b.get(4..12)==Some(b"ftypavif")||b.get(4..12)==Some(b"ftypavis"),
        _=>false,
    }
}
enum Hop { Redirect(String), Reply {status:u16,mime:Option<String>,body:Vec<u8>} }

fn send_once(agent:&Agent, admitted:&Admitted<'_>, method:Method, body:&[u8], cancel:&AtomicBool, deadline:Instant) -> Result<Hop,Failure> {
    // All errors are reduced to bounded enum, never log/reply raw URL/body/header/error.
    let url=admitted.url.as_str();
    let result=match method {
        Method::Get=>{
            let mut r=agent.get(url).header("User-Agent","TSUGI Reader").header("Accept-Encoding","identity");
            for (k,v) in &admitted.headers { r=r.header(k.as_str(),v.as_str()); } r.call()
        }
        Method::Head=>{
            let mut r=agent.head(url).header("User-Agent","TSUGI Reader").header("Accept-Encoding","identity");
            for (k,v) in &admitted.headers { r=r.header(k.as_str(),v.as_str()); } r.call()
        }
        Method::Post=>{
            let mut r=agent.post(url).header("User-Agent","TSUGI Reader").header("Accept-Encoding","identity");
            for (k,v) in &admitted.headers { r=r.header(k.as_str(),v.as_str()); } r.send(body)
        }
    };
    let mut response=result.map_err(|e| remaining(cancel,deadline).err().unwrap_or(if matches!(e,HttpError::Timeout(_)){Failure::Timeout}else{Failure::Unavailable}))?;
    remaining(cancel,deadline)?;
    let status=response.status().as_u16();
    let headers=response.headers();
    if one_header(headers,"cf-mitigated")?.is_some_and(|v| v.eq_ignore_ascii_case("challenge")) || matches!(status,401|403|407|429) {
        return Err(Failure::AccessDenied);
    }
    if matches!(status,301|302|303|307|308) {
        if method==Method::Post { return Err(Failure::Rejected); }
        let location=one_header(headers,"location")?.filter(|v|v.len()<=MAX_URL).ok_or(Failure::Rejected)?;
        return Ok(Hop::Redirect(location.to_owned()));
    }
    if !(200..300).contains(&status) { return Err(Failure::Unavailable); }
    if one_header(headers,"content-encoding")?.is_some_and(|v|!v.eq_ignore_ascii_case("identity")) {
        return Err(Failure::UnsupportedContent);
    }
    let limit=admitted.route.max_response;
    if let Some(length)=one_header(headers,"content-length")? {
        let n=length.parse::<u64>().map_err(|_|Failure::Rejected)?;
        if n>limit as u64 { return Err(Failure::TooLarge); }
    }
    let mime=one_header(headers,"content-type")?.map(|v|acceptable_mime(v,admitted.route.kind).ok_or(Failure::UnsupportedContent)).transpose()?;
    if method==Method::Head || status==204 { return Ok(Hop::Reply{status,mime,body:vec![]}); }
    let mime=mime.ok_or(Failure::UnsupportedContent)?;
    let mut reader=response.body_mut().as_reader().take(limit as u64+1);
    let mut output=Vec::new();
    let mut buf=[0u8;8192];
    loop {
        remaining(cancel,deadline)?;
        let n=reader.read(&mut buf).map_err(|e| remaining(cancel,deadline).err().unwrap_or(if e.kind()==std::io::ErrorKind::TimedOut{Failure::Timeout}else{Failure::Unavailable}))?;
        if n==0 {break;}
        output.extend_from_slice(&buf[..n]);
        if output.len()>limit {return Err(Failure::TooLarge);}
    }
    remaining(cancel,deadline)?;
    if admitted.route.kind==Kind::Image && !image_magic(&mime,&output) {return Err(Failure::UnsupportedContent);}
    Ok(Hop::Reply{status,mime:Some(mime),body:output})
}
fn cancellable_send(agent:Agent, admitted:&Admitted<'_>, method:Method, body:&[u8], cancel:&AtomicBool, deadline:Instant) -> Result<Hop,Failure> {
    let done=AtomicBool::new(false);
    let result=thread::scope(|scope| {
        let clone=agent.clone();
        let finished=&done;
        let watch=scope.spawn(move || {
            while !finished.load(Ordering::Acquire) {
                if remaining(cancel,deadline).is_err() { clone.shutdown(); return; }
                thread::sleep(Duration::from_millis(10));
            }
        });
        let result=send_once(&agent,admitted,method,body,cancel,deadline);
        done.store(true,Ordering::Release);
        watch.join().map_err(|_|Failure::Unavailable)?;
        result
    });
    // DNS/connect are not interrupted by shutdown; bounded separately by config.
    remaining(cancel,deadline)?;
    result
}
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
    fn execute_with(&self,meta:&[u8],body:&[u8],cancel:&AtomicBool,make:impl Fn(&str,Duration)->Agent)->Result<Reply,Failure> {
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
            let time=before_send(&mut state,&mut last_send,self.source_rate.gap,cancel,self.deadline)?;
            let agent=make(admitted.route.host,time);
            match cancellable_send(agent,&admitted,req.method,body,cancel,self.deadline)? {
                Hop::Reply{status,mime,body}=>return Ok(Reply{seq:req.seq,source:self.policy.source.clone(),status,mime,body}),
                Hop::Redirect(location)=>{
                    if hops>=MAX_HOPS{return Err(Failure::Rejected);}hops+=1;
                    // Revalidate against exact approved route and same origin, not merely public DNS.
                    if location.bytes().any(|b|b.is_ascii_control()||b==b'\\') || location.split('?').next().unwrap_or("").split('/').any(|p|matches!(p,"."|"..")) || location.contains('%') && ["%2f","%5c","%2e","%00","%0d","%0a","%25"].iter().any(|v|location.to_ascii_lowercase().contains(v)) {
                        return Err(Failure::Rejected);
                    }
                    let target=admitted.url.join(&location).map_err(|_|Failure::Rejected)?;
                    let (url,route)=self.policy.route(target.as_str(),req.method)?;
                    if url.origin()!=admitted.url.origin() || route.kind!=admitted.route.kind{return Err(Failure::Rejected);}
                    admitted.url=url;admitted.route=route;
                }
            }
        }
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read,Write},
        net::{TcpListener,SocketAddr},
        sync::{Arc,atomic::{AtomicUsize,Ordering as O}},
        path::PathBuf,
    };
    use rustls::{ServerConfig,ServerConnection,StreamOwned,pki_types::{CertificateDer,PrivateKeyDer,PrivatePkcs8KeyDer}};
    use ureq::{
        tls::{Certificate,RootCerts,TlsConfig},
        unversioned::transport::{Connector,ConnectionDetails},
    };

    const SOURCE:&str="9007199254740995";
    const HOST:&str="fixture.example.com";
    fn route(path:&'static str, methods:&'static [Method], kind:Kind, max_response:usize)->Route {
        Route{host:HOST,path,methods,query_keys:&["q","page"],post_keys:if methods.contains(&Method::Post){&["q"]}else{&[]},kind,max_response}
    }
    fn policy()->Policy {
        Policy::new(SOURCE,vec![
            route("/catalogue",&[Method::Get,Method::Head],Kind::Document,64),
            route("/redirect",&[Method::Get],Kind::Document,64),
            route("/final",&[Method::Get],Kind::Document,64),
            route("/search",&[Method::Post],Kind::Document,64),
            route("/image",&[Method::Get],Kind::Image,1024),
        ],vec![HOST],Duration::from_millis(250)).unwrap()
    }
    fn request(seq:u64,method:&str,url:&str,headers:serde_json::Value,body_len:usize)->Vec<u8> {
        serde_json::to_vec(&serde_json::json!({"version":1,"seq":seq,"source":SOURCE,"method":method,"url":url,"headers":headers,"body_len":body_len})).unwrap()
    }
    fn normal(seq:u64,path:&str)->Vec<u8>{request(seq,"GET",&format!("https://{HOST}{path}"),serde_json::json!([]),0)}
    fn never(_: &str,_:Duration)->Agent { panic!("rejected request reached network factory") }

    #[test]
    fn exact_provider_route_admission_without_any_fetch() {
        // Current official Inkora public catalogue shape (metadata only, never contacted).
        let p=Policy::new("3924688286823005722",vec![Route{host:"api.spacely.tech",path:"/manhwa/index/advanced-search",methods:&[Method::Get],
            query_keys:&["page","per_page","q","types","status","demographics","genres","genres_mode","sort","order"],post_keys:&[],kind:Kind::Document,max_response:MAX_DOCUMENT}],
            vec!["inkora.spacely.tech"],Duration::from_millis(500)).unwrap();
        assert!(p.route("https://api.spacely.tech/manhwa/index/advanced-search?page=1&per_page=24&sort=follows&order=desc",Method::Get).is_ok());
        assert!(p.route("https://api.spacely.tech/manhwa/index/read/private",Method::Get).is_err());
        assert!(p.route("https://api.spacely.tech/manhwa/index/advanced-search?token=forbidden",Method::Get).is_err());
        let c=AtomicBool::new(false);let b=Broker::new(policy(),Instant::now()+Duration::from_secs(8));
        let bad_urls=[
            "http://fixture.example.com/catalogue","https://127.0.0.1/catalogue","https://127.1/catalogue",
            "https://[::1]/catalogue","https://fixture.example.com:8443/catalogue",
            "https://fixture.example.com@others.example.com/catalogue","https://@fixture.example.com/catalogue",
            "https://fixture.example.com./catalogue","https://others.example.com/catalogue",
            "https://fixture.example.com/catalogue#fragment","https://fixture.example.com/../catalogue",
            "https://fixture.example.com/%2e/catalogue","https://fixture.example.com/%2fcatalogue",
            "https://fixture.example.com/other","https://fixture.example.com/catalogue?q=one&q=two",
            "https://fixture.example.com/catalogue?q=%0d%0a","https://fixture.example.com/catalogue?token=secret",
            "file:///catalogue","https://fixture.example.com\\catalogue"
        ];
        let mut seq=1;
        for url in bad_urls {
            assert!(matches!(b.execute_with(&request(seq,"GET",url,serde_json::json!([]),0),&[],&c,never),Err(Failure::Rejected)));seq+=1;
        }
        let url=format!("https://{HOST}/catalogue");
        let bad_headers=[
            ("Authorization","Bearer fixture"),("Cookie","fixture=x"),("Proxy-Authorization","Basic fixture"),
            ("Host","fixture.example.com"),("X-API-Key","fixture"),("Accept-Encoding","gzip"),
            ("Transfer-Encoding","chunked"),("Connection","close"),("User-Agent","browser"),
            ("Referer","https://others.example.com/"),("Origin","https://fixture.example.com/path"),
            ("Accept","a\r\nb")
        ];
        for (name,value) in bad_headers {
            assert!(matches!(b.execute_with(&request(seq,"GET",&url,serde_json::json!([{"name":name,"value":value}]),0),&[],&c,never),Err(Failure::Rejected)));seq+=1;
        }
        assert!(matches!(b.execute_with(&request(seq,"GET",&url,serde_json::json!([{"name":"Accept","value":"a"},{"name":"accept","value":"b"}]),0),&[],&c,never),Err(Failure::Rejected)));seq+=1;
        assert!(matches!(b.execute_with(&request(seq,"POST",&url,serde_json::json!([]),0),&[],&c,never),Err(Failure::Rejected)));seq+=1;
        assert!(matches!(b.execute_with(&request(seq,"GET",&url,serde_json::json!([]),1),b"x",&c,never),Err(Failure::Rejected)));seq+=1;
        let post=format!("https://{HOST}/search");
        let hdr=serde_json::json!([{"name":"content-type","value":"application/json"}]);
        for body in [br#"{"token":"x"}"#.as_slice(),br#"{"q":{},"q":"x"}"#.as_slice(),br#"{"q":{"x":"y"}}"#.as_slice()] {
            assert!(matches!(b.execute_with(&request(seq,"POST",&post,hdr.clone(),body.len()),body,&c,never),Err(Failure::Rejected)));seq+=1;
        }
        let wrong=serde_json::json!({"version":1,"seq":seq,"source":"9007199254740996","method":"GET","url":url,"headers":[],"body_len":0});
        assert!(matches!(b.execute_with(&serde_json::to_vec(&wrong).unwrap(),&[],&c,never),Err(Failure::Rejected)));
        assert!(matches!(b.execute_with(&normal(seq-1,"/catalogue"),&[],&c,never),Err(Failure::Rejected)));
        assert!(matches!(b.execute_with(&request(seq,"GET",&format!("https://{HOST}/catalogue"),serde_json::json!([]),1),&[],&c,never),Err(Failure::Rejected)));
        c.store(true,O::Release);
        assert!(matches!(b.execute_with(&normal(seq,"/catalogue"),&[],&c,never),Err(Failure::Cancelled)));
        assert_eq!(b.state.lock().unwrap().sent,0);
        println!("BROKER_EXACT_POLICY_REJECTIONS_NO_NETWORK_OK");
    }

    #[derive(Debug)]
    struct MockDns(Vec<SocketAddr>);
    impl Resolver for MockDns {
        fn resolve(&self,_:&Uri,_:&Config,_:NextTimeout)->Result<ResolvedSocketAddrs,HttpError>{
            let mut out=self.empty(); for a in &self.0 {out.push(*a);} Ok(out)
        }
    }
    #[derive(Debug,Clone)]
    struct RecordingConnector(Arc<Mutex<Vec<SocketAddr>>>);
    impl Connector for RecordingConnector {
        type Out=();
        fn connect(&self,details:&ConnectionDetails,_:Option<()>) -> Result<Option<()>,HttpError>{
            assert!(details.config.proxy().is_none());
            self.0.lock().unwrap().extend(details.addrs.iter().copied());
            // Record the actual chosen DNS addresses but never make a socket.
            Err(HttpError::HostNotFound)
        }
    }
    #[test]
    fn checked_public_resolver_in_actual_ureq_connector_pipeline() {
        let private=["0.1.2.3","10.1.2.3","100.64.1.1","127.0.0.1","169.254.169.254","172.16.0.1",
            "192.0.0.1","192.0.2.1","192.168.1.1","198.18.1.1","198.51.100.1","203.0.113.1",
            "224.1.1.1","240.0.0.1","::1","::ffff:8.8.8.8","64:ff9b::808:808","fc00::1","fe80::1",
            "2001:db8::1","2001:2::1","2002::1","3fff::1"];
        let public:Vec<SocketAddr>=["8.8.8.8:443","[2606:4700:4700::1111]:443"].iter().map(|x|x.parse().unwrap()).collect();
        for ip in private {
            let ip:IpAddr=ip.parse().unwrap(); assert!(!public_ip(ip));
            let seen=Arc::new(Mutex::new(Vec::new()));let mut mix=public.clone();mix.push(SocketAddr::new(ip,443));
            let agent=Agent::with_parts(config(Duration::from_secs(2),None),RecordingConnector(seen.clone()),CheckedResolver{host:HOST.into(),delegate:MockDns(mix)});
            assert!(agent.get(format!("https://{HOST}/catalogue")).call().is_err());assert!(seen.lock().unwrap().is_empty());
        }
        let seen=Arc::new(Mutex::new(Vec::new()));
        let agent=Agent::with_parts(config(Duration::from_secs(2),None),RecordingConnector(seen.clone()),CheckedResolver{host:HOST.into(),delegate:MockDns(public.clone())});
        assert!(agent.get(format!("https://{HOST}/catalogue")).call().is_err());
        assert_eq!(*seen.lock().unwrap(),public);
        for bad in ["8.8.8.8:80","[2606:4700:4700::1111%2]:443"] {
            let a=bad.parse::<SocketAddr>().unwrap();assert!(!valid_addresses([a]));
        }
        let seen=Arc::new(Mutex::new(Vec::new()));let agent=Agent::with_parts(config(Duration::from_secs(2),None),RecordingConnector(seen.clone()),CheckedResolver{host:HOST.into(),delegate:MockDns(public)});
        assert!(agent.get("https://wrong.example.com/catalogue").call().is_err());assert!(seen.lock().unwrap().is_empty());
        println!("BROKER_ACTUAL_UREQ_RESOLVER_TO_CONNECTOR_PUBLIC_ONLY_NO_SOCKET_OK");
    }

    // Test-only TLS destination mapping, compiled out of normal build. The
    // fixture is exact owned localhost bound port in network namespace with no
    // other interfaces/routes. Production CheckedResolver will always deny it.
    #[derive(Debug)]
    struct FixtureResolver(SocketAddr);
    impl Resolver for FixtureResolver {
        fn resolve(&self,uri:&Uri,_:&Config,_:NextTimeout)->Result<ResolvedSocketAddrs,HttpError>{
            if uri.scheme_str()!=Some("https")||uri.host()!=Some(HOST)||uri.port_u16().unwrap_or(443)!=443||!self.0.ip().is_loopback(){
                return Err(HttpError::HostNotFound);
            }
            let mut out=self.empty();out.push(self.0);Ok(out)
        }
    }
    struct Plan { line:String, required_headers:Vec<(String,String)>,body:Vec<u8>,wire:Vec<u8>,hold:Duration }
    fn plan(line:&str,status:&str,headers:&str,body:&[u8])->Plan{
        let mut wire=format!("HTTP/1.1 {status}\r\nConnection: close\r\n{headers}Content-Length: {}\r\n\r\n",body.len()).into_bytes();wire.extend_from_slice(body);
        Plan{line:line.into(),required_headers:vec![],body:vec![],wire,hold:Duration::ZERO}
    }
    struct Fixture {
        address:SocketAddr, ca:Vec<u8>,
        seen:Arc<AtomicUsize>,
        worker:thread::JoinHandle<()>,
    }
    impl Fixture {
        fn start(plans:Vec<Plan>)->Self {
            let dir=PathBuf::from(std::env::var_os("TSUGI_BROKER_FIXTURE_CERT_DIR").expect("disposable test cert"));
            let ca=std::fs::read(dir.join("ca.der")).unwrap();
            let cert=CertificateDer::from(std::fs::read(dir.join("server.der")).unwrap());
            let key=PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(std::fs::read(dir.join("server-key.der")).unwrap()));
            let server=Arc::new(ServerConfig::builder().with_no_client_auth().with_single_cert(vec![cert],key).unwrap());
            let listener=TcpListener::bind("127.0.0.1:0").unwrap();listener.set_nonblocking(true).unwrap();
            let address=listener.local_addr().unwrap();let seen=Arc::new(AtomicUsize::new(0));let counter=seen.clone();
            let worker=thread::spawn(move||{
                for plan in plans {
                    let end=Instant::now()+Duration::from_secs(5);
                    let stream=loop {
                        match listener.accept() {
                            Ok((stream,peer))=>{assert!(peer.ip().is_loopback());break stream;},
                            Err(e) if e.kind()==std::io::ErrorKind::WouldBlock=>{assert!(Instant::now()<end,"owned fixture expected connection");thread::sleep(Duration::from_millis(10));},
                            Err(e)=>panic!("fixture accept {e}"),
                        }
                    };
                    stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();stream.set_write_timeout(Some(Duration::from_secs(3))).unwrap();
                    let mut tls=StreamOwned::new(ServerConnection::new(server.clone()).unwrap(),stream);
                    let mut head=Vec::new();
                    while !head.ends_with(b"\r\n\r\n"){
                        assert!(head.len()<MAX_HEADER_BYTES);let mut b=[0];tls.read_exact(&mut b).unwrap();head.push(b[0]);
                    }
                    let h=std::str::from_utf8(&head).unwrap();
                    let mut lines=h.split("\r\n");assert_eq!(lines.next(),Some(plan.line.as_str()));
                    let mut headers=std::collections::BTreeMap::new();
                    for line in lines.filter(|x|!x.is_empty()){
                        let (name,value)=line.split_once(':').unwrap();
                        let name=name.to_ascii_lowercase();assert!(!headers.contains_key(&name));headers.insert(name,value.trim().to_owned());
                    }
                    assert_eq!(headers.get("host").map(String::as_str),Some(HOST));
                    assert_eq!(headers.get("accept-encoding").map(String::as_str),Some("identity"));
                    assert_eq!(headers.get("user-agent").map(String::as_str),Some("TSUGI Reader"));
                    for key in ["authorization","cookie","proxy-authorization","x-api-key"] {assert!(!headers.contains_key(key));}
                    for (key,value) in plan.required_headers {assert_eq!(headers.get(&key),Some(&value));}
                    let length=headers.get("content-length").map(|v|v.parse::<usize>().unwrap()).unwrap_or(0);
                    assert_eq!(length,plan.body.len());let mut b=vec![0;length];tls.read_exact(&mut b).unwrap();assert_eq!(b,plan.body);
                    // In timeout/cancel tests the response intentionally stops mid-body.
                    tls.write_all(&plan.wire).unwrap();tls.flush().unwrap();
                    counter.fetch_add(1,O::Release);
                    if !plan.hold.is_zero(){thread::sleep(plan.hold);}
                    tls.conn.send_close_notify();let _=tls.flush();
                }
            });
            Self{address,ca,seen,worker}
        }
        fn agent(&self,host:&str,remaining:Duration)->Agent{
            assert_eq!(host,HOST);
            let root=Certificate::from_der(&self.ca).to_owned();
            let tls=TlsConfig::builder().root_certs(RootCerts::new_with_certs(&[root])).build();
            Agent::with_parts(config(remaining,Some(tls)),DefaultConnector::default(),FixtureResolver(self.address))
        }
        fn finish(self,count:usize){self.worker.join().unwrap();assert_eq!(self.seen.load(O::Acquire),count);}
    }
    #[test]
    fn real_tls_owned_fixture_preserves_approved_headers_body_and_rate() {
        let mut first=plan("GET /catalogue?q=Fixture%20Second HTTP/1.1","200 OK","Content-Type: application/json\r\nSet-Cookie: fixture=do-not-forward\r\n",br#"{"title":"Fixture"}"#);
        first.required_headers=vec![("x-requested-with".into(),"XMLHttpRequest".into()),("accept".into(),"application/json".into()),("referer".into(),format!("https://{HOST}/"))];
        let body=br#"{"q":"Fixture Second"}"#;
        let mut post=plan("POST /search HTTP/1.1","200 OK","Content-Type: application/json\r\n",br#"{"filtered":true}"#);
        post.body=body.to_vec();post.required_headers=vec![("content-type".into(),"application/json".into())];
        let f=Fixture::start(vec![first,post]);
        let b=Broker::new(policy(),Instant::now()+Duration::from_secs(6));let c=AtomicBool::new(false);
        let req=request(1,"GET",&format!("https://{HOST}/catalogue?q=Fixture%20Second"),serde_json::json!([
            {"name":"Accept","value":"application/json"},{"name":"X-Requested-With","value":"XMLHttpRequest"},{"name":"Referer","value":format!("https://{HOST}/")}]),0);
        let start=Instant::now();
        let reply=b.execute_with(&req,&[],&c,|h,d|f.agent(h,d)).unwrap();
        assert_eq!(reply.source,SOURCE);assert_eq!(reply.seq,1);assert_eq!(reply.status,200);assert_eq!(reply.mime.as_deref(),Some("application/json"));assert_eq!(reply.body,br#"{"title":"Fixture"}"#);
        let req=request(2,"POST",&format!("https://{HOST}/search"),serde_json::json!([{"name":"Content-Type","value":"application/json"}]),body.len());
        let reply=b.execute_with(&req,body,&c,|h,d|f.agent(h,d)).unwrap();assert_eq!(reply.seq,2);assert_eq!(reply.body,br#"{"filtered":true}"#);
        assert!(start.elapsed()>=Duration::from_millis(250));
        f.finish(2);println!("BROKER_REAL_TLS_AUTHORED_HEADERS_JSON_RATE_OK");
    }
    #[test]
    fn redirect_revalidation_and_no_cross_origin_follow() {
        let f=Fixture::start(vec![
            plan("GET /redirect HTTP/1.1","302 Found","Location: /final\r\n",b""),
            plan("GET /final HTTP/1.1","200 OK","Content-Type: text/html\r\n",b"<p>Fixture</p>"),
            plan("GET /redirect HTTP/1.1","302 Found","Location: https://unapproved.example.com/catalogue\r\n",b""),
            plan("GET /redirect HTTP/1.1","302 Found","Location: https://127.0.0.1/catalogue\r\n",b""),
            plan("GET /redirect HTTP/1.1","302 Found","Location: /not-approved\r\n",b""),
        ]);
        let b=Broker::new(policy(),Instant::now()+Duration::from_secs(8));let c=AtomicBool::new(false);
        assert_eq!(b.execute_with(&normal(1,"/redirect"),&[],&c,|h,d|f.agent(h,d)).unwrap().body,b"<p>Fixture</p>");
        for seq in 2..=4 {assert!(matches!(b.execute_with(&normal(seq,"/redirect"),&[],&c,|h,d|f.agent(h,d)),Err(Failure::Rejected)));}
        f.finish(5);println!("BROKER_REAL_TLS_REDIRECT_EXACT_ORIGIN_ROUTE_ONLY_OK");
    }
    #[test]
    fn bounded_body_media_and_challenge_fail_closed() {
        let png=hex_png();
        let mut oversized=plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",&[b'x';65]);
        // Real chunked body, no Content-Length. Detect one byte past native route cap.
        oversized.wire=b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n41\r\n".to_vec();
        oversized.wire.extend_from_slice(&[b'x';65]);oversized.wire.extend_from_slice(b"\r\n0\r\n\r\n");
        let f=Fixture::start(vec![
            plan("GET /image HTTP/1.1","200 OK","Content-Type: image/png\r\n",&png),
            plan("GET /image HTTP/1.1","200 OK","Content-Type: image/png\r\n",b"<html>not an image</html>"),
            plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",&[b'x';65]),
            oversized,
            plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\nContent-Encoding: gzip\r\n",b"not decoded"),
            plan("GET /catalogue HTTP/1.1","403 Forbidden","Content-Type: text/html\r\ncf-mitigated: challenge\r\n",b"fixture blocked"),
        ]);
        let b=Broker::new(policy(),Instant::now()+Duration::from_secs(8));let c=AtomicBool::new(false);
        assert_eq!(b.execute_with(&normal(1,"/image"),&[],&c,|h,d|f.agent(h,d)).unwrap().body,png);
        for (seq,path,error) in [(2,"/image",Failure::UnsupportedContent),(3,"/catalogue",Failure::TooLarge),(4,"/catalogue",Failure::TooLarge),(5,"/catalogue",Failure::UnsupportedContent),(6,"/catalogue",Failure::AccessDenied)]{
            let actual=b.execute_with(&normal(seq,path),&[],&c,|h,d|f.agent(h,d)).err();
            assert_eq!(actual,Some(error),"bounded response fixture case {seq}");
        }
        f.finish(6);println!("BROKER_REAL_TLS_BODY_CAP_IMAGE_MAGIC_CHALLENGE_DENIAL_OK");
    }
    fn hex_png()->Vec<u8>{
        // Original authored single-pixel PNG, no external content.
        const HEX:&str="89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63902fbd0200021f0169f788b4310000000049454e44ae426082";
        HEX.as_bytes().chunks_exact(2).map(|p|u8::from_str_radix(std::str::from_utf8(p).unwrap(),16).unwrap()).collect()
    }
    #[test]
    fn cancellation_interrupts_actual_tls_read_and_busy_refuses_second_callback(){
        let mut stall=plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"");
        stall.wire=b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 32\r\n\r\n".to_vec();
        stall.hold=Duration::from_millis(1500);
        let f=Fixture::start(vec![stall]);
        let rate=SourceRate::new(&policy());let b=Broker::with_source(policy(),Instant::now()+Duration::from_secs(6),rate.clone()).unwrap();
        let other=Broker::with_source(policy(),Instant::now()+Duration::from_secs(6),rate).unwrap();
        let c=AtomicBool::new(false);
        thread::scope(|scope|{
            let task=scope.spawn(||b.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d|f.agent(h,d)));
            let end=Instant::now()+Duration::from_secs(3);
            while f.seen.load(O::Acquire)==0{assert!(Instant::now()<end);thread::sleep(Duration::from_millis(10));}
            assert!(matches!(b.execute_with(&normal(2,"/catalogue"),&[],&c,never),Err(Failure::Busy)));
            assert!(matches!(other.execute_with(&normal(1,"/catalogue"),&[],&c,never),Err(Failure::Busy)));
            let start=Instant::now();c.store(true,O::Release);
            assert!(matches!(task.join().unwrap(),Err(Failure::Cancelled)));
            assert!(start.elapsed()<Duration::from_secs(1),"cancel waited for response instead of shutdown");
        });
        f.finish(1);println!("BROKER_REAL_TLS_CANCEL_AND_BUSY_OK");
    }
    #[test]
    fn absolute_deadline_interrupts_actual_tls_body(){
        let mut stall=plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"");
        stall.wire=b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 32\r\n\r\n".to_vec();stall.hold=Duration::from_millis(1200);
        let f=Fixture::start(vec![stall]);
        let b=Broker::new(policy(),Instant::now()+Duration::from_millis(450));let c=AtomicBool::new(false);
        let start=Instant::now();assert!(matches!(b.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d|f.agent(h,d)),Err(Failure::Timeout)));
        assert!(start.elapsed()<Duration::from_secs(1));f.finish(1);
        println!("BROKER_REAL_TLS_ABSOLUTE_DEADLINE_OK");
    }
    #[test]
    fn native_source_rate_survives_distinct_operations(){
        let f=Fixture::start(vec![
            plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"{}"),
            plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"{}"),
        ]);
        let shared=SourceRate::new(&policy());let c=AtomicBool::new(false);
        let b1=Broker::with_source(policy(),Instant::now()+Duration::from_secs(4),shared.clone()).unwrap();
        b1.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d|f.agent(h,d)).unwrap();
        let first=shared.last.lock().unwrap().unwrap();
        drop(b1);
        let b2=Broker::with_source(policy(),Instant::now()+Duration::from_secs(4),shared.clone()).unwrap();
        b2.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d|f.agent(h,d)).unwrap();
        let second=shared.last.lock().unwrap().unwrap();
        assert!(second.duration_since(first)>=Duration::from_millis(250));
        f.finish(2);println!("BROKER_SHARED_NATIVE_SOURCE_RATE_ACROSS_OPERATIONS_OK");
    }

    const OUTER:u64=41;
    const SOURCE_I64:i64=9007199254740995;
    const CALLBACK:u8=0x7f;
    const OUTER_OP:u8=2;
    const MAX_FRAME:usize=37+MAX_META+MAX_REQUEST_BODY;
    fn header(op:u8,outer:u64,source:i64)->Vec<u8>{
        let mut f=vec![2,op];f.extend_from_slice(&outer.to_be_bytes());f.extend_from_slice(&source.to_be_bytes());f
    }
    fn send_frame(w:&mut impl Write,f:&[u8])->Result<(),Failure>{
        let n=u32::try_from(f.len()).map_err(|_|Failure::TooLarge)?;
        w.write_all(&n.to_be_bytes()).and_then(|_|w.write_all(f)).and_then(|_|w.flush()).map_err(|_|Failure::Unavailable)
    }
    fn receive_frame(r:&mut impl Read)->Result<Vec<u8>,Failure>{
        let mut n=[0;4];r.read_exact(&mut n).map_err(|_|Failure::Unavailable)?;
        let n=u32::from_be_bytes(n) as usize;
        if !(19..=MAX_FRAME).contains(&n){return Err(Failure::Rejected);}
        let mut f=vec![0;n];r.read_exact(&mut f).map_err(|_|Failure::Unavailable)?;Ok(f)
    }
    fn reply_frame(seq:u64,reply:Result<Reply,Failure>)->Result<Vec<u8>,Failure>{
        let mut frame=header(CALLBACK,OUTER,SOURCE_I64);
        frame.extend_from_slice(&[1,OUTER_OP]);frame.extend_from_slice(&seq.to_be_bytes());
        let (status,mime,body)=match reply{
            Ok(r)=>{
                if r.seq!=seq||r.source!=SOURCE{return Err(Failure::Rejected);}
                (r.status,r.mime.unwrap_or_default(),r.body)
            }
            Err(Failure::Cancelled|Failure::Timeout)=>return Err(Failure::Cancelled),
            Err(_)=>(0,String::new(),vec![]),
        };
        if mime.len()>128||body.len()>MAX_IMAGE{return Err(Failure::TooLarge);}
        frame.extend_from_slice(&status.to_be_bytes());frame.extend_from_slice(&(mime.len()as u16).to_be_bytes());frame.extend_from_slice(&(body.len()as u32).to_be_bytes());
        frame.extend_from_slice(mime.as_bytes());frame.extend_from_slice(&body);Ok(frame)
    }
    fn nested_exchange(r:&mut impl Read,w:&mut impl Write,broker:&Broker,fixture:Option<&Fixture>,cancel:&AtomicBool,mode:&str)->Result<usize,Failure>{
        let mut request=header(OUTER_OP,OUTER,SOURCE_I64);
        request.extend_from_slice(format!(r#"{{"mode":"{mode}"}}"#).as_bytes());send_frame(w,&request)?;
        let mut seq=1u64;
        loop {
            remaining(cancel,broker.deadline)?;
            let frame=receive_frame(r)?;
            if frame[..18]==header(OUTER_OP,OUTER,SOURCE_I64) {
                if frame[18]!=1||&frame[19..]!=b"NESTED_CALLBACK_OK"||seq!=6{return Err(Failure::Rejected);}
                return Ok((seq-1)as usize);
            }
            if frame.len()<37||frame[..18]!=header(CALLBACK,OUTER,SOURCE_I64)||frame[18..21]!=[4,1,OUTER_OP]||seq>24{
                return Err(Failure::Rejected);
            }
            let got=u64::from_be_bytes(frame[21..29].try_into().unwrap());
            let m=u32::from_be_bytes(frame[29..33].try_into().unwrap())as usize;
            let b=u32::from_be_bytes(frame[33..37].try_into().unwrap())as usize;
            if got!=seq||m==0||m>MAX_META||b>MAX_REQUEST_BODY||frame.len()!=37+m+b{return Err(Failure::Rejected);}
            let meta=&frame[37..37+m];let body=&frame[37+m..];
            let parsed:WireRequest=serde_json::from_slice(meta).map_err(|_|Failure::Rejected)?;
            if parsed.seq!=seq||parsed.source!=SOURCE{return Err(Failure::Rejected);}
            let result=broker.execute_with(meta,body,cancel,|h,d|fixture.expect("invalid scope reached network").agent(h,d));
            let out=reply_frame(seq,result)?;
            send_frame(w,&out)?;seq+=1;
        }
    }
    fn run_nested(mode:&str,policy:Policy,fixture:Option<&Fixture>,duration:Duration,cancel_on_server:bool)->(Result<usize,Failure>,Duration,bool){
        use std::process::{Command,Stdio};
        let start=Instant::now();
        let cancel=AtomicBool::new(false);let done=AtomicBool::new(false);
        let deadline=start+duration;
        let broker=Broker::new(policy,deadline);
        let mut child=Command::new("/opt/fixture/jre/bin/java")
            .args(["-Xmx192m","-Djava.io.tmpdir=/tmp","-javaagent:/opt/fixture/agent.jar","-cp","/opt/fixture/agent.jar:/opt/fixture/runtime.jar","lab.NestedMain"])
            .env_clear().env("PATH","/usr/bin:/bin").env("HOME","/tmp").current_dir("/tmp")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
        let mut input=child.stdin.take().unwrap();let mut output=child.stdout.take().unwrap();
        let child=Mutex::new(child);let killed=AtomicBool::new(false);
        let result=thread::scope(|scope|{
            let watch=scope.spawn(||{
                while !done.load(Ordering::Acquire){
                    if Instant::now()>=deadline || (cancel_on_server&&fixture.is_some_and(|f| f.seen.load(O::Acquire)>0)){
                        cancel.store(true,Ordering::Release);
                        let mut p=child.lock().unwrap();
                        if matches!(p.try_wait(),Ok(None)){let _=p.kill();killed.store(true,Ordering::Release);}
                        break;
                    }
                    thread::sleep(Duration::from_millis(10));
                }
            });
            let result=nested_exchange(&mut output,&mut input,&broker,fixture,&cancel,mode);
            drop(input);drop(output);
            // Any malformed/truncated callback is terminal for this exact owned child.
            if result.is_err(){
                let mut p=child.lock().unwrap();
                if matches!(p.try_wait(),Ok(None)){p.kill().unwrap();killed.store(true,Ordering::Release);}
            }
            // Avoid holding Child lock while waiting: watchdog must remain able to kill on deadline.
            let status=loop{
                if let Some(s)=child.lock().unwrap().try_wait().unwrap(){break s;}
                thread::sleep(Duration::from_millis(10));
            };
            done.store(true,Ordering::Release);watch.join().unwrap();
            if cancel.load(Ordering::Acquire){Err(Failure::Cancelled)}
            else if result.is_ok()&&!status.success(){Err(Failure::Unavailable)}
            else{result}
        });
        (result,start.elapsed(),killed.load(Ordering::Acquire))
    }
    #[test]
    fn actual_java_nested_callbacks_to_rust_tls_and_denied_requests(){
        let mut get=plan("GET /catalogue?q=Fixture%20Second HTTP/1.1","200 OK","Content-Type: application/json\r\nSet-Cookie: fixture=do-not-forward\r\n",br#"{"title":"Fixture"}"#);
        get.required_headers=vec![("x-requested-with".into(),"XMLHttpRequest".into()),("accept-language".into(),"en".into())];
        let mut post=plan("POST /search HTTP/1.1","200 OK","Content-Type: application/json\r\n",br#"{"filtered":true}"#);
        post.body=br#"{"q":"Fixture Second"}"#.to_vec();
        let f=Fixture::start(vec![get,post,
            plan("GET /redirect HTTP/1.1","302 Found","Location: /final\r\n",b""),
            plan("GET /final HTTP/1.1","200 OK","Content-Type: application/json\r\n",br#"{"redirected":true}"#)]);
        let (result,elapsed,killed)=run_nested("normal",policy(),Some(&f),Duration::from_secs(8),false);
        assert!(matches!(result,Ok(5)),"normal nested result {result:?}");
        assert!(!killed);f.finish(4);println!("NESTED_ACTUAL_JAVA_RUST_TLS_BROKER_OK elapsed_ms={}",elapsed.as_millis());
    }
    #[test]
    fn actual_java_wrong_outer_source_op_nested_seq_refuses_before_network(){
        for mode in ["bad-source","bad-op","bad-seq"]{
            let (result,elapsed,killed)=run_nested(mode,policy(),None,Duration::from_secs(5),false);
            assert!(matches!(result,Err(Failure::Rejected)),"{mode}: {result:?}");
            assert!(killed&&elapsed<Duration::from_secs(3));
        }
        println!("NESTED_WRONG_SCOPE_AND_SEQUENCE_EXACT_CHILD_TEARDOWN_OK");
    }
    #[test]
    fn actual_java_cancel_mid_tls_and_blocked_reply_pipe_terminate_without_deadlock(){
        let mut stall=plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"");
        stall.wire=b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 32\r\n\r\n".to_vec();stall.hold=Duration::from_millis(1200);
        let f=Fixture::start(vec![stall]);
        let (result,elapsed,killed)=run_nested("cancel",policy(),Some(&f),Duration::from_secs(5),true);
        assert!(matches!(result,Err(Failure::Cancelled))&&killed&&elapsed<Duration::from_secs(3));
        f.finish(1);
        // 1MiB reply cannot fit in ordinary Linux anonymous pipe; child deliberately never reads.
        let mut large_policy=policy();large_policy.routes.iter_mut().find(|r|r.path=="/catalogue").unwrap().max_response=2*1024*1024;
        let big=vec![b'x';1024*1024];
        let f=Fixture::start(vec![plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",&big)]);
        let (result,elapsed,killed)=run_nested("no-read",large_policy,Some(&f),Duration::from_secs(3),false);
        assert!(matches!(result,Err(Failure::Cancelled))&&killed&&elapsed<Duration::from_secs(4));
        f.finish(1);
        println!("NESTED_ACTUAL_TLS_CANCEL_AND_FULL_PIPE_DEADLOCK_BOUND_OK");
    }

}
