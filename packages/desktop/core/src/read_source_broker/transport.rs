//! Pinned transport and raw predecode response gate.
use super::*;

// Conservative global-unicast policy; reject special-use networks including mixed
// DNS answers, mapped/translated/transition IPv6, loopback and scoped addresses.
pub(super) fn public_ip(ip: IpAddr) -> bool {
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
pub(super) fn valid_addresses(iter: impl IntoIterator<Item=SocketAddr>) -> bool {
    let mut count=0usize;
    for a in iter {
        count+=1;
        if a.port()!=443 || !public_ip(a.ip()) || matches!(a, SocketAddr::V6(v) if v.scope_id()!=0 || v.flowinfo()!=0) {
            return false;
        }
    }
    (1..=16).contains(&count)
}
pub(super) struct CheckedResolver<R> { pub(super) host: String, pub(super) delegate: R }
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
pub(super) fn config(remaining: Duration, #[cfg(test)] fixture_tls: Option<ureq::tls::TlsConfig>) -> Config {
    #[allow(unused_mut)] let mut builder=Agent::config_builder()
        .proxy(None).https_only(true).max_idle_connections(0).max_idle_connections_per_host(0).max_redirects(0).max_redirects_will_error(false).http_status_as_error(false)
        .max_response_header_size(MAX_HEADER_BYTES)
        .timeout_global(Some(remaining))
        .timeout_resolve(Some(remaining.min(Duration::from_secs(2))))
        .timeout_connect(Some(remaining.min(Duration::from_secs(4))))
        .timeout_per_read(Some(remaining.min(Duration::from_secs(5))))
        .timeout_per_write(Some(remaining.min(Duration::from_secs(4))));
    #[cfg(test)] if let Some(tls)=fixture_tls {builder=builder.tls_config(tls);}
    builder.build()
}

/* Inspect decrypted wire bytes before ureq's feature-unified gzip decoder
 * can hide Content-Encoding. The underlying pinned connector still handles
 * TLS, socket identity, deadlines and shutdown. One agent per one hop.
 */
pub(super) struct Attempt {
    agent: Agent,
    fault: Arc<Mutex<Option<Failure>>>,
    #[cfg(windows)] stop: Arc<AtomicBool>,
}
#[cfg(windows)]
#[path = "transport_windows.rs"]
mod windows;
pub(super) struct WireState {
    header: Vec<u8>,
    done: bool,
    seen: usize,
    limit: usize,
    raw_limit: usize,
}
impl WireState {
    pub(super) fn new(limit:usize)->Self{
        Self{header:Vec::new(),done:false,seen:0,limit,raw_limit:limit.saturating_mul(2).saturating_add(64*1024)}
    }
    pub(super) fn observe(&mut self,bytes:&[u8])->Result<(),Failure>{
        self.seen=self.seen.checked_add(bytes.len()).ok_or(Failure::TooLarge)?;
        if self.seen>self.raw_limit{return Err(Failure::TooLarge);}
        if self.done{return Ok(());}
        for &b in bytes {
            if self.header.len()>=MAX_HEADER_BYTES{return Err(Failure::TooLarge);}
            self.header.push(b);
            if self.header.ends_with(b"\r\n\r\n"){
                let mut headers=[httparse::EMPTY_HEADER;128];
                let mut parsed=httparse::Response::new(&mut headers);
                let used=parsed.parse(&self.header).map_err(|_|Failure::Rejected)?;
                if used!=httparse::Status::Complete(self.header.len()) ||
                   !matches!(parsed.version,Some(0|1)) ||
                   !parsed.code.is_some_and(|c|(200..=599).contains(&c)) {
                    // No informational/upgrade response or second raw header.
                    return Err(Failure::Rejected);
                }
                let mut encoding=false;let mut transfer=false;let mut length=false;
                for h in parsed.headers {
                    let val=std::str::from_utf8(h.value).map_err(|_|Failure::Rejected)?.trim_matches([' ','\t']);
                    if h.name.eq_ignore_ascii_case("content-encoding"){
                        if encoding{return Err(Failure::Rejected);}encoding=true;
                        if !val.eq_ignore_ascii_case("identity"){return Err(Failure::UnsupportedContent);}
                    }else if h.name.eq_ignore_ascii_case("transfer-encoding"){
                        if transfer{return Err(Failure::Rejected);}transfer=true;
                        if !val.eq_ignore_ascii_case("chunked"){return Err(Failure::UnsupportedContent);}
                    }else if h.name.eq_ignore_ascii_case("content-length"){
                        if length{return Err(Failure::Rejected);}length=true;
                        if val.is_empty()||!val.bytes().all(|b|b.is_ascii_digit()){return Err(Failure::Rejected);}
                        if val.parse::<u64>().map_err(|_|Failure::Rejected)?>self.limit as u64{return Err(Failure::TooLarge);}
                    }else if h.name.eq_ignore_ascii_case("upgrade"){return Err(Failure::Rejected);}
                }
                if length&&transfer{return Err(Failure::Rejected);}
                self.done=true;self.header.clear();break;
            }
        }
        Ok(())
    }
}
struct GuardedTransport {
    inner:Box<dyn Transport>,
    wire:WireState,
    fault:Arc<Mutex<Option<Failure>>>,
}
impl fmt::Debug for GuardedTransport{
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{f.write_str("StrictReaderWire")}
}
fn wire_refusal(fault:&Arc<Mutex<Option<Failure>>>,why:Failure)->HttpError{
    if let Ok(mut slot)=fault.lock(){if slot.is_none(){*slot=Some(why);}}
    HttpError::Io(io::Error::new(io::ErrorKind::InvalidData,"Reader response refused"))
}
impl Transport for GuardedTransport{
    fn buffers(&mut self)-> &mut dyn Buffers {self.inner.buffers()}
    fn transmit_output(&mut self,amount:usize,timeout:NextTimeout)->Result<(),HttpError>{
        self.inner.transmit_output(amount,timeout)
    }
    fn await_input(&mut self,timeout:NextTimeout)->Result<bool,HttpError>{
        let before=self.inner.buffers().input().len();
        let progress=self.inner.await_input(timeout)?;
        let bytes=self.inner.buffers().input();
        if bytes.len()<before{return Err(wire_refusal(&self.fault,Failure::Rejected));}
        self.wire.observe(&bytes[before..]).map_err(|e|wire_refusal(&self.fault,e))?;
        if !progress&&!self.wire.done{return Err(wire_refusal(&self.fault,Failure::Rejected));}
        Ok(progress)
    }
    fn is_open(&mut self)->bool{self.inner.is_open()}
    fn is_tls(&self)->bool{self.inner.is_tls()}
}
struct GuardedConnector {
    #[cfg(not(windows))] inner: DefaultConnector,
    #[cfg(windows)] inner: windows::PollingConnector,
    limit:usize,
    fault:Arc<Mutex<Option<Failure>>>,
}
impl fmt::Debug for GuardedConnector{
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{f.write_str("StrictReaderConnector")}
}
impl Connector for GuardedConnector{
    type Out=GuardedTransport;
    fn connect(&self,details:&ConnectionDetails,chained:Option<()>)->Result<Option<Self::Out>,HttpError>{
        let Some(mut transport)=self.inner.connect(details,chained)? else{return Ok(None);};
        // TLS already established, only inspect the decrypted HTTP response.
        if !transport.is_tls()||!transport.buffers().input().is_empty(){return Err(wire_refusal(&self.fault,Failure::Rejected));}
        Ok(Some(GuardedTransport{inner:transport,wire:WireState::new(self.limit),fault:self.fault.clone()}))
    }
}
pub(super) fn guarded_agent<R:Resolver>(cfg:Config,resolver:R,limit:usize)->Attempt{
    let fault=Arc::new(Mutex::new(None));
    #[cfg(windows)] let stop=Arc::new(AtomicBool::new(false));
    let connector=GuardedConnector{
        #[cfg(not(windows))] inner:DefaultConnector::default(),
        #[cfg(windows)] inner:windows::PollingConnector::new(stop.clone()),
        limit,fault:fault.clone(),
    };
    let agent=Agent::with_parts(cfg,connector,resolver);
    Attempt{agent,fault,#[cfg(windows)] stop}
}

pub(super) fn public_agent(host: &str, remaining: Duration, limit:usize) -> Attempt {
    #[cfg(test)] let cfg=config(remaining,None);
    #[cfg(not(test))] let cfg=config(remaining);
    guarded_agent(cfg,CheckedResolver { host: host.to_owned(), delegate: DefaultResolver::default() },limit)
}
pub(super) fn remaining(cancel: &AtomicBool, deadline: Instant) -> Result<Duration, Failure> {
    if cancel.load(Ordering::Acquire) { return Err(Failure::Cancelled); }
    deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or(Failure::Timeout)
}
pub(super) fn before_send(state: &mut State, last_send: &mut Option<Instant>, gap: Duration, cancel: &AtomicBool, deadline: Instant) -> Result<Duration, Failure> {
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
        Kind::RepositoryMetadata if matches!(mime.as_str(),"application/json"|"text/plain"|"application/octet-stream"|"application/x-protobuf"|"application/protobuf"|"application/gzip"|"application/x-gzip")=>Some(mime),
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
pub(super) enum Hop { Redirect(String), Reply {status:u16,mime:Option<String>,body:Vec<u8>} }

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
    let mut response=result.map_err(|e|{
        let stage=if matches!(&e,HttpError::HostNotFound){"dns-or-address-policy"}else{"connection-or-response-header"};
        let failure=remaining(cancel,deadline).err().unwrap_or(if matches!(e,HttpError::Timeout(_)){Failure::Timeout}else{Failure::Unavailable});
        report_failure(stage,failure)
    })?;
    remaining(cancel,deadline)?;
    let status=response.status().as_u16();
    let headers=response.headers();
    if one_header(headers,"cf-mitigated")?.is_some_and(|v| v.eq_ignore_ascii_case("challenge")) || matches!(status,401|403|407|429) {
        #[cfg(all(windows,feature="native-reader"))]
        log::warn!("Native Reader broker HTTP access refused status={}",status);
        return diagnose("http-access",Err(Failure::AccessDenied));
    }
    if matches!(status,301|302|303|307|308) {
        if method==Method::Post { return Err(Failure::Rejected); }
        let location=one_header(headers,"location")?.filter(|v|v.len()<=MAX_URL).ok_or(Failure::Rejected)?;
        return Ok(Hop::Redirect(location.to_owned()));
    }
    if !(200..300).contains(&status) {
        #[cfg(all(windows,feature="native-reader"))]
        log::warn!("Native Reader broker HTTP response refused status={}",status);
        return diagnose("http-status",Err(Failure::Unavailable));
    }
    if one_header(headers,"content-encoding")?.is_some_and(|v|!v.eq_ignore_ascii_case("identity")) {
        return Err(Failure::UnsupportedContent);
    }
    let limit=admitted.route.max_response;
    if let Some(length)=one_header(headers,"content-length")? {
        let n=length.parse::<u64>().map_err(|_|Failure::Rejected)?;
        if n>limit as u64 { return diagnose("response-size",Err(Failure::TooLarge)); }
    }
    let mime=diagnose("response-mime",one_header(headers,"content-type")?.map(|v|acceptable_mime(v,admitted.route.kind).ok_or(Failure::UnsupportedContent)).transpose())?;
    if method==Method::Head || status==204 { return Ok(Hop::Reply{status,mime,body:vec![]}); }
    let mime=diagnose("response-mime",mime.ok_or(Failure::UnsupportedContent))?;
    let mut reader=response.body_mut().as_reader().take(limit as u64+1);
    let mut output=Vec::new();
    let mut buf=[0u8;8192];
    loop {
        remaining(cancel,deadline)?;
        let n=diagnose("response-body-read",reader.read(&mut buf).map_err(|e| remaining(cancel,deadline).err().unwrap_or(if e.kind()==std::io::ErrorKind::TimedOut{Failure::Timeout}else{Failure::Unavailable})))?;
        if n==0 {break;}
        output.extend_from_slice(&buf[..n]);
        if output.len()>limit {return diagnose("response-size",Err(Failure::TooLarge));}
    }
    remaining(cancel,deadline)?;
    if admitted.route.kind==Kind::Image && !image_magic(&mime,&output) {return diagnose("image-signature",Err(Failure::UnsupportedContent));}
    Ok(Hop::Reply{status,mime:Some(mime),body:output})
}
pub(super) fn cancellable_send(attempt:Attempt, admitted:&Admitted<'_>, method:Method, body:&[u8], cancel:&AtomicBool, deadline:Instant) -> Result<Hop,Failure> {
    let agent=attempt.agent;
    let done=AtomicBool::new(false);
    let result=thread::scope(|scope| {
        let clone=agent.clone();
        let finished=&done;
        #[cfg(windows)] let stop=attempt.stop.clone();
        let watch=scope.spawn(move || {
            while !finished.load(Ordering::Acquire) {
                if remaining(cancel,deadline).is_err() {
                    #[cfg(windows)] stop.store(true,Ordering::Release);
                    clone.shutdown();
                    return;
                }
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
    if let Some(fault)=*attempt.fault.lock().map_err(|_|Failure::Unavailable)? {return diagnose("response-wire-policy",Err(fault));}
    result
}
