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
    Route{host:HOST.to_owned(),path:path.to_owned(),methods,query_keys:&["q","page"],post_keys:if methods.contains(&Method::Post){&["q"]}else{&[]},kind,max_response,referrer_paths:&[],allow_rsc:false}
}
fn policy()->Policy {
    Policy::new(SOURCE,vec![
        route("/catalogue",&[Method::Get,Method::Head],Kind::Document,64),
        route("/redirect",&[Method::Get],Kind::Document,64),
        route("/final",&[Method::Get],Kind::Document,64),
        route("/search",&[Method::Post],Kind::Document,64),
        route("/image",&[Method::Get],Kind::Image,1024),
    ],vec![HOST.to_owned()],Duration::from_millis(250)).unwrap()
}
fn request(seq:u64,method:&str,url:&str,headers:serde_json::Value,body_len:usize)->Vec<u8> {
    serde_json::to_vec(&serde_json::json!({"version":1,"seq":seq,"source":SOURCE,"method":method,"url":url,"headers":headers,"body_len":body_len})).unwrap()
}
fn normal(seq:u64,path:&str)->Vec<u8>{request(seq,"GET",&format!("https://{HOST}{path}"),serde_json::json!([]),0)}
fn never(_: &str,_:Duration,_:usize)->Attempt { panic!("rejected request reached network factory") }

#[test]
fn exact_provider_route_admission_without_any_fetch() {
    // Current official Inkora public catalogue shape (metadata only, never contacted).
    let p=Policy::new("3924688286823005722",vec![Route{host:"api.spacely.tech".to_owned(),path:"/manhwa/index/advanced-search".to_owned(),methods:&[Method::Get],
        query_keys:&["page","per_page","q","types","status","demographics","genres","genres_mode","sort","order"],post_keys:&[],kind:Kind::Document,max_response:MAX_DOCUMENT,referrer_paths:&[],allow_rsc:false}],
        vec!["inkora.spacely.tech".to_owned()],Duration::from_millis(500)).unwrap();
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
        ("Host","fixture.example.com"),("X-API-Key","fixture"),("Accept-Encoding","gzip\r\nX-Injected: x"),
        ("Transfer-Encoding","chunked"),("Connection","close"),("User-Agent","browser\nspoof"),("Content-Length","99"),("RSC","1"),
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
                for key in ["authorization","cookie","proxy-authorization","x-api-key","sec-fetch-site","sec-fetch-mode","sec-fetch-dest","sec-fetch-user","sec-ch-ua","sec-ch-ua-mobile","sec-ch-ua-platform","cache-control","pragma"] {assert!(!headers.contains_key(key));}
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
    fn agent(&self,host:&str,remaining:Duration,limit:usize)->Attempt{
        assert_eq!(host,HOST);
        let root=Certificate::from_der(&self.ca).to_owned();
        let tls=TlsConfig::builder().root_certs(RootCerts::new_with_certs(&[root])).build();
        guarded_agent(config(remaining,Some(tls)),FixtureResolver(self.address),limit)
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
    let reply=b.execute_with(&req,&[],&c,|h,d,l|f.agent(h,d,l)).unwrap();
    assert_eq!(reply.source,SOURCE);assert_eq!(reply.seq,1);assert_eq!(reply.status,200);assert_eq!(reply.mime.as_deref(),Some("application/json"));assert_eq!(reply.body,br#"{"title":"Fixture"}"#);
    let req=request(2,"POST",&format!("https://{HOST}/search"),serde_json::json!([{"name":"Content-Type","value":"application/json; charset=utf-8"},{"name":"Content-Length","value":body.len().to_string()}]),body.len());
    let reply=b.execute_with(&req,body,&c,|h,d,l|f.agent(h,d,l)).unwrap();assert_eq!(reply.seq,2);assert_eq!(reply.body,br#"{"filtered":true}"#);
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
    assert_eq!(b.execute_with(&normal(1,"/redirect"),&[],&c,|h,d,l|f.agent(h,d,l)).unwrap().body,b"<p>Fixture</p>");
    for seq in 2..=4 {assert!(matches!(b.execute_with(&normal(seq,"/redirect"),&[],&c,|h,d,l|f.agent(h,d,l)),Err(Failure::Rejected)));}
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
    assert_eq!(b.execute_with(&normal(1,"/image"),&[],&c,|h,d,l|f.agent(h,d,l)).unwrap().body,png);
    for (seq,path,error) in [(2,"/image",Failure::UnsupportedContent),(3,"/catalogue",Failure::TooLarge),(4,"/catalogue",Failure::TooLarge),(5,"/catalogue",Failure::UnsupportedContent),(6,"/catalogue",Failure::AccessDenied)]{
        let actual=b.execute_with(&normal(seq,path),&[],&c,|h,d,l|f.agent(h,d,l)).err();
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
        let task=scope.spawn(||b.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d,l|f.agent(h,d,l)));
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
    let start=Instant::now();assert!(matches!(b.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d,l|f.agent(h,d,l)),Err(Failure::Timeout)));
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
    b1.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d,l|f.agent(h,d,l)).unwrap();
    let first=shared.last.lock().unwrap().unwrap();
    drop(b1);
    let b2=Broker::with_source(policy(),Instant::now()+Duration::from_secs(4),shared.clone()).unwrap();
    b2.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d,l|f.agent(h,d,l)).unwrap();
    let second=shared.last.lock().unwrap().unwrap();
    assert!(second.duration_since(first)>=Duration::from_millis(250));
    f.finish(2);println!("BROKER_SHARED_NATIVE_SOURCE_RATE_ACROSS_OPERATIONS_OK");
}

