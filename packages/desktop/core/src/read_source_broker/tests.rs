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
    Route{host:HOST.to_owned(),path:path.to_owned(),methods,query_keys:&["q","page"],post_keys:if methods.contains(&Method::Post){&["q"]}else{&[]},kind,max_response,referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None,expected_query:None}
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
        query_keys:&["page","per_page","q","types","status","demographics","genres","genres_mode","sort","order"],post_keys:&[],kind:Kind::Document,max_response:MAX_DOCUMENT,referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None,expected_query:None}],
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
struct FixtureResolver(SocketAddr,&'static str);
impl Resolver for FixtureResolver {
    fn resolve(&self,uri:&Uri,_:&Config,_:NextTimeout)->Result<ResolvedSocketAddrs,HttpError>{
        if uri.scheme_str()!=Some("https")||uri.host()!=Some(self.1)||uri.port_u16().unwrap_or(443)!=443||!self.0.ip().is_loopback(){
            return Err(HttpError::HostNotFound);
        }
        let mut out=self.empty();out.push(self.0);Ok(out)
    }
}
struct Plan { line:String, required_headers:Vec<(String,String)>,body:Vec<u8>,wire:Vec<u8>,hold:Duration,tail:Vec<u8> }
fn plan(line:&str,status:&str,headers:&str,body:&[u8])->Plan{
    let mut wire=format!("HTTP/1.1 {status}\r\nConnection: close\r\n{headers}Content-Length: {}\r\n\r\n",body.len()).into_bytes();wire.extend_from_slice(body);
    Plan{line:line.into(),required_headers:vec![],body:vec![],wire,hold:Duration::ZERO,tail:vec![]}
}
struct Fixture {
    address:SocketAddr, ca:Vec<u8>, host:&'static str,
    seen:Arc<AtomicUsize>,
    worker:thread::JoinHandle<()>,
}
impl Fixture {
    fn start(plans:Vec<Plan>)->Self {Self::start_for(HOST,plans)}
    fn start_for(host:&'static str,plans:Vec<Plan>)->Self {
        // Test-only resolver and ephemeral CA. No DNS or public connection.
        assert!([HOST,"webnex.cc","weebcentral.com","baetoon.com","www.mgeko.cc"].contains(&host));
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
                stream.set_nonblocking(false).unwrap();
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
                assert_eq!(headers.get("host").map(String::as_str),Some(host));
                assert_eq!(headers.get("accept-encoding").map(String::as_str),Some("identity"));
                assert_eq!(headers.get("user-agent").map(String::as_str),Some("TSUGI Reader"));
                for key in ["authorization","cookie","proxy-authorization","x-api-key","sec-fetch-site","sec-fetch-mode","sec-fetch-dest","sec-fetch-user","sec-ch-ua","sec-ch-ua-mobile","sec-ch-ua-platform","cache-control","pragma"] {assert!(!headers.contains_key(key));}
                assert_eq!(headers.contains_key("referer"),plan.required_headers.iter().any(|(key,_)|key=="referer"));
                assert_eq!(headers.contains_key("origin"),plan.required_headers.iter().any(|(key,_)|key=="origin"));
                for (key,value) in plan.required_headers {assert_eq!(headers.get(&key),Some(&value));}
                let length=headers.get("content-length").map(|v|v.parse::<usize>().unwrap()).unwrap_or(0);
                assert_eq!(length,plan.body.len());let mut b=vec![0;length];tls.read_exact(&mut b).unwrap();assert_eq!(b,plan.body);
                // In timeout/cancel tests the response intentionally stops mid-body.
                tls.write_all(&plan.wire).unwrap();tls.flush().unwrap();
                counter.fetch_add(1,O::Release);
                if !plan.hold.is_zero(){thread::sleep(plan.hold);}
                if !plan.tail.is_empty(){tls.write_all(&plan.tail).unwrap();tls.flush().unwrap();}
                tls.conn.send_close_notify();let _=tls.flush();
            }
        });
        Self{address,ca,host,seen,worker}
    }
    fn agent(&self,host:&str,remaining:Duration,limit:usize)->Attempt{
        assert_eq!(host,self.host);
        let root=Certificate::from_der(&self.ca).to_owned();
        let tls=TlsConfig::builder().root_certs(RootCerts::new_with_certs(&[root])).build();
        guarded_agent(config(remaining,Some(tls)),FixtureResolver(self.address,self.host),limit)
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
        println!("BROKER_CANCEL_ELAPSED_MS={}",start.elapsed().as_millis());
        assert!(start.elapsed()<Duration::from_secs(1),"cancel waited for response instead of shutdown");
    });
    f.finish(1);println!("BROKER_REAL_TLS_CANCEL_AND_BUSY_OK");
}
#[test]
fn slow_valid_tls_body_survives_cancellation_polling(){
    let mut slow=plan("GET /catalogue HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"");
    slow.wire=b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n".to_vec();
    slow.hold=Duration::from_millis(700);slow.tail=b"{}".to_vec();
    let f=Fixture::start(vec![slow]);
    let b=Broker::new(policy(),Instant::now()+Duration::from_secs(4));let c=AtomicBool::new(false);
    let start=Instant::now();let reply=b.execute_with(&normal(1,"/catalogue"),&[],&c,|h,d,l|f.agent(h,d,l)).unwrap();
    assert_eq!(reply.body,b"{}");assert!(start.elapsed()>=Duration::from_millis(700));
    f.finish(1);println!("BROKER_SLOW_TLS_VALID_BODY_OK");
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
    let plain=Agent::with_parts(config(Duration::from_secs(3),Some(tls)),DefaultConnector::default(),FixtureResolver(f.address,f.host));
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
        RouteDefinition{destination:0,relative_path:"/catalogue",methods:&[Method::Get],query_keys:&["q","page"],post_keys:&[],kind:Kind::Document,max_response:64,operations:&[ReaderOp::Catalogue],referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None},
        RouteDefinition{destination:0,relative_path:"/title/{id}",methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::Document,max_response:64,operations:&[ReaderOp::Details],referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None},
        RouteDefinition{destination:0,relative_path:"/page/{id}",methods:&[Method::Get],query_keys:&[],post_keys:&[],kind:Kind::Image,max_response:1024,operations:&[ReaderOp::Image],referrer_paths:&[],allow_rsc:false,require_rsc:false,request_shape:None},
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
            kind:Kind::Document,max_response:64,operations:&[ReaderOp::Details],referrer_paths:&["/reader/chapter/{id}"],allow_rsc:true,require_rsc:false,request_shape:None}],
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


use super::profiles::{AdmittedSource,ReviewedKind,ReviewedSourceBroker,StoredMangaTarget,StoredChapterTarget,StoredPageLocator,CatalogueMode,CatalogueTarget,has_reviewed_package_sources,reviewed_package_artifact};

struct ProfileCase{
    kind:ReviewedKind,source:i64,package:&'static str,code:i64,sha:&'static str,origin:&'static str,host:&'static str,
    popular:&'static str,popular2:&'static str,search:&'static str,detail:&'static str,chapters:Option<&'static str>,
    manifest:Option<&'static str>,manga_locator:&'static str,chapter_locator:&'static str,
}
const PROFILE_CASES:&[ProfileCase]=&[
    ProfileCase{kind:ReviewedKind::Webnex,source:319678837350572744,package:"eu.kanade.tachiyomi.extension.en.webnex",code:106015,sha:"058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2",origin:"https://webnex.cc",host:"webnex.cc",
        popular:"/browse?sort=coverage",popular2:"/browse?sort=coverage&page=2",search:"/browse?q=fixture%20second",detail:"/manga/fixture-1",chapters:None,manifest:None,manga_locator:"fixture-1",chapter_locator:"fixture-chapter-a"},
    ProfileCase{kind:ReviewedKind::WeebCentral,source:2131019126180322627,package:"eu.kanade.tachiyomi.extension.en.weebcentral",code:106030,sha:"8a1df26de781dc53814d4fef85697c513eb468d66f2a09d1238892f4c46c66eb",origin:"https://weebcentral.com",host:"weebcentral.com",
        popular:"/search/data?text=&sort=Popularity&order=Descending&official=Any&anime=Any&adult=Any&limit=32&offset=0&display_mode=Full%20Display",
        popular2:"/search/data?text=&sort=Popularity&order=Descending&official=Any&anime=Any&adult=Any&limit=32&offset=32&display_mode=Full%20Display",
        search:"/search/data?text=fixture%20second&limit=32&offset=0&display_mode=Full%20Display",detail:"/series/fixture-1/fixture-title-1",chapters:Some("/series/fixture-1/full-chapter-list"),
        manifest:Some("/chapters/fixture-chapter-a/images?is_prev=False&reading_style=long_strip"),manga_locator:"/series/fixture-1/fixture-title-1",chapter_locator:"/chapters/fixture-chapter-a"},
    ProfileCase{kind:ReviewedKind::BaeToon,source:6907136690809864188,package:"eu.kanade.tachiyomi.extension.en.baetoon",code:106001,sha:"2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458",origin:"https://baetoon.com",host:"baetoon.com",
        popular:"/api/titles/search?sort=most-view&page=1&limit=24",popular2:"/api/titles/search?sort=most-view&page=2&limit=24",search:"/api/titles/search?sort=most-view&text=fixture%20second&page=1&limit=24",
        detail:"/title-detail/fixture-1?_rsc",chapters:None,manifest:Some("/chapter-detail/fixture-chapter-a?_rsc"),manga_locator:"fixture-1",chapter_locator:"fixture-chapter-a"},
    ProfileCase{kind:ReviewedKind::MangaGeko,source:734865402529567092,package:"eu.kanade.tachiyomi.extension.en.mangarawclub",code:106003,sha:"3159dccfb0f8d509ec914915145426ee15fe08fdab4b792ad6087043756c891d",origin:"https://www.mgeko.cc",host:"www.mgeko.cc",
        popular:"/browse-comics/data/?page=1&sort=popular_all_time&safe_mode=1",popular2:"/browse-comics/data/?page=2&sort=popular_all_time&safe_mode=1",search:"/search/?search=fixture%20second&results=1",
        detail:"/manga/fixture-1/",chapters:Some("/manga/fixture-1/all-chapters/"),manifest:Some("/chapter/fixture-chapter-a/"),manga_locator:"/manga/fixture-1/",chapter_locator:"/chapter/fixture-chapter-a/"},
];
fn profile_digest(case:&ProfileCase)->[u8;32]{
    let mut digest=[0;32];
    for (i,p) in case.sha.as_bytes().chunks_exact(2).enumerate(){digest[i]=u8::from_str_radix(std::str::from_utf8(p).unwrap(),16).unwrap();}
    digest
}
fn admitted<'a>(case:&'a ProfileCase,approvals:&'a [String])->AdmittedSource<'a>{
    AdmittedSource{source:case.source,package:case.package,version_code:case.code,package_sha256:profile_digest(case),configured_base:case.origin,approved_origins:approvals,approved_page_origins:approvals,approved_media_paths:&[]}
}
fn profile(case:&ProfileCase)->ReviewedSourceBroker{
    // Explicit authored media path review only for this fixture. Even an extra
    // named origin is not implicitly admitted by the source profile.
    let origins=[case.origin.to_owned(),"https://unreviewed.example.com".to_owned()];
    let paths=["/fixture-page-1.png".to_owned(),"/fixture-page-2.png".to_owned()];
    let mut approval=admitted(case,&origins);approval.approved_media_paths=&paths;
    ReviewedSourceBroker::from_admitted(approval).unwrap()
}
fn profile_actor(case:&ProfileCase)->ActorBinding{
    ActorBinding{source:case.source,package_sha256:profile_digest(case),generation:17}
}
fn manga_target<'a>(case:&'a ProfileCase,actor:&ActorBinding)->StoredMangaTarget<'a>{
    StoredMangaTarget{source:actor.source,package_sha256:actor.package_sha256,generation:actor.generation,
        manga_handle:11,manga_locator:case.manga_locator}
}
fn chapter_target<'a>(case:&'a ProfileCase,actor:&ActorBinding)->StoredChapterTarget<'a>{
    StoredChapterTarget{manga:manga_target(case,actor),chapter_handle:22,chapter_locator:case.chapter_locator}
}
fn profile_meta(actor:&ActorBinding,seq:u64,url:&str,headers:serde_json::Value)->Vec<u8>{
    serde_json::to_vec(&serde_json::json!({"version":1,"seq":seq,"source":actor.source.to_string(),"method":"GET","url":url,"headers":headers,"body_len":0})).unwrap()
}
fn checked_profile_path(op:&BrokerOperation<'_>,case:&ProfileCase,path:&str)->bool{
    op.broker.policy.route(&format!("{}{path}",case.origin),Method::Get).is_ok()
}
#[test]
fn exact_four_reviewed_profiles_source_digest_config_and_observed_routes(){
    for case in PROFILE_CASES{
        use std::collections::BTreeSet;
        let ids=BTreeSet::from([case.source.to_string()]);
        assert!(has_reviewed_package_sources(case.package,case.code,&ids));
        assert!(reviewed_package_artifact(case.package,case.code,case.sha,&ids));
        assert!(!has_reviewed_package_sources(case.package,case.code+1,&ids));
        assert!(!has_reviewed_package_sources(case.package,case.code,&BTreeSet::new()));
        let mut extra=ids.clone();extra.insert((case.source+1).to_string());
        assert!(!reviewed_package_artifact(case.package,case.code,case.sha,&extra));
        assert!(!reviewed_package_artifact(case.package,case.code,&"0".repeat(64),&ids));
        let origins=[case.origin.to_owned()];
        let mut wrong=admitted(case,&origins);wrong.package_sha256[0]^=1;assert!(ReviewedSourceBroker::from_admitted(wrong).is_err());
        let mut wrong=admitted(case,&origins);wrong.version_code+=1;assert!(ReviewedSourceBroker::from_admitted(wrong).is_err());
        let mut wrong=admitted(case,&origins);wrong.package="unapproved.extension";assert!(ReviewedSourceBroker::from_admitted(wrong).is_err());
        let mut wrong=admitted(case,&origins);wrong.source+=1;assert!(ReviewedSourceBroker::from_admitted(wrong).is_err());
        let mut wrong=admitted(case,&origins);wrong.configured_base="https://unreviewed.example.com";assert!(ReviewedSourceBroker::from_admitted(wrong).is_err());
        assert!(ReviewedSourceBroker::from_admitted(admitted(case,&["https://unreviewed.example.com".into()])).is_err());
        assert!(ReviewedSourceBroker::from_admitted(admitted(case,&[format!("{}/some-path",case.origin)])).is_err());
        let mut metadata_only=admitted(case,&origins);metadata_only.approved_page_origins=&[];
        let p_metadata=ReviewedSourceBroker::from_admitted(metadata_only).unwrap();
        assert!(!p_metadata.supports(ReaderOp::Image),"metadata approval alone is not image approval");
        let p_origin=ReviewedSourceBroker::from_admitted(admitted(case,&origins)).unwrap();
        assert!(!p_origin.supports(ReaderOp::Image),"page origin alone is not exact media path approval");
        for bad in ["/{id}","/fixture-page-1.png?token=x","/","/../page.png"]{
            let paths=[bad.to_owned()];let mut approval=admitted(case,&origins);approval.approved_media_paths=&paths;
            assert!(ReviewedSourceBroker::from_admitted(approval).is_err());
        }
        let p=profile(case);let actor=profile_actor(case);assert_eq!(p.kind(),case.kind);
        assert!(!p.supports(ReaderOp::Cover));
        let deadline=Instant::now()+Duration::from_secs(5);
        assert!(p.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Popular,page:0},deadline).is_err());
        assert!(p.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Search(""),page:1},deadline).is_err());
        assert!(p.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Search("abc\nxyz"),page:1},deadline).is_err());
        for (page,mode,path) in [(1,CatalogueMode::Popular,case.popular),(2,CatalogueMode::Popular,case.popular2),(1,CatalogueMode::Search("  fixture second  "),case.search)]{
            let op=p.begin_catalogue(actor.clone(),1,CatalogueTarget{mode,page},deadline).unwrap();
            assert!(checked_profile_path(&op,case,path),"{:?} {path}",case.kind);
            for other in [case.popular,case.popular2,case.search]{
                if other!=path{assert!(!checked_profile_path(&op,case,other),"wrong catalogue mode/page denied");}
            }
            if path==case.search{
                assert!(!checked_profile_path(&op,case,&path.replace("fixture%20second","other%20title")),"different search text denied");
            }
        }
        let op=p.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Popular,page:1},deadline).unwrap();
        let malicious=match case.kind{
            ReviewedKind::Webnex=>"/browse?sort=coverage&page=1",
            ReviewedKind::WeebCentral=>"/search/data?text=&sort=Popularity&order=Descending&official=Any&anime=Any&adult=Any&limit=32&offset=31&display_mode=Full%20Display",
            ReviewedKind::BaeToon=>"/api/titles/search?sort=most-view&page=1&limit=25",
            ReviewedKind::MangaGeko=>"/browse-comics/data/?page=1&sort=popular_all_time&safe_mode=0",
        };
        assert!(!checked_profile_path(&op,case,malicious));
        assert!(!checked_profile_path(&op,case,case.detail));
        assert!(op.broker.policy.route(&format!("https://unreviewed.example.com{}",case.popular),Method::Get).is_err());
        assert!(op.broker.policy.route(&format!("{}{}",case.origin,case.popular),Method::Post).is_err());
        drop(op);
        if case.kind==ReviewedKind::WeebCentral{
            let op=p.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Search("fixture-second"),page:1},deadline).unwrap();
            assert!(checked_profile_path(&op,case,case.search));
        }
        let mut wrong=manga_target(case,&actor);wrong.generation+=1;
        assert!(p.begin_details(actor.clone(),2,wrong,Instant::now()+Duration::from_secs(5)).is_err());
        let op=p.begin_details(actor.clone(),2,manga_target(case,&actor),Instant::now()+Duration::from_secs(5)).unwrap();
        assert!(checked_profile_path(&op,case,case.detail));
        assert!(!checked_profile_path(&op,case,&case.detail.replace("fixture-1","fixture-2")),"adjacent title denied");
        if let Some(chapters)=case.chapters{
            assert!(checked_profile_path(&op,case,chapters));
            assert!(!checked_profile_path(&op,case,&chapters.replace("fixture-1","fixture-2")),"adjacent chapter list denied");
        }
        if case.kind==ReviewedKind::Webnex{assert!(checked_profile_path(&op,case,"/manga/fixture-1?page=2"));}
        if case.kind==ReviewedKind::BaeToon{
            assert!(!checked_profile_path(&op,case,"/title-detail/fixture-1?_rsc=anything"));
            assert!(!checked_profile_path(&op,case,"/title-detail/fixture-1?_rsc="));
            let bad=profile_meta(&actor,1,&format!("{}{}",case.origin,case.detail),serde_json::json!([]));
            let wire:WireRequest=serde_json::from_slice(&bad).unwrap();
            assert!(op.broker.policy.admit(&wire,&[]).is_err(),"Bae requires exact RSC:1");
            let good=profile_meta(&actor,1,&format!("{}{}",case.origin,case.detail),serde_json::json!([{"name":"RSC","value":"1"}]));
            let wire:WireRequest=serde_json::from_slice(&good).unwrap();assert!(op.broker.policy.admit(&wire,&[]).is_ok());
        }
        drop(op);
        if let Some(manifest)=case.manifest{
            let op=p.begin_pages(actor.clone(),3,chapter_target(case,&actor),Instant::now()+Duration::from_secs(5)).unwrap();
            assert!(checked_profile_path(&op,case,manifest));
            assert!(!checked_profile_path(&op,case,&manifest.replace("fixture-chapter-a","fixture-chapter-b")),"adjacent chapter manifest denied");assert!(!checked_profile_path(&op,case,case.popular));drop(op);
        }else{
            assert!(!p.supports(ReaderOp::Pages)&&!p.supports(ReaderOp::Image));
        }
    }
    println!("BROKER_EXACT_FOUR_REVIEWED_PROFILE_ID_CONFIG_QUERY_OP_GATES_OK");
}
#[test]
fn reviewed_four_catalogues_actual_owned_tls_and_bae_exact_rsc(){
    let c=AtomicBool::new(false);
    for case in PROFILE_CASES{
        let reviewed=profile(case);let actor=profile_actor(case);let deadline=Instant::now()+Duration::from_secs(8);
        let op=reviewed.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Popular,page:1},deadline).unwrap();
        let body=if matches!(case.kind,ReviewedKind::Webnex|ReviewedKind::WeebCentral){b"<p>Authored fixture</p>".as_slice()}else{b"{\"authored\":true}".as_slice()};
        let headers=if matches!(case.kind,ReviewedKind::Webnex|ReviewedKind::WeebCentral){"Content-Type: text/html; charset=utf-8\r\n"}else{"Content-Type: application/json\r\n"};
        let mut first_plan=plan(&format!("GET {} HTTP/1.1",case.popular),"200 OK",headers,body);
        let request_headers=if case.kind==ReviewedKind::BaeToon{
            first_plan.required_headers=vec![("referer".into(),"https://baetoon.com/advanced-search".into())];
            serde_json::json!([{"name":"Referer","value":"https://baetoon.com/advanced-search"},{"name":"User-Agent","value":"synthetic source UA"}])
        }else{serde_json::json!([{"name":"User-Agent","value":"synthetic source UA"},{"name":"Accept-Encoding","value":"gzip, br"}])};
        let f=Fixture::start_for(case.host,vec![first_plan]);
        let meta=profile_meta(&actor,1,&format!("{}{}",case.origin,case.popular),request_headers);
        let frame=callback_frame(&actor,1,ReaderOp::Catalogue,1,&meta,&[]);
        let reply=op.callback_with(&actor,&frame,&c,|h,d,l|f.agent(h,d,l)).unwrap();
        assert_eq!(reply.refusal,None);assert!(reply.bytes.ends_with(body));
        f.finish(1);drop(op);
        if case.kind==ReviewedKind::BaeToon{
            let op=reviewed.begin_details(actor.clone(),2,manga_target(case,&actor),deadline).unwrap();
            let url=format!("{}{}",case.origin,case.detail);
            let meta=profile_meta(&actor,1,&url,serde_json::json!([]));
            let frame=callback_frame(&actor,2,ReaderOp::Details,1,&meta,&[]);
            assert_eq!(op.callback_with(&actor,&frame,&c,never).unwrap().refusal,Some(Failure::Rejected));
            let mut plan=plan(&format!("GET {} HTTP/1.1",case.detail),"200 OK","Content-Type: text/x-component\r\n",b"0:{\"authored\":true}\n");
            plan.required_headers=vec![("rsc".into(),"1".into())];
            let f=Fixture::start_for(case.host,vec![plan]);
            let frame=callback_frame(&actor,2,ReaderOp::Details,2,&profile_meta(&actor,2,&url,serde_json::json!([{"name":"RSC","value":"1"}])),&[]);
            let got=op.callback_with(&actor,&frame,&c,|h,d,l|f.agent(h,d,l)).unwrap();
            assert_eq!(got.refusal,None);assert!(got.bytes.ends_with(b"text/x-component0:{\"authored\":true}\n"));
            f.finish(1);
        }
    }
    println!("BROKER_FOUR_PROFILE_ACTUAL_AUTHORED_TLS_AND_BAE_RSC_OK");
}
fn stored<'a>(case:&'a ProfileCase,actor:&ActorBinding,pages:&'a [serde_json::Value])->StoredPageLocator<'a>{
    StoredPageLocator{source:actor.source,package_sha256:actor.package_sha256,generation:actor.generation,
        manga_handle:11,chapter_handle:22,manga_locator:case.manga_locator,chapter_locator:case.chapter_locator,
        manifest_digest:[9;32],pages,slot:0}
}
#[test]
fn exact_stored_page_capability_same_approved_host_no_cdn_or_adjacent_page(){
    let c=AtomicBool::new(false);
    for case in PROFILE_CASES{
        let p=profile(case);let actor=profile_actor(case);
        let base=if case.kind==ReviewedKind::BaeToon{1}else{0};
        let first=format!("{}/fixture-page-1.png",case.origin);let second=format!("{}/fixture-page-2.png",case.origin);
        let pages=vec![serde_json::json!({"index":base,"url":"","imageUrl":first}),serde_json::json!({"index":base+1,"url":"","imageUrl":second})];
        let deadline=Instant::now()+Duration::from_secs(8);
        if case.kind==ReviewedKind::Webnex{
            assert!(p.begin_exact_page_image(actor.clone(),41,stored(case,&actor,&pages),deadline).is_err());continue;
        }
        let mut bad=stored(case,&actor,&pages);bad.generation+=1;assert!(p.begin_exact_page_image(actor.clone(),41,bad,deadline).is_err());
        let mut bad=stored(case,&actor,&pages);bad.manifest_digest=[0;32];assert!(p.begin_exact_page_image(actor.clone(),41,bad,deadline).is_err());
        let mut bad=stored(case,&actor,&pages);bad.chapter_handle=0;assert!(p.begin_exact_page_image(actor.clone(),41,bad,deadline).is_err());
        let mut bad=stored(case,&actor,&pages);bad.slot=9;assert!(p.begin_exact_page_image(actor.clone(),41,bad,deadline).is_err());
        let mut bad=stored(case,&actor,&pages);bad.chapter_locator="/outside/foreign";assert!(p.begin_exact_page_image(actor.clone(),41,bad,deadline).is_err());
        for url in ["https://unreviewed.example.com/fixture-page-1.png".to_owned(),"https://127.0.0.1/page.png".to_owned(),format!("{first}?token=forbidden"),format!("{first}?page=1"),format!("{}/logout.png",case.origin),format!("{}/unreviewed-image.png",case.origin)]{
            let foreign=vec![serde_json::json!({"index":base,"url":"","imageUrl":url})];
            assert!(p.begin_exact_page_image(actor.clone(),41,stored(case,&actor,&foreign),deadline).is_err());
        }
        let op=p.begin_exact_page_image(actor.clone(),41,stored(case,&actor,&pages),deadline).unwrap();
        assert!(op.broker.policy.route(&first,Method::Get).is_ok());
        assert!(op.broker.policy.route(&second,Method::Get).is_err());
        let wrong=callback_frame(&actor,41,ReaderOp::Image,1,&profile_meta(&actor,1,&second,serde_json::json!([])),&[]);
        assert_eq!(op.callback_with(&actor,&wrong,&c,never).unwrap().refusal,Some(Failure::Rejected));
        let referer=if case.kind==ReviewedKind::BaeToon{format!("{}/chapter-detail/{}",case.origin,case.chapter_locator)}else{format!("{}{}",case.origin,case.chapter_locator)};
        let png=hex_png();
        let mut plan=plan("GET /fixture-page-1.png HTTP/1.1","200 OK","Content-Type: image/png\r\n",&png);
        plan.required_headers=vec![("referer".into(),referer.clone())];
        let f=Fixture::start_for(case.host,vec![plan]);
        let valid=callback_frame(&actor,41,ReaderOp::Image,2,&profile_meta(&actor,2,&first,serde_json::json!([{"name":"Referer","value":referer}])),&[]);
        let reply=op.callback_with(&actor,&valid,&c,|h,d,l|f.agent(h,d,l)).unwrap();
        assert_eq!(reply.refusal,None);assert_eq!(&reply.bytes[40..49],b"image/png");assert_eq!(&reply.bytes[49..],png);
        f.finish(1);drop(op);
        let mut next=stored(case,&actor,&pages);next.slot=1;
        let op=p.begin_exact_page_image(actor.clone(),42,next,deadline).unwrap();
        assert!(op.broker.policy.route(&second,Method::Get).is_ok()&&op.broker.policy.route(&first,Method::Get).is_err());
    }
    println!("BROKER_EXACT_STORED_PAGE_CAPABILITY_AUTHORED_TLS_NO_UNREVIEWED_CDN_OK");
}