const VALID_GZIP:&[u8]=&[0x1f,0x8b,0x08,0x00,0x00,0x00,0x00,0x00,0x00,0xff,0x01,0x1e,0x00,0xe1,0xff,0x7b,0x22,0x74,0x69,0x74,0x6c,0x65,0x22,0x3a,0x22,0x63,0x6f,0x6d,0x70,0x72,0x65,0x73,0x73,0x65,0x64,0x20,0x66,0x69,0x78,0x74,0x75,0x72,0x65,0x22,0x7d,0x52,0x74,0xe7,0xfb,0x1e,0x00,0x00,0x00];
#[test]
fn actual_default_ureq_decodes_gzip_but_guard_refuses_before_decoder(){
    let f=Fixture::start(vec![
        plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\nContent-Encoding: gzip\r\n",VALID_GZIP),
        plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\nContent-Encoding: gzip\r\n",VALID_GZIP),
    ]);
    // Exact production shared default feature enabled, not a feature-off surrogate.
    let root=Certificate::from_der(&f.ca).to_owned();
    let tls=TlsConfig::builder().root_certs(RootCerts::new_with_certs(&[root])).build();
    let plain=Agent::with_parts(config(Duration::from_secs(3),Some(tls)),DefaultConnector::default(),FixtureResolver(f.address));
    let mut r=plain.get(format!("https://{HOST}/catalogue")).header("User-Agent","TSUGI Reader").header("Accept-Encoding","identity").call().unwrap();
    assert!(r.headers().get("content-encoding").is_none(),"actual compiled default decoder strips raw header");
    assert_eq!(r.body_mut().read_to_vec().unwrap(),br#"{"title":"compressed fixture"}"#);
    let b=Broker::new(policy(),Instant::now()+Duration::from_secs(5));let c=AtomicBool::new(false);
    assert!(matches!(b.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d,l|f.agent(h,d,l)),Err(Failure::UnsupportedContent)));
    f.finish(2);println!("BROKER_ACTUAL_DEFAULT_GZIP_FEATURE_RAW_PREDECODE_REFUSAL_OK");
}
#[test]
fn raw_wire_incremental_headers_framing_and_absolute_bytes(){
    let mut w=WireState::new(64);
    w.observe(b"HTTP/1.1 200 OK\r\nContent-Enc").unwrap();
    assert_eq!(w.observe(b"oding: gzip\r\n\r\nvalid"),Err(Failure::UnsupportedContent));
    for raw in [
        b"HTTP/1.1 103 Early Hints\r\n\r\n".as_slice(),
        b"HTTP/1.1 200 OK\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n",
        b"HTTP/1.1 200 OK\r\nContent-Encoding: identity\r\nContent-Encoding: identity\r\n\r\n",
    ]{
        assert_eq!(WireState::new(64).observe(raw),Err(Failure::Rejected));
    }
    let mut w=WireState::new(64);
    w.observe(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap();
    assert_eq!(w.observe(&vec![b'x';64*1024+129]),Err(Failure::TooLarge));
    println!("BROKER_RAW_WIRE_FRAGMENTED_HEADER_FRAMING_BYTE_CAP_OK");
}
fn defs()->Vec<RouteDefinition>{
    vec![
        RouteDefinition{destination:0,relative_path:"/catalogue",methods:&[Method::Get],query_keys:&["q","page"],post_keys:&[],kind:Kind::Document,max_response:64,operations:&[ReaderOp::Catalogue],referrer_paths:&[],allow_rsc:false},
        RouteDefinition{destination:0,relative_path:"/title/{id}",methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::Document,max_response:64,operations:&[ReaderOp::Details],referrer_paths:&[],allow_rsc:false},
        RouteDefinition{destination:0,relative_path:"/page/{id}",methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::Image,max_response:1024,operations:&[ReaderOp::Image],referrer_paths:&[],allow_rsc:false},
    ]
}
fn binding(generation:u64)->ActorBinding{ActorBinding{source:SOURCE.parse().unwrap(),package_sha256:[7;32],generation}}
fn source_broker()->SourceBroker{
    SourceBroker::from_registered(SOURCE.parse().unwrap(),[7;32],&[format!("https://{HOST}/reader")],&[],defs(),Duration::from_millis(250)).unwrap()
}
fn callback_frame(actor:&ActorBinding,outer:u64,op:ReaderOp,nested:u64,meta:&[u8],body:&[u8])->Vec<u8>{
    let mut f=vec![2,CALLBACK_OP];f.extend_from_slice(&outer.to_be_bytes());f.extend_from_slice(&actor.source.to_be_bytes());
    f.extend_from_slice(&[4,1,op as u8]);f.extend_from_slice(&nested.to_be_bytes());f.extend_from_slice(&(meta.len()as u32).to_be_bytes());f.extend_from_slice(&(body.len()as u32).to_be_bytes());
    f.extend_from_slice(meta);f.extend_from_slice(body);f
}
#[test]
fn native_approved_config_scope_and_operation_route_actual_callback_wire(){
    for raw in ["http://fixture.example.com/reader","https://127.0.0.1","https://fixture.example.com:8443","https://*.example.com","https://fixture.example.com/reader?q=x","https://fixture.example.com/reader/../unsafe","https://fixture.example.com/%2freader"]{
        assert!(SourceBroker::from_registered(SOURCE.parse().unwrap(),[7;32],&[raw.to_owned()],&[],defs(),Duration::from_millis(250)).is_err(),"{raw}");
    }
    let source=source_broker();let actor=binding(4);let deadline=Instant::now()+Duration::from_secs(6);
    let other=ActorBinding{package_sha256:[8;32],..actor.clone()};
    assert!(source.begin(other.clone(),41,ReaderOp::Catalogue,deadline).is_err());
    let op=source.begin(actor.clone(),41,ReaderOp::Catalogue,deadline).unwrap();
    assert!(matches!(source.begin(actor.clone(),42,ReaderOp::Details,deadline),Err(Failure::Busy)));
    let c=AtomicBool::new(false);
    let meta=normal(1,"/reader/catalogue");let good=callback_frame(&actor,41,ReaderOp::Catalogue,1,&meta,&[]);
    for (binding,frame) in [
        (binding(5),good.clone()),(other,good.clone()),
        (actor.clone(),callback_frame(&actor,42,ReaderOp::Catalogue,1,&meta,&[])),
        (actor.clone(),callback_frame(&actor,41,ReaderOp::Details,1,&meta,&[])),
        (actor.clone(),callback_frame(&actor,41,ReaderOp::Catalogue,2,&meta,&[])),
    ]{assert!(matches!(op.callback_with(&binding,&frame,&c,never),Err(Failure::Rejected)));}
    // Exact approved origin alone is insufficient: this is a Details path in a catalogue op.
    let denied=callback_frame(&actor,41,ReaderOp::Catalogue,1,&normal(1,"/reader/title/abc"),&[]);
    let r=op.callback_with(&actor,&denied,&c,never).unwrap();
    assert_eq!(r.refusal,Some(Failure::Rejected));assert_eq!(&r.bytes[32..34],&0u16.to_be_bytes());
    let f=Fixture::start(vec![plan("GET /reader/catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"{}")]);
    let valid=callback_frame(&actor,41,ReaderOp::Catalogue,2,&normal(2,"/reader/catalogue"),&[]);
    let r=op.callback_with(&actor,&valid,&c,|h,d,l|f.agent(h,d,l)).unwrap();
    assert_eq!(r.refusal,None);assert_eq!(&r.bytes[0..4],&((r.bytes.len()-4)as u32).to_be_bytes());
    assert_eq!(&r.bytes[4..6],&[2,CALLBACK_OP]);assert_eq!(&r.bytes[6..14],&41u64.to_be_bytes());
    assert_eq!(&r.bytes[14..22],&actor.source.to_be_bytes());assert_eq!(&r.bytes[22..24],&[1,2]);
    assert_eq!(&r.bytes[24..32],&2u64.to_be_bytes());assert_eq!(&r.bytes[32..34],&200u16.to_be_bytes());
    assert_eq!(&r.bytes[40..],b"application/json{}");
    assert!(matches!(op.callback_with(&actor,&valid,&c,never),Err(Failure::Rejected)));
    f.finish(1);drop(op);
    // Same source retained across operations, only reviewed single-segment path permitted.
    let detail=source.begin(actor.clone(),42,ReaderOp::Details,deadline).unwrap();
    assert!(detail.broker.policy.route(&format!("https://{HOST}/reader/title/abc-123"),Method::Get).is_ok());
    for path in ["/reader/title/abc/extra","/reader/title/%2fescape","/reader/title/..","/outside/title/abc","/reader/title/abc?token=value"]{
        assert!(detail.broker.policy.route(&format!("https://{HOST}{path}"),Method::Get).is_err(),"{path}");
    }
    println!("BROKER_NATIVE_APPROVED_BASE_ACTOR_OP_SCOPE_AND_REAL_V2_CALLBACK_OK");
}


#[test]
fn actual_tls_normalizes_source_headers_and_binds_exact_native_referrer_rsc(){
    let source=SourceBroker::from_registered(SOURCE.parse().unwrap(),[7;32],&[format!("https://{HOST}/reader")],&[format!("https://{HOST}")],
        vec![RouteDefinition{destination:0,relative_path:"/title/{id}",methods:&[Method::Get],query_keys:&[],post_keys:&[],
            kind:Kind::Document,max_response:64,operations:&[ReaderOp::Details],referrer_paths:&["/reader/chapter/{id}"],allow_rsc:true}],
        Duration::from_millis(250)).unwrap();
    let actor=binding(7);let deadline=Instant::now()+Duration::from_secs(8);
    let exact=format!("https://{HOST}/reader/chapter/ch-1");
    assert!(source.begin_with_referrer(actor.clone(),41,ReaderOp::Details,Some("https://other.example.com/reader/chapter/ch-1"),deadline).is_err());
    assert!(source.begin_with_referrer(actor.clone(),41,ReaderOp::Details,Some(&format!("https://{HOST}/outside/ch-1")),deadline).is_err());
    let op=source.begin_with_referrer(actor.clone(),41,ReaderOp::Details,Some(&exact),deadline).unwrap();
    let url=format!("https://{HOST}/reader/title/book1");
    let c=AtomicBool::new(false);
    for (seq,hdr) in [
        (1,serde_json::json!([{"name":"Referer","value":format!("https://{HOST}/reader/chapter/ch-2")} ])),
        (2,serde_json::json!([{"name":"RSC","value":"2"}])),
        (3,serde_json::json!([{"name":"Cookie","value":"fixture=forbidden"}])),
    ]{
        let meta=request(seq,"GET",&url,hdr,0);
        let frame=callback_frame(&actor,41,ReaderOp::Details,seq,&meta,&[]);
        assert_eq!(op.callback_with(&actor,&frame,&c,never).unwrap().refusal,Some(Failure::Rejected));
    }
    let mut plan=plan("GET /reader/title/book1 HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"{}");
    plan.required_headers=vec![("referer".into(),exact.clone()),("origin".into(),format!("https://{HOST}")),("rsc".into(),"1".into()),("accept-language".into(),"en".into())];
    let f=Fixture::start(vec![plan]);
    let meta=request(4,"GET",&url,serde_json::json!([
        {"name":"User-Agent","value":"synthetic source browser value (not forwarded)"},
        {"name":"Accept-Encoding","value":"gzip, br, zstd"},
        {"name":"Cache-Control","value":"max-age=600"},
        {"name":"Sec-Fetch-Site","value":"same-origin"},
        {"name":"Sec-Fetch-Mode","value":"cors"},
        {"name":"Sec-Ch-Ua","value":"synthetic UA"},
        {"name":"Content-Length","value":"0"},
        {"name":"Referer","value":exact},
        {"name":"Origin","value":format!("https://{HOST}")},
        {"name":"RSC","value":"1"},
        {"name":"Accept-Language","value":"en"}
    ]),0);
    let frame=callback_frame(&actor,41,ReaderOp::Details,4,&meta,&[]);
    let reply=op.callback_with(&actor,&frame,&c,|h,d,l|f.agent(h,d,l)).unwrap();
    assert_eq!(reply.refusal,None);assert_eq!(&reply.bytes[40..],b"application/json{}");
    f.finish(1);drop(op);
    // Without native-owned exact operation referrer, even a reviewed path shape is refused.
    let op=source.begin(actor.clone(),42,ReaderOp::Details,deadline).unwrap();
    let meta=request(1,"GET",&url,serde_json::json!([{"name":"Referer","value":format!("https://{HOST}/reader/chapter/ch-1")}]),0);
    let frame=callback_frame(&actor,42,ReaderOp::Details,1,&meta,&[]);
    assert_eq!(op.callback_with(&actor,&frame,&c,never).unwrap().refusal,Some(Failure::Rejected));
    println!("BROKER_ACTUAL_TLS_INERT_HEADER_STRIP_EXACT_NATIVE_REFERRER_RSC_OK");
}