#[test]
fn repository_metadata_exact_native_public_policy_and_authored_tls(){
    let c=AtomicBool::new(false);
    for url in ["http://fixture.example.com/index.pb","https://127.0.0.1/index.pb","https://fixture.invalid/index.pb",
        "https://user@fixture.example.com/index.pb","https://fixture.example.com:444/index.pb",
        "https://fixture.example.com/index.pb?token=x","https://fixture.example.com/index.pb#x",
        "https://fixture.example.com/index.json","https://fixture.example.com/other.pb","https://fixture.example.com/a/../index.pb"]{
        assert_eq!(fetch_repository_index_with(url,&c,never),Err(Failure::Rejected),"{url}");
    }
    let admitted=SourceBroker::from_registered(12,[7;32],&[format!("https://{HOST}")],&[],
        vec![RouteDefinition{destination:0,relative_path:"/index.pb",methods:&[Method::Get],query_keys:&[],post_keys:&[],
            kind:Kind::RepositoryMetadata,max_response:1024,operations:&[ReaderOp::Catalogue],referrer_paths:&[],
            allow_rsc:false,require_rsc:false,request_shape:None}],Duration::from_millis(250));
    assert!(admitted.is_err(),"metadata-only native path cannot become an extension callback route");
    let fixtures=[
        ("/index.pb","application/octet-stream",b"\x0a\x07Fixture".as_slice()),
        ("/index.min.json","application/json",br#"{"authored":true}"#.as_slice()),
        ("/repo.json","text/plain",br#"{"metadata":"fixture"}"#.as_slice()),
    ];
    for (path,mime,body) in fixtures{
        let f=Fixture::start_for(HOST,vec![plan(&format!("GET {path} HTTP/1.1"),"200 OK",&format!("Content-Type: {mime}\r\n"),body)]);
        assert_eq!(fetch_repository_index_with(&format!("https://{HOST}{path}"),&c,|h,d,l|f.agent(h,d,l)).unwrap(),body);
        f.finish(1);
    }
    let url=format!("https://{HOST}/index.pb");
    for (status,headers,body,expected) in [
        ("302 Found","Location: /repo.json\r\n",b"".as_slice(),Failure::Rejected),
        ("201 Created","Content-Type: application/octet-stream\r\n",b"x".as_slice(),Failure::Unavailable),
        ("200 OK","Content-Type: text/html\r\n",b"<html>not metadata</html>".as_slice(),Failure::UnsupportedContent),
        ("403 Forbidden","Content-Type: application/octet-stream\r\n",b"".as_slice(),Failure::AccessDenied),
    ]{
        let f=Fixture::start_for(HOST,vec![plan("GET /index.pb HTTP/1.1",status,headers,body)]);
        assert_eq!(fetch_repository_index_with(&url,&c,|h,d,l|f.agent(h,d,l)),Err(expected));f.finish(1);
    }
    c.store(true,Ordering::Release);
    assert_eq!(fetch_repository_index_with(&url,&c,never),Err(Failure::Cancelled));
    println!("BROKER_NATIVE_REPOSITORY_METADATA_ONLY_AUTHORED_TLS_OK");
}

#[test]
fn declarative_catalog_descriptor_exact_native_target_and_no_redirect(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,POPULAR,SEARCH,DETAILS,PAGES,IMAGE};
    use sha2::{Digest,Sha256};
    use std::collections::BTreeSet;
    let package="eu.kanade.tachiyomi.extension.en.authoredpolicy";let sha=[7;32];let ids=BTreeSet::from(["42".into(),"-43".into()]);
    let origin=format!("https://{HOST}");
    let manifest=serde_json::json!({"schema":1,"package":package,"version_code":106001,"package_sha256":"07".repeat(32),"sources":[
        {"id":"42","rate_ms":250,"manga_locator":"/manga/{id}","chapter_locator":"/chapter/{id}","routes":[
            {"mode":"popular","origin":origin,"path":"/catalogue","query":[{"key":"sort","value":{"kind":"fixed","value":"popular"}},{"key":"page","value":{"kind":"page"}}]},
            {"mode":"search","origin":origin,"path":"/catalogue","query":[{"key":"q","value":{"kind":"search"}},{"key":"page","value":{"kind":"page"}}]},
            {"mode":"details","origin":origin,"path":"/series/{m0}","query":[]},
            {"mode":"pages","origin":origin,"path":"/chapters/{c0}/pages","query":[]}
        ],"media":[{"origin":origin,"path":"/images/{id}/{id}"}]},
        {"id":"-43","rate_ms":250,"manga_locator":null,"chapter_locator":null,"routes":[],"media":[]}
    ]});
    let load=|v:&serde_json::Value|{
        let bytes=serde_json::to_vec(v).unwrap();let digest:[u8;32]=Sha256::digest(&bytes).into();
        load_reviewed_policy(&bytes,digest,package,106001,sha,&ids)
    };
    let bytes=serde_json::to_vec(&manifest).unwrap();let hash:[u8;32]=Sha256::digest(&bytes).into();
    assert!(load_reviewed_policy(&bytes,[0;32],package,106001,sha,&ids).is_err());
    assert!(load_reviewed_policy(&bytes,hash,package,106001,sha,&BTreeSet::from(["42".into()])).is_err());
    for (path,value) in [
        ("/sources/0/routes/0/origin",serde_json::json!("https://127.0.0.1")),
        ("/sources/0/routes/0/path",serde_json::json!("/logout")),
        ("/sources/0/routes/0/query/0/key",serde_json::json!("api-key")),
        ("/sources/0/routes/2/path",serde_json::json!("/series")),
        ("/sources/0/media/0/path",serde_json::json!("/{id}")),
    ]{let mut bad=manifest.clone();*bad.pointer_mut(path).unwrap()=value;assert!(load(&bad).is_err(),"{path}");}
    let mut bad=manifest.clone();bad["sources"][0]["routes"].as_array_mut().unwrap().push(manifest["sources"][0]["routes"][0].clone());
    assert!(load(&bad).is_err());
    let descriptors=load(&manifest).unwrap();
    let d=descriptors.iter().find(|d|d.source()==42).unwrap();
    assert_eq!(d.source_ids(),&ids);assert_eq!(d.catalog_digest(),hash);assert_eq!(d.capabilities(),POPULAR|SEARCH|DETAILS|PAGES|IMAGE);
    assert_eq!(descriptors.iter().find(|d|d.source()==-43).unwrap().capabilities(),0,"unreviewed source remains metadata-only");
    let origins=[origin.clone()];let approval=|caps|SourceApproval{source:42,package,version_code:106001,package_sha256:sha,
        catalog_digest:hash,metadata_origins:&origins,media_origins:&origins,capabilities:caps};
    let mut denied=approval(POPULAR);denied.catalog_digest=[8;32];assert!(ManifestSourceBroker::from_approved(d,denied).is_err());
    let mut denied=approval(IMAGE|PAGES);denied.media_origins=&[];assert!(ManifestSourceBroker::from_approved(d,denied).is_err());
    let wrong=["https://other.example.com".into()];let mut denied=approval(POPULAR);denied.metadata_origins=&wrong;assert!(ManifestSourceBroker::from_approved(d,denied).is_err());
    let broker=ManifestSourceBroker::from_approved(d,approval(d.capabilities())).unwrap();
    let actor=ActorBinding{source:42,package_sha256:sha,generation:7};let deadline=Instant::now()+Duration::from_secs(8);
    let cancel=AtomicBool::new(false);
    let op=broker.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Popular,page:1},deadline).unwrap();
    let raw=format!("{origin}/catalogue?sort=popular&page=1");
    assert_eq!(op.broker.policy.route(&raw,Method::Get).unwrap().0.as_str(),format!("{origin}/catalogue?page=1&sort=popular"));
    assert!(op.broker.policy.route(&raw.replace("page=1","page=2"),Method::Get).is_err());
    let (_,route)=op.broker.policy.route(&raw,Method::Get).unwrap();
    let root_ref=Header{name:"Referer".into(),value:format!("{origin}/")};
    assert!(clean_headers(&op.broker.policy,route,Method::Get,&[root_ref],&[]).unwrap().iter().all(|(k,_)|!k.eq_ignore_ascii_case("referer")));
    for (name,value) in [("Referer",origin.clone()),("Referer",format!("{origin}/chapter/private")),("Referer",format!("{origin}/?token=forbidden")),
        ("Referer","https://other.example.com/".into()),("Referer","https://127.0.0.1/".into()),("Origin",origin.clone())]{
        assert!(clean_headers(&op.broker.policy,route,Method::Get,&[Header{name:name.into(),value}],&[]).is_err());
    }
    let mut cross=op.broker.policy.clone();cross.referrer_hosts.push("other.example.com".into());
    assert!(clean_headers(&cross,route,Method::Get,&[Header{name:"Referer".into(),value:"https://other.example.com/".into()}],&[]).is_err());
    let mut exact=plan("GET /catalogue?page=1&sort=popular HTTP/1.1","200 OK","Content-Type: application/json\r\n",b"{}");
    exact.required_headers=vec![("accept".into(),"application/json,text/html,text/plain,application/xhtml+xml".into())];
    let f=Fixture::start_for(HOST,vec![exact]);
    let meta=profile_meta(&actor,1,&raw,serde_json::json!([{"name":"Accept","value":"fixture arbitrary"},{"name":"Referer","value":format!("{origin}/")} ]));
    let callback=callback_frame(&actor,1,ReaderOp::Catalogue,1,&meta,&[]);
    let reply=op.callback_with(&actor,&callback,&cancel,|h,d,l|f.agent(h,d,l)).unwrap();assert_eq!(reply.refusal,None);f.finish(1);
    let f=Fixture::start_for(HOST,vec![plan("GET /catalogue?page=1&sort=popular HTTP/1.1","302 Found","Location: /catalogue?page=1&sort=popular\r\n",b"")]);
    let meta=profile_meta(&actor,2,&raw,serde_json::json!([]));
    let frame=callback_frame(&actor,1,ReaderOp::Catalogue,2,&meta,&[]);
    assert_eq!(op.callback_with(&actor,&frame,&cancel,|h,d,l|f.agent(h,d,l)).unwrap().refusal,Some(Failure::Rejected));f.finish(1);drop(op);
    let op=broker.begin_catalogue(actor.clone(),2,CatalogueTarget{mode:CatalogueMode::Search("fixture title"),page:1},deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/catalogue?q=fixture%20title&page=1"),Method::Get).is_ok());
    assert!(op.broker.policy.route(&format!("{origin}/catalogue?q=other&page=1"),Method::Get).is_err());drop(op);
    let manga=||StoredMangaTarget{source:42,package_sha256:sha,generation:7,manga_handle:11,manga_locator:"/manga/title-a"};
    let op=broker.begin_details(actor.clone(),3,manga(),deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/series/title-a"),Method::Get).is_ok());
    assert!(op.broker.policy.route(&format!("{origin}/series/title-b"),Method::Get).is_err());drop(op);
    let chapter=StoredChapterTarget{manga:manga(),chapter_handle:22,chapter_locator:"/chapter/ch-a"};
    let op=broker.begin_pages(actor.clone(),4,chapter,deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/chapters/ch-a/pages"),Method::Get).is_ok());
    assert!(op.broker.policy.route(&format!("{origin}/chapters/ch-b/pages"),Method::Get).is_err());drop(op);
    let first=format!("{origin}/images/ch-a/1.png");let adjacent=format!("{origin}/images/ch-a/2.png");
    let pages=[serde_json::json!({"index":0,"imageUrl":first}),serde_json::json!({"index":1,"imageUrl":adjacent})];
    fn stored_manifest(pages:&[serde_json::Value])->StoredPageLocator<'_>{StoredPageLocator{source:42,package_sha256:[7;32],generation:7,manga_handle:11,chapter_handle:22,
        manga_locator:"/manga/title-a",chapter_locator:"/chapter/ch-a",manifest_digest:[6;32],pages,slot:0}}
    let op=broker.begin_exact_page_image(actor.clone(),5,stored_manifest(&pages),deadline).unwrap();
    assert!(op.broker.policy.route(&first,Method::Get).is_ok()&&op.broker.policy.route(&adjacent,Method::Get).is_err());
    let (_,route)=op.broker.policy.route(&first,Method::Get).unwrap();
    assert!(clean_headers(&op.broker.policy,route,Method::Get,&[Header{name:"Referer".into(),value:format!("{origin}/")}],&[]).unwrap().iter().all(|(k,_)|!k.eq_ignore_ascii_case("referer")));
    for value in [origin.clone(),format!("{origin}/images/ch-a/"),"https://other.example.com/".into(),"http://127.0.0.1/".into()]{
        assert!(clean_headers(&op.broker.policy,route,Method::Get,&[Header{name:"Referer".into(),value}],&[]).is_err());
    }
    drop(op);
    for url in [format!("{origin}/logout"),format!("{origin}/images/ch-a/logout"),format!("{first}?token=x"),"https://other.example.com/images/ch-a/1.png".into()]{
        let rows=[serde_json::json!({"index":0,"imageUrl":url})];
        assert!(broker.begin_exact_page_image(actor.clone(),6,stored_manifest(&rows),deadline).is_err());
    }
    println!("BROKER_DECLARATIVE_REVIEWED_POLICY_NATIVE_EXACT_TARGET_TLS_OK");
}

#[test]
fn actual_bundled_reviewed_catalog_preserves_exact_fixed_profile_without_real_media_permission(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,POPULAR,SEARCH,DETAILS,PAGES,IMAGE};
    use sha2::{Digest,Sha256};
    use std::collections::BTreeSet;
    let catalog=include_str!("../../../reader-policies/catalog.json");
    assert_eq!(format!("{:x}",Sha256::digest(catalog.as_bytes())),"912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3");
    let doc:serde_json::Value=serde_json::from_str(catalog).unwrap();
    let entries=doc["entries"].as_array().unwrap();assert_eq!(doc["schema"],1);assert_eq!(entries.len(),14);
    let manifests=[
        ("manifests/64a0be4a8c1e51f2f39bc784321a572e36c7ec1aa5ac888c720ca17ac5f29af0.json",include_str!("../../../reader-policies/manifests/64a0be4a8c1e51f2f39bc784321a572e36c7ec1aa5ac888c720ca17ac5f29af0.json")),
        ("manifests/66fc7815d34edaf598239b9f9c6fdc423df71d06a0c4b805f9a2eb32f23657d0.json",include_str!("../../../reader-policies/manifests/66fc7815d34edaf598239b9f9c6fdc423df71d06a0c4b805f9a2eb32f23657d0.json")),
        ("manifests/d7bc1ce3186c9679963979a2d19acc11c6742a9993655bcc1ca15277f8e62fbd.json",include_str!("../../../reader-policies/manifests/d7bc1ce3186c9679963979a2d19acc11c6742a9993655bcc1ca15277f8e62fbd.json")),
        ("manifests/ad2c6140df31eb7171f2710e48d815ecd107987e294297d34a8d9456de85ef6a.json",include_str!("../../../reader-policies/manifests/ad2c6140df31eb7171f2710e48d815ecd107987e294297d34a8d9456de85ef6a.json")),
    ];
    for case in PROFILE_CASES{
        let entry=entries.iter().find(|row|row["package"]==case.package).unwrap();
        assert_eq!(entry["jar_sha256"],case.sha);assert_eq!(entry["version_code"],case.code);
        assert_eq!(entry["source_ids"],serde_json::json!([case.source.to_string()]));
        let path=entry["manifest_path"].as_str().unwrap();
        let bytes=manifests.iter().find(|(p,_)|*p==path).unwrap().1.as_bytes();
        let hash:[u8;32]=Sha256::digest(bytes).into();
        assert_eq!(entry["manifest_sha256"],format!("{:x}",Sha256::digest(bytes)));
        let ids=BTreeSet::from([case.source.to_string()]);let sha=profile_digest(case);
        let desc=load_reviewed_policy(bytes,hash,case.package,case.code,sha,&ids).unwrap();
        assert_eq!(desc.len(),1);let d=&desc[0];
        let caps=POPULAR|SEARCH|DETAILS|(if case.manifest.is_some(){PAGES}else{0});
        assert_eq!(d.capabilities(),caps);assert_eq!(d.metadata_origins(),[case.origin]);
        assert!(d.media_origins().is_empty()&&d.capabilities()&IMAGE==0);
        assert_eq!(d.reviewable_media(),case.manifest.is_some());
        let origins=[case.origin.to_owned()];
        let make=|capabilities|SourceApproval{source:case.source,package:case.package,version_code:case.code,package_sha256:sha,
            catalog_digest:hash,metadata_origins:&origins,media_origins:&[],capabilities};
        assert!(ManifestSourceBroker::from_approved(d,make(caps|IMAGE)).is_err());
        let approved=ManifestSourceBroker::from_approved(d,make(caps)).unwrap();
        let actor=profile_actor(case);let deadline=Instant::now()+Duration::from_secs(8);
        let op=approved.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Popular,page:1},deadline).unwrap();
        assert!(checked_profile_path(&op,case,case.popular));assert!(!checked_profile_path(&op,case,case.popular2));drop(op);
        let op=approved.begin_catalogue(actor.clone(),2,CatalogueTarget{mode:CatalogueMode::Search("fixture second"),page:1},deadline).unwrap();
        assert!(checked_profile_path(&op,case,case.search));drop(op);
        let op=approved.begin_details(actor.clone(),3,manga_target(case,&actor),deadline).unwrap();
        assert!(checked_profile_path(&op,case,case.detail));
        assert!(!checked_profile_path(&op,case,&case.detail.replace("fixture-1","fixture-2")));drop(op);
        if let Some(path)=case.manifest{
            let op=approved.begin_pages(actor.clone(),4,chapter_target(case,&actor),deadline).unwrap();
            assert!(checked_profile_path(&op,case,path));drop(op);
        }else{assert!(approved.begin_pages(actor.clone(),4,chapter_target(case,&actor),deadline).is_err());}
        let approved=ManifestSourceBroker::from_approved(d,make(POPULAR)).unwrap();
        assert!(approved.begin_catalogue(actor.clone(),5,CatalogueTarget{mode:CatalogueMode::Search("fixture"),page:1},deadline).is_err());
        // Trusted descriptor data cannot grant extra media or alter pinned bytes.
        let mut bad:serde_json::Value=serde_json::from_slice(bytes).unwrap();
        bad["sources"][0]["media"]=serde_json::json!([{"origin":case.origin,"path":"/images/{id}"}]);
        let bad=serde_json::to_vec(&bad).unwrap();let badhash:[u8;32]=Sha256::digest(&bad).into();
        assert!(load_reviewed_policy(&bad,badhash,case.package,case.code,sha,&ids).is_err());
    }
    println!("BROKER_ACTUAL_BUNDLED_FOUR_FIXED_REVIEWED_CATALOG_NO_MEDIA_PERMISSION_OK");
}

#[test]
fn dynamic_media_origin_review_is_native_manifest_bound_and_no_redirect(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,MediaOriginApproval,POPULAR,SEARCH,DETAILS,PAGES,IMAGE};
    use sha2::{Digest,Sha256};
    use std::collections::BTreeSet;
    let case=PROFILE_CASES.iter().find(|c|c.kind==ReviewedKind::BaeToon).unwrap();
    let bytes=include_bytes!("../../../reader-policies/manifests/64a0be4a8c1e51f2f39bc784321a572e36c7ec1aa5ac888c720ca17ac5f29af0.json");
    let catalog:[u8;32]=Sha256::digest(bytes).into();let sha=profile_digest(case);
    let ids=BTreeSet::from([case.source.to_string()]);
    let rows=load_reviewed_policy(bytes,catalog,case.package,case.code,sha,&ids).unwrap();
    let d=&rows[0];assert!(d.reviewable_media());assert!(d.media_origins().is_empty()&&d.capabilities()&IMAGE==0);
    let origins=[case.origin.to_owned()];
    let broker=ManifestSourceBroker::from_approved(d,SourceApproval{source:case.source,package:case.package,version_code:case.code,
        package_sha256:sha,catalog_digest:catalog,metadata_origins:&origins,media_origins:&[],capabilities:POPULAR|SEARCH|DETAILS|PAGES}).unwrap();
    let actor=profile_actor(case);let media_origin=format!("https://{HOST}");
    assert_ne!(media_origin,case.origin);
    let first=format!("{media_origin}/images/ch-a/1.png");let adjacent=format!("{media_origin}/images/ch-a/2.png");
    let pages=[serde_json::json!({"index":0,"imageUrl":first}),serde_json::json!({"index":1,"imageUrl":adjacent}),
        serde_json::json!({"index":2,"imageUrl":"https://other.example.com/images/ch-a/3.png"})];
    let review=broker.review_media_origin(&actor,stored(case,&actor,&pages)).unwrap();
    assert_eq!(review.origin(),media_origin);assert_eq!(review.path_count(),2);assert_eq!(review.manga_handle(),11);assert_eq!(review.chapter_handle(),22);
    assert_eq!(review.slot(),0);assert_eq!(review.manifest_digest(),[9;32]);assert_eq!(review.generation(),actor.generation);
    let approval=||MediaOriginApproval{source:case.source,package_sha256:sha,catalog_digest:catalog,origin:&media_origin};
    let deadline=Instant::now()+Duration::from_secs(8);
    let mut bad=approval();bad.origin=case.origin;assert!(broker.begin_reviewed_page_image(actor.clone(),1,&review,bad,deadline).is_err());
    let mut bad=approval();bad.catalog_digest=[3;32];assert!(broker.begin_reviewed_page_image(actor.clone(),1,&review,bad,deadline).is_err());
    let mut stale=actor.clone();stale.generation+=1;assert!(broker.begin_reviewed_page_image(stale,1,&review,approval(),deadline).is_err());
    let op=broker.begin_reviewed_page_image(actor.clone(),1,&review,approval(),deadline).unwrap();
    assert!(op.broker.policy.route(&first,Method::Get).is_ok());
    assert!(op.broker.policy.route(&adjacent,Method::Get).is_err());
    assert!(op.broker.policy.route(&format!("{media_origin}/images/ch-a/other.png"),Method::Get).is_err());
    let cancel=AtomicBool::new(false);
    for (seq,name,value) in [
        (1,"Referer",case.origin.to_owned()),
        (2,"Referer",format!("{}/chapter-detail/{}",case.origin,case.chapter_locator)),
        (3,"Referer",format!("{media_origin}/")),
        (4,"Origin",case.origin.to_owned()),
    ] {
        let headers=serde_json::json!([{"name":name,"value":value}]);
        let frame=callback_frame(&actor,1,ReaderOp::Image,seq,&profile_meta(&actor,seq,&first,headers),&[]);
        assert_eq!(op.callback_with(&actor,&frame,&cancel,never).unwrap().refusal,Some(Failure::Rejected));
    }
    let png=hex_png();
    let source_root=serde_json::json!([{"name":"Referer","value":format!("{}/",case.origin)}]);
    for (seq,headers) in [(5,source_root),(6,serde_json::json!([]))] {
        let frame=callback_frame(&actor,1,ReaderOp::Image,seq,&profile_meta(&actor,seq,&first,headers),&[]);
        let mut image_plan=plan("GET /images/ch-a/1.png HTTP/1.1","200 OK","Content-Type: image/png\r\n",&png);
        image_plan.required_headers=vec![("accept".into(),"image/png,image/jpeg,image/webp,image/gif,image/avif".into())];
        let f=Fixture::start_for(HOST,vec![image_plan]);
        let reply=op.callback_with(&actor,&frame,&cancel,|h,d,l|f.agent(h,d,l)).unwrap();
        assert_eq!(reply.refusal,None);assert!(reply.bytes.ends_with(&png));f.finish(1);
    }
    drop(op);
    let op=broker.begin_reviewed_page_image(actor.clone(),2,&review,approval(),deadline).unwrap();
    let f=Fixture::start_for(HOST,vec![plan("GET /images/ch-a/1.png HTTP/1.1","302 Found","Location: /images/ch-a/1.png\r\n",b"")]);
    let frame=callback_frame(&actor,2,ReaderOp::Image,1,&profile_meta(&actor,1,&first,serde_json::json!([])),&[]);
    assert_eq!(op.callback_with(&actor,&frame,&cancel,|h,d,l|f.agent(h,d,l)).unwrap().refusal,Some(Failure::Rejected));f.finish(1);drop(op);
    for url in ["https://127.0.0.1/image.png".to_owned(),format!("{first}?token=forbidden"),format!("{media_origin}/logout.png"),
        format!("{media_origin}/images/%2fhidden.png"),"https://user:pass@fixture.example.com/image.png".into()]{
        let bad=[serde_json::json!({"index":0,"imageUrl":url})];
        assert!(broker.review_media_origin(&actor,stored(case,&actor,&bad)).is_err());
    }
    let mut bad=stored(case,&actor,&pages);bad.manifest_digest=[0;32];assert!(broker.review_media_origin(&actor,bad).is_err());
    let invalid=[serde_json::json!({"index":0,"imageUrl":first}),serde_json::json!({"index":99,"imageUrl":adjacent})];
    assert!(broker.review_media_origin(&actor,stored(case,&actor,&invalid)).is_err());
    println!("BROKER_DYNAMIC_MEDIA_EXPLICIT_NEW_ORIGIN_EXACT_MANIFEST_PAGE_AUTHORED_TLS_OK");
}

#[test]
fn expanded_reviewed_catalog_exact_source_shapes_and_no_implicit_media(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,POPULAR,SEARCH,DETAILS,PAGES,IMAGE};
    use sha2::{Digest,Sha256};
    use std::collections::BTreeSet;
    let catalog:serde_json::Value=serde_json::from_str(include_str!("../../../reader-policies/catalog.json")).unwrap();
    let rows=[
        ("mangadna",include_bytes!("../../../reader-policies/manifests/13f76bf860971be449f43de90b06b55d732cd8000a94cb586afd05782e01b365.json") as &[u8],"manifests/13f76bf860971be449f43de90b06b55d732cd8000a94cb586afd05782e01b365.json","https://mangadna.com",7,false,[Some("/manga/page/2?orderby=trending"),Some("/search?q=Fixture%20Title&page=2"),Some("/manga/fixture-title"),None,Some("/manga/fixture-title"),None]),
        ("atsumaru",include_bytes!("../../../reader-policies/manifests/1b118cae3d4f1ca31caddf1f4f53b3aa0fcb1235a604f0075d500050f59dd1ad.json") as &[u8],"manifests/1b118cae3d4f1ca31caddf1f4f53b3aa0fcb1235a604f0075d500050f59dd1ad.json","https://atsu.moe",15,true,[Some("/api/home2/popular?offset=40&limit=40&types=Manga%2CManwha%2CManhua%2COEL&mediums=Comic&timeframe=daily"),Some("/collections/manga/documents/search?q=Fixture%20Title&query_by=title%2CenglishTitle%2CotherNames%2Cauthors%2Cacronyms&query_by_weights=4%2C3%2C2%2C2%2C1&num_typos=4%2C3%2C2%2C1%2C0&prefix=true%2Ctrue%2Ctrue%2Ctrue%2Cfalse&include_fields=id%2Ctitle%2CposterMedium&filter_by=medium%3A%21%3D%5B%60Novel%60%5D%20%26%26%20isAdult%3A%3Dfalse%20%26%26%20views%3A%3E0%20%26%26%20hidden%3A%21%3Dtrue&page=2&per_page=40&infix=off%2Coff%2Cfallback%2Coff%2Coff"),Some("/api/manga/page?id=fixture-title"),Some("/api/read/chapter?mangaId=fixture-title&chapterId=fixture-chapter"),Some("fixture-title"),Some("fixture-title/fixture-chapter")]),
        ("flamecomics",include_bytes!("../../../reader-policies/manifests/96e6757fb6ca7cc54b971d67dac897506779260858585a355b55b395a44a4306.json") as &[u8],"manifests/96e6757fb6ca7cc54b971d67dac897506779260858585a355b55b395a44a4306.json","https://flamecomics.xyz",0,false,[None,None,None,None,None,None]),
        ("kuramanga",include_bytes!("../../../reader-policies/manifests/97d127fc879634fd817e2fe010ee786f26057a8555d1bccea3092edca5f297f3.json") as &[u8],"manifests/97d127fc879634fd817e2fe010ee786f26057a8555d1bccea3092edca5f297f3.json","https://kuramanga.com",3,false,[Some("/"),Some("/search?ajax=1&page=2&name=Fixture%20Title"),None,None,None,None]),
        ("mangabuddy",include_bytes!("../../../reader-policies/manifests/77ab6df7a13aaece4255ed7d37a56b999bd06047490b2b99eaf698278e8946c2.json") as &[u8],"manifests/77ab6df7a13aaece4255ed7d37a56b999bd06047490b2b99eaf698278e8946c2.json","https://api.mangak.io",3,false,[Some("/titles/search?sort=views_today&page=2&limit=24"),Some("/titles/search?page=2&limit=24&q=Fixture%20Title"),None,None,None,None]),
        ("goda",include_bytes!("../../../reader-policies/manifests/28ba9b72bef56f7285fac80287a41cce45e27da96d5fdd00ed57207f7fc6f6f1.json") as &[u8],"manifests/28ba9b72bef56f7285fac80287a41cce45e27da96d5fdd00ed57207f7fc6f6f1.json","https://manhuascans.org",1,false,[Some("/hots/page/2"),None,None,None,None,None]),
        ("inkora",include_bytes!("../../../reader-policies/manifests/a94a18bc874e899764276dbb8b9725b72ce61404495475b310aabda3491bad4e.json") as &[u8],"manifests/a94a18bc874e899764276dbb8b9725b72ce61404495475b310aabda3491bad4e.json","https://api.spacely.tech",15,true,[Some("/manhwa/index/advanced-search?page=2&per_page=24&sort=follows&order=desc"),Some("/manhwa/index/advanced-search?page=2&per_page=24&q=Fixture%20Title&sort=follows&order=desc"),Some("/manhwa/index/info/fixture-title"),Some("/manhwa/index/read/fixture-chapter"),Some("fixture-title"),Some("fixture-title/fixture-chapter")]),
        ("mangago",include_bytes!("../../../reader-policies/manifests/94e127f9011bd179b1d3eda89832f0f0b100a14484fa32b8faf848cac29b07be.json") as &[u8],"manifests/94e127f9011bd179b1d3eda89832f0f0b100a14484fa32b8faf848cac29b07be.json","https://www.mangago.me",3,false,[Some("/genre/all/2/?f=1&o=1&sortby=view&e="),Some("/r/l_search?name=Fixture%20Title&page=2"),None,None,None,None]),
        ("mangakakalot",include_bytes!("../../../reader-policies/manifests/1e25a02a76fb8af7ad5c418bf007e0ed8b78067c7f680027e26abc8a9bd34524.json") as &[u8],"manifests/1e25a02a76fb8af7ad5c418bf007e0ed8b78067c7f680027e26abc8a9bd34524.json","https://www.mangagoku.com",3,false,[Some("/manga-list/hot-manga?page=2"),Some("/search?q=Fixture%20Title&page=2"),None,None,None,None]),
        ("readcomicsonlinelol",include_bytes!("../../../reader-policies/manifests/cb4873e8117820c4ff8e5c119e10d03b74e9d06adac1c006af5076a59d4e4830.json") as &[u8],"manifests/cb4873e8117820c4ff8e5c119e10d03b74e9d06adac1c006af5076a59d4e4830.json","https://readcomicsonline.lol",1,false,[Some("/comics"),None,None,None,None,None]),
    ];
    for (name,bytes,path,origin,caps,dynamic,examples) in rows{
        let record=catalog["entries"].as_array().unwrap().iter().find(|row|row["manifest_path"]==path).unwrap();
        let package=record["package"].as_str().unwrap();let code=record["version_code"].as_i64().unwrap();
        let hex=record["jar_sha256"].as_str().unwrap();let mut sha=[0u8;32];
        for i in 0..32{sha[i]=u8::from_str_radix(&hex[2*i..2*i+2],16).unwrap();}
        let digest:[u8;32]=Sha256::digest(bytes).into();
        assert_eq!(record["manifest_sha256"],format!("{:x}",Sha256::digest(bytes)));
        let ids=record["source_ids"].as_array().unwrap().iter().map(|x|x.as_str().unwrap().to_owned()).collect::<BTreeSet<_>>();
        let desc=load_reviewed_policy(bytes,digest,package,code,sha,&ids).unwrap();
        assert_eq!(desc.len(),ids.len());
        for d in desc{
            assert_eq!(d.capabilities(),caps,"{name}");assert_eq!(d.reviewable_media(),dynamic);
            assert!(d.media_origins().is_empty()&&caps&IMAGE==0);
            let origins=d.metadata_origins().to_vec();
            let make=|capabilities|SourceApproval{source:d.source(),package,version_code:code,package_sha256:sha,
                catalog_digest:digest,metadata_origins:&origins,media_origins:&[],capabilities};
            assert!(ManifestSourceBroker::from_approved(&d,make(caps|IMAGE)).is_err());
            if caps==0{assert!(ManifestSourceBroker::from_approved(&d,make(0)).is_err());continue}
            assert_eq!(origins,[origin]);
            let broker=ManifestSourceBroker::from_approved(&d,make(caps)).unwrap();
            let actor=ActorBinding{source:d.source(),package_sha256:sha,generation:19};
            let deadline=Instant::now()+Duration::from_secs(8);
            let page=if matches!(name,"kuramanga"|"readcomicsonlinelol"){1}else{2};
            let op=broker.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Popular,page},deadline).unwrap();
            let url=format!("{origin}{}",examples[0].unwrap());
            assert!(op.broker.policy.route(&url,Method::Get).is_ok(),"{name} popular {url}");
            assert!(op.broker.policy.route(&url,Method::Post).is_err());
            assert!(op.broker.policy.route(&format!("{origin}/account"),Method::Get).is_err());drop(op);
            let q=broker.begin_catalogue(actor.clone(),2,CatalogueTarget{mode:CatalogueMode::Search("Fixture Title"),page:2},deadline);
            if let Some(path)=examples[1]{
                let op=q.unwrap();let url=format!("{origin}{path}");
                assert!(op.broker.policy.route(&url,Method::Get).is_ok(),"{name} search {url}");
                assert!(op.broker.policy.route(&url.replace("Fixture%20Title","Another%20Title"),Method::Get).is_err());drop(op);
            }else{assert!(q.is_err());}
            let manga=||StoredMangaTarget{source:d.source(),package_sha256:sha,generation:19,manga_handle:11,manga_locator:examples[4].unwrap_or("fixture-title")};
            let detail=broker.begin_details(actor.clone(),3,manga(),deadline);
            if let Some(path)=examples[2]{
                let op=detail.unwrap();let url=format!("{origin}{path}");
                assert!(op.broker.policy.route(&url,Method::Get).is_ok(),"{name} detail");
                assert!(op.broker.policy.route(&url.replace("fixture-title","different-title"),Method::Get).is_err());drop(op);
            }else{assert!(detail.is_err());}
            let chapter=StoredChapterTarget{manga:manga(),chapter_handle:22,chapter_locator:examples[5].unwrap_or("fixture-chapter")};
            let pages=broker.begin_pages(actor.clone(),4,chapter,deadline);
            if let Some(path)=examples[3]{
                let op=pages.unwrap();let url=format!("{origin}{path}");
                assert!(op.broker.policy.route(&url,Method::Get).is_ok(),"{name} chapter manifest");
                assert!(op.broker.policy.route(&url.replace("fixture-chapter","different-chapter"),Method::Get).is_err());
                assert!(op.broker.policy.route(&format!("{origin}/api/android/download"),Method::Head).is_err());drop(op);
                let media=[serde_json::json!({"index":0,"imageUrl":"https://fixture.example.com/images/original.png"})];
                let coords=StoredPageLocator{source:d.source(),package_sha256:sha,generation:19,manga_handle:11,chapter_handle:22,
                    manga_locator:examples[4].unwrap(),chapter_locator:examples[5].unwrap(),manifest_digest:[8;32],pages:&media,slot:0};
                let review=broker.review_media_origin(&actor,coords).unwrap();
                assert_eq!(review.origin(),"https://fixture.example.com");
            }else{assert!(pages.is_err());}
        }
        println!("BROKER_EXPANDED_PINNED_SOURCE_ROUTE_SHAPE_OK {name}");
    }
}


#[cfg(feature="native-reader-experiment")]
#[test]
fn web_captured_page_slots_real_owned_tls_no_redirect_or_credentials(){
    let home=format!("https://{HOST}/");let chapter=format!("https://{HOST}/chapter/1");
    let binding=web_chapter::PageBinding::from_native("0123456789abcdef0123456789abcdef",&home,&chapter,&chapter,1).unwrap();
    let raw=serde_json::json!({"page":chapter,"login":false,"blocked":false,"truncated":false,
        "urls":[format!("https://{HOST}/p/a.png"),format!("https://{HOST}/p/b.png"),format!("https://{HOST}/p/a.png"),format!("https://{HOST}/p/c.png")]}).to_string();
    let mut session=web_chapter::PageSession::from_child_capture(binding.clone(),&raw).unwrap();
    let summary=session.summary();
    let mut png=std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2,2).write_to(&mut png,image::ImageFormat::Png).unwrap();
    let png=png.into_inner();
    let plans=vec![
        plan("GET /p/a.png HTTP/1.1","200 OK","Content-Type: image/png\r\nSet-Cookie: fixture=do-not-forward\r\n",&png),
        plan("GET /p/b.png HTTP/1.1","302 Found","Location: https://127.0.0.1/forbidden.png\r\n",b""),
        plan("GET /p/a.png HTTP/1.1","200 OK","Content-Type: image/png\r\n",&png),
        plan("GET /p/c.png HTTP/1.1","200 OK","Content-Type: image/png\r\n",b"\x89PNG\r\n\x1a\nnot a decoded image")
    ];
    let fixture=Fixture::start(plans);let stop=AtomicBool::new(false);
    let read=|session:&mut web_chapter::PageSession,index|session.read_page_with(&binding,&summary.session,index,&stop,|h,d,l|fixture.agent(h,d,l));
    assert!(matches!(read(&mut session,4),Err(Failure::Rejected)));
    let first=read(&mut session,0).unwrap();assert_eq!(first.mime,"image/png");assert_eq!(first.bytes,png);
    assert!(matches!(read(&mut session,1),Err(Failure::Rejected)));
    let repeated=read(&mut session,2).unwrap();assert_eq!(repeated.bytes,png);
    assert!(matches!(read(&mut session,3),Err(Failure::UnsupportedContent)));
    fixture.finish(4);
}

#[test]
fn reviewed_singleton_root_details_exact_native_manga_scope(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,DETAILS,PAGES};use sha2::{Digest,Sha256};use std::collections::BTreeSet;
    let package="eu.kanade.tachiyomi.extension.en.authoredsingleton";let sha=[7;32];let ids=BTreeSet::from(["42".into()]);let origin=format!("https://{HOST}");
    let doc=serde_json::json!({"schema":1,"package":package,"version_code":106001,"package_sha256":"07".repeat(32),"sources":[{"id":"42","rate_ms":250,"dynamic_media":true,"manga_locator":"/","chapter_locator":"/chapter/{id}","routes":[
        {"mode":"details","origin":origin,"path":"/","query":[]},{"mode":"pages","origin":origin,"path":"/chapter/{c0}","query":[]}],"media":[]}]});
    let load=|v:&serde_json::Value|{let bytes=serde_json::to_vec(v).unwrap();load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),package,106001,sha,&ids)};
    for (path,value) in [("/sources/0/manga_locator",serde_json::json!("/manga/{id}")),("/sources/0/chapter_locator",serde_json::json!("/")),("/sources/0/routes/0/path",serde_json::json!("/outside")),("/sources/0/routes/0/query",serde_json::json!([{"key":"q","value":{"kind":"fixed","value":"x"}}]))]{let mut bad=doc.clone();*bad.pointer_mut(path).unwrap()=value;assert!(load(&bad).is_err());}
    let d=load(&doc).unwrap();let origins=[origin.clone()];let broker=ManifestSourceBroker::from_approved(&d[0],SourceApproval{source:42,package,version_code:106001,package_sha256:sha,catalog_digest:d[0].catalog_digest(),metadata_origins:&origins,media_origins:&[],capabilities:DETAILS|PAGES}).unwrap();
    let actor=ActorBinding{source:42,package_sha256:sha,generation:7};let deadline=Instant::now()+Duration::from_secs(8);
    let manga=||StoredMangaTarget{source:42,package_sha256:sha,generation:7,manga_handle:11,manga_locator:"/"};
    for raw in ["","/other","//","https://fixture.example.com/"]{let mut bad=manga();bad.manga_locator=raw;assert!(broker.begin_details(actor.clone(),1,bad,deadline).is_err());}
    let mut bad=manga();bad.generation+=1;assert!(broker.begin_details(actor.clone(),1,bad,deadline).is_err());
    let mut bad=manga();bad.manga_handle=0;assert!(broker.begin_details(actor.clone(),1,bad,deadline).is_err());
    let op=broker.begin_details(actor.clone(),1,manga(),deadline).unwrap();assert!(op.broker.policy.route(&format!("{origin}/"),Method::Get).is_ok());assert!(op.broker.policy.route(&format!("{origin}/outside"),Method::Get).is_err());drop(op);
    let op=broker.begin_pages(actor.clone(),2,StoredChapterTarget{manga:manga(),chapter_handle:22,chapter_locator:"/chapter/one"},deadline).unwrap();assert!(op.broker.policy.route(&format!("{origin}/chapter/one"),Method::Get).is_ok());assert!(op.broker.policy.route(&format!("{origin}/chapter/two"),Method::Get).is_err());drop(op);
    let pages=[serde_json::json!({"index":0,"imageUrl":format!("{origin}/images/one/1.png")})];
    assert!(broker.review_media_origin(&actor,StoredPageLocator{source:42,package_sha256:sha,generation:7,manga_handle:11,chapter_handle:22,manga_locator:"/",chapter_locator:"/chapter/one",manifest_digest:[8;32],pages:&pages,slot:0}).is_ok());
    assert!(broker.review_media_origin(&actor,StoredPageLocator{source:42,package_sha256:sha,generation:7,manga_handle:11,chapter_handle:22,manga_locator:"/outside",chapter_locator:"/chapter/one",manifest_digest:[8;32],pages:&pages,slot:0}).is_err());
}

#[test]
fn reviewed_exact_search_path_is_bounded_canonical_and_not_a_route_wildcard(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,SEARCH};
    use sha2::{Digest,Sha256};use std::collections::BTreeSet;
    let package="eu.kanade.tachiyomi.extension.en.authoredsearchpath";let sha=[7;32];let ids=BTreeSet::from(["42".into()]);let origin=format!("https://{HOST}");
    let doc=serde_json::json!({"schema":1,"package":package,"version_code":106001,"package_sha256":"07".repeat(32),"sources":[
        {"id":"42","rate_ms":250,"manga_locator":null,"chapter_locator":null,"routes":[{"mode":"search","origin":origin,"path":"/api/search/{search}","query":[]}],"media":[]}]});
    let load=|v:&serde_json::Value|{let bytes=serde_json::to_vec(v).unwrap();load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),package,106001,sha,&ids)};
    for (path,value) in [("/sources/0/routes/0/mode",serde_json::json!("popular")),("/sources/0/routes/0/path",serde_json::json!("/api/{search}/{search}")),
        ("/sources/0/routes/0/query",serde_json::json!([{"key":"q","value":{"kind":"search"}}]))]{let mut bad=doc.clone();*bad.pointer_mut(path).unwrap()=value;assert!(load(&bad).is_err());}
    let d=load(&doc).unwrap();let origins=[origin.clone()];let broker=ManifestSourceBroker::from_approved(&d[0],SourceApproval{source:42,package,version_code:106001,package_sha256:sha,catalog_digest:d[0].catalog_digest(),metadata_origins:&origins,media_origins:&[],capabilities:SEARCH}).unwrap();
    let actor=ActorBinding{source:42,package_sha256:sha,generation:7};let deadline=Instant::now()+Duration::from_secs(8);
    let op=broker.begin_catalogue(actor.clone(),1,CatalogueTarget{mode:CatalogueMode::Search("Anime 星"),page:1},deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/api/search/Anime%20%E6%98%9F"),Method::Get).is_ok());
    for url in [format!("{origin}/api/search/Other"),format!("{origin}/api/search/Anime%20%E6%98%9F/next"),format!("{origin}/api/search/Anime%20%E6%98%9F?token=x"),"https://other.example.com/api/search/Anime%20%E6%98%9F".into()]{assert!(op.broker.policy.route(&url,Method::Get).is_err());}
    drop(op);
    for term in [".","..","a/b","a\\b","%2F","a?b","a#b","a;b","x\ncontrol",""]{assert!(broker.begin_catalogue(actor.clone(),2,CatalogueTarget{mode:CatalogueMode::Search(term),page:1},deadline).is_err());}
    assert!(broker.begin_catalogue(actor,2,CatalogueTarget{mode:CatalogueMode::Search("Anime"),page:2},deadline).is_err());
}

#[test]
fn reviewed_queryless_search_is_only_exact_popular_first_page_get(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,POPULAR,SEARCH};
    use sha2::{Digest,Sha256};use std::collections::BTreeSet;
    let package="eu.kanade.tachiyomi.extension.en.authoredqueryless";let sha=[7;32];let ids=BTreeSet::from(["42".into()]);let origin=format!("https://{HOST}");
    let doc=serde_json::json!({"schema":1,"package":package,"version_code":106001,"package_sha256":"07".repeat(32),"sources":[
        {"id":"42","rate_ms":250,"manga_locator":null,"chapter_locator":null,"routes":[
            {"mode":"popular","origin":origin,"path":"/catalog.json","query":[]},
            {"mode":"search","origin":origin,"path":"/catalog.json","query":[],"queryless_search":true}],"media":[]}]});
    let load=|v:&serde_json::Value|{let bytes=serde_json::to_vec(v).unwrap();load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),package,106001,sha,&ids)};
    for (path,value) in [("/sources/0/routes/1/mode",serde_json::json!("details")),("/sources/0/routes/1/head",serde_json::json!(true)),
        ("/sources/0/routes/1/path",serde_json::json!("/other.json")),("/sources/0/routes/0/path",serde_json::json!("/other.json")),
        ("/sources/0/routes/1/path",serde_json::json!("/catalog/{search}")),("/sources/0/routes/1/origin",serde_json::json!("https://other.example.com")),
        ("/sources/0/routes/1/query",serde_json::json!([{"key":"q","value":{"kind":"search"}}])),("/sources/0/local_catalogue",serde_json::json!(["search"]))]{
        let mut bad=doc.clone();if let Some(v)=bad.pointer_mut(path){*v=value}else if path.ends_with("/head"){bad["sources"][0]["routes"][1]["head"]=value}else{bad["sources"][0]["local_catalogue"]=value};assert!(load(&bad).is_err());
    }
    let mut bad=doc.clone();bad["sources"][0]["routes"].as_array_mut().unwrap().push(serde_json::json!({"mode":"search","origin":origin,"path":"/search","query":[{"key":"q","value":{"kind":"search"}}]}));assert!(load(&bad).is_err());
    let d=load(&doc).unwrap();let origins=[origin.clone()];let approval=|capabilities|SourceApproval{source:42,package,version_code:106001,package_sha256:sha,catalog_digest:d[0].catalog_digest(),metadata_origins:&origins,media_origins:&[],capabilities};
    let broker=ManifestSourceBroker::from_approved(&d[0],approval(POPULAR|SEARCH)).unwrap();
    let actor=ActorBinding{source:42,package_sha256:sha,generation:7};let deadline=Instant::now()+Duration::from_secs(8);
    let search=|s:&'static str,page:u32|CatalogueTarget{mode:CatalogueMode::Search(s),page};
    assert!(!broker.no_callback_catalogue(&actor,search("Owned title",1)).unwrap());
    let op=broker.begin_catalogue(actor.clone(),1,search("Owned title",1),deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/catalog.json"),Method::Get).is_ok());
    for u in [format!("{origin}/catalog.json?q=Owned%20title"),format!("{origin}/other.json"),"https://other.example.com/catalog.json".into()]{
        assert!(op.broker.policy.route(&u,Method::Get).is_err());
    }
    assert!(op.broker.policy.route(&format!("{origin}/catalog.json"),Method::Head).is_err());drop(op);
    assert!(broker.begin_catalogue(actor.clone(),2,search("Owned title",2),deadline).is_err());
    assert!(broker.begin_catalogue(actor.clone(),2,search("",1),deadline).is_err());
    let denied=ManifestSourceBroker::from_approved(&d[0],approval(POPULAR)).unwrap();
    assert!(denied.begin_catalogue(actor,2,search("Owned title",1),deadline).is_err());
}

#[test]
fn reviewed_json_suffix_is_exact_stored_segment_not_wildcard(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,DETAILS,PAGES};
    use sha2::{Digest,Sha256};use std::collections::BTreeSet;
    let package="eu.kanade.tachiyomi.extension.en.authoredjsonsuffix";let sha=[7;32];let ids=BTreeSet::from(["42".into()]);let origin=format!("https://{HOST}");
    let doc=serde_json::json!({"schema":1,"package":package,"version_code":106001,"package_sha256":"07".repeat(32),"sources":[
        {"id":"42","rate_ms":250,"manga_locator":"{id}","chapter_locator":"{id}/{id}","routes":[
            {"mode":"details","origin":origin,"path":"/api/v1/series/{m0:json}","query":[]},
            {"mode":"pages","origin":origin,"path":"/api/v1/series/{m0}/chapters/{c1:json}","query":[]}],"media":[]}]});
    let load=|v:&serde_json::Value|{let bytes=serde_json::to_vec(v).unwrap();load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),package,106001,sha,&ids)};
    for (path,value) in [("/sources/0/routes/0/mode",serde_json::json!("search")),("/sources/0/routes/0/path",serde_json::json!("/api/v1/series/{m0:xml}")),
        ("/sources/0/routes/0/path",serde_json::json!("/api/v1/series/{m0}.json")),("/sources/0/routes/0/path",serde_json::json!("/api/v1/series/{m00:json}")),
        ("/sources/0/routes/0/path",serde_json::json!("/api/v1/series/{m1:json}")),("/sources/0/routes/1/path",serde_json::json!("/api/v1/series/{m0}/chapters/{c2:json}")),
        ("/sources/0/manga_locator",serde_json::json!("{id:json}"))]{
        let mut bad=doc.clone();*bad.pointer_mut(path).unwrap()=value;assert!(load(&bad).is_err());
    }
    let d=load(&doc).unwrap();let origins=[origin.clone()];let broker=ManifestSourceBroker::from_approved(&d[0],SourceApproval{source:42,package,version_code:106001,package_sha256:sha,catalog_digest:d[0].catalog_digest(),metadata_origins:&origins,media_origins:&[],capabilities:DETAILS|PAGES}).unwrap();
    let actor=ActorBinding{source:42,package_sha256:sha,generation:7};let deadline=Instant::now()+Duration::from_secs(8);
    let manga=||StoredMangaTarget{source:42,package_sha256:sha,generation:7,manga_handle:11,manga_locator:"owned-series"};
    let op=broker.begin_details(actor.clone(),1,manga(),deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/api/v1/series/owned-series.json"),Method::Get).is_ok());
    for suffix in ["other.json","owned-series.xml","owned-series.json/extra","owned-series.json?token=x"]{assert!(op.broker.policy.route(&format!("{origin}/api/v1/series/{suffix}"),Method::Get).is_err());}
    drop(op);
    let chapter=StoredChapterTarget{manga:manga(),chapter_handle:22,chapter_locator:"owned-series/12.5"};
    let op=broker.begin_pages(actor.clone(),2,chapter,deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/api/v1/series/owned-series/chapters/12.5.json"),Method::Get).is_ok());
    assert!(op.broker.policy.route(&format!("{origin}/api/v1/series/other/chapters/12.5.json"),Method::Get).is_err());
    assert!(op.broker.policy.route(&format!("{origin}/api/v1/series/owned-series/chapters/12.6.json"),Method::Get).is_err());
    drop(op);
    for chapter_locator in ["owned-series/..","owned-series/%2e","owned-series/login","owned-series/12.5/extra"]{
        assert!(broker.begin_pages(actor.clone(),3,StoredChapterTarget{manga:manga(),chapter_handle:22,chapter_locator},deadline).is_err());
    }
}

#[test]
fn reviewed_numbered_chapter_leaf_is_parent_bound_exact_digits(){
    use super::manifest::{load_reviewed_policy,ManifestSourceBroker,SourceApproval,DETAILS,PAGES,IMAGE};
    use sha2::{Digest,Sha256};use std::collections::BTreeSet;
    let package="eu.kanade.tachiyomi.extension.en.authorednumberedchapter";let sha=[7;32];let ids=BTreeSet::from(["42".into()]);let origin=format!("https://{HOST}");
    let doc=serde_json::json!({"schema":1,"package":package,"version_code":106001,"package_sha256":"07".repeat(32),"sources":[
        {"id":"42","rate_ms":250,"manga_locator":"{id}","chapter_locator":"/manga/{id}/chapter-{uint}","dynamic_media":true,"routes":[
            {"mode":"details","origin":origin,"path":"/api/manga/{m0}","query":[]},
            {"mode":"pages","origin":origin,"path":"/api/manga/{m0}/chapter/{c1}","query":[]}],"media":[]}]});
    let load=|v:&serde_json::Value|{let bytes=serde_json::to_vec(v).unwrap();load_reviewed_policy(&bytes,Sha256::digest(&bytes).into(),package,106001,sha,&ids)};
    for (path,value) in [("/sources/0/manga_locator",serde_json::json!("/manga/{id}")),("/sources/0/chapter_locator",serde_json::json!("/manga/{id}/episode-{uint}")),
        ("/sources/0/chapter_locator",serde_json::json!("/manga/{id}/chapter-{id}")),("/sources/0/routes/1/path",serde_json::json!("/api/manga/{m0}/chapter/{c2}"))]{
        let mut bad=doc.clone();*bad.pointer_mut(path).unwrap()=value;assert!(load(&bad).is_err());
    }
    let d=load(&doc).unwrap();let origins=[origin.clone()];let broker=ManifestSourceBroker::from_approved(&d[0],SourceApproval{source:42,package,version_code:106001,package_sha256:sha,catalog_digest:d[0].catalog_digest(),metadata_origins:&origins,media_origins:&[],capabilities:DETAILS|PAGES}).unwrap();
    let actor=ActorBinding{source:42,package_sha256:sha,generation:7};let deadline=Instant::now()+Duration::from_secs(8);
    let manga=||StoredMangaTarget{source:42,package_sha256:sha,generation:7,manga_handle:11,manga_locator:"owned-series"};
    let chapter=|raw:&'static str|StoredChapterTarget{manga:manga(),chapter_handle:22,chapter_locator:raw};
    let op=broker.begin_pages(actor.clone(),1,chapter("/manga/owned-series/chapter-12"),deadline).unwrap();
    assert!(op.broker.policy.route(&format!("{origin}/api/manga/owned-series/chapter/12"),Method::Get).is_ok());
    for suffix in ["13","chapter-12","12.5","12?token=x"]{assert!(op.broker.policy.route(&format!("{origin}/api/manga/owned-series/chapter/{suffix}"),Method::Get).is_err());}drop(op);
    let pages=[serde_json::json!({"index":0,"imageUrl":format!("{origin}/images/1.png")})];
    let page=|raw:&'static str|StoredPageLocator{source:42,package_sha256:sha,generation:7,manga_handle:11,chapter_handle:22,manga_locator:"owned-series",chapter_locator:raw,manifest_digest:[8;32],pages:&pages,slot:0};
    assert!(broker.review_media_origin(&actor,page("/manga/owned-series/chapter-12")).is_ok());
    let mut static_doc=doc.clone();static_doc["sources"][0]["media"]=serde_json::json!([{"origin":origin,"path":"/images/{id}"}]);
    let static_desc=load(&static_doc).unwrap();
    let static_broker=ManifestSourceBroker::from_approved(&static_desc[0],SourceApproval{source:42,package,version_code:106001,package_sha256:sha,catalog_digest:static_desc[0].catalog_digest(),metadata_origins:&origins,media_origins:&origins,capabilities:DETAILS|PAGES|IMAGE}).unwrap();
    let image=static_broker.begin_exact_page_image(actor.clone(),4,page("/manga/owned-series/chapter-12"),deadline).unwrap();
    assert!(image.broker.policy.route(&format!("{origin}/images/1.png"),Method::Get).is_ok());drop(image);
    assert!(static_broker.begin_exact_page_image(actor.clone(),5,page("/manga/other-series/chapter-12"),deadline).is_err());
    for raw in ["/manga/other-series/chapter-12","/manga/owned-series/chapter-0","/manga/owned-series/chapter-012","/manga/owned-series/chapter-12.5","/manga/owned-series/chapter--12",
        "/manga/owned-series/chapter-%31","/manga/owned-series/chapter-4294967296","/manga/owned-series/episode-12","/manga/owned-series/chapter-12/token","/manga/owned-series/chapter-12?token=x"]{
        assert!(broker.begin_pages(actor.clone(),3,chapter(raw),deadline).is_err());
        assert!(broker.review_media_origin(&actor,page(raw)).is_err());
        assert!(static_broker.begin_exact_page_image(actor.clone(),5,page(raw),deadline).is_err());
    }
}
