//! Narrow, temporary SyncYomi v2 adapter. The private Reader JVM receives a
//! disposable loopback capability, never the user's HTTPS service credential.
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use serde_json::Value;

const LIMIT: usize = 32 * 1024 * 1024;
const INVALID: &str = "Invalid Reader sync request.";
const UNAVAILABLE: &str = "Could not reach the SyncYomi service securely.";

pub(super) fn endpoint(value: &str) -> Result<String, &'static str> {
    let url = url::Url::parse(value.trim()).map_err(|_| "Enter a valid HTTPS SyncYomi server address.")?;
    if url.scheme() != "https" || url.host_str().is_none() || !url.username().is_empty()
        || url.password().is_some() || url.query().is_some() || url.fragment().is_some()
        || value.len() > 512 || url.path().contains('%') {
        return Err("Enter a trusted HTTPS server address without credentials or URL parameters.");
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

pub(super) fn token_valid(value: &str) -> bool {
    !value.is_empty() && value.len() <= 512 && value.bytes().all(|b| b.is_ascii_graphic())
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().max_redirects(0).proxy(None)
        .http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into()
}

// Verify the device token with a read-only authenticated v2 capability probe.
pub(super) fn check(base: &str, token: &str) -> Result<(), &'static str> {
    let mut reply = agent().get(format!("{base}/api/sync/v2/capabilities"))
        .header("X-API-Token", token).header("Accept-Encoding", "identity")
        .call().map_err(|_| UNAVAILABLE)?;
    if matches!(reply.status().as_u16(), 401 | 403) { return Err("SyncYomi rejected this device key."); }
    if reply.status() != 200 { return Err("A SyncYomi service with v2 support is required."); }
    let mut bytes = Vec::new();
    reply.body_mut().as_reader().take(16385).read_to_end(&mut bytes).map_err(|_| UNAVAILABLE)?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)?;
    if bytes.len() > 16384 || value["version"] != 2 || value["merge"] != "/api/sync/v2/merge" {
        return Err("A SyncYomi service with v2 support is required.");
    }
    Ok(())
}

// Direct native Reader client. The old loopback JVM gateway remains
// unchanged. This client never gives the key to a child or the renderer.
#[cfg(feature="native-reader")]
pub(crate) mod native{
    use super::*;
    pub(crate) const KNOWN:&str="manga=1,2,106,109;chapter=1,11,12;history=1,2";
    pub(crate) struct Reply{pub cursor:u64,pub changed:bool,pub full_requested:bool,pub bytes:Vec<u8>}
    pub(crate) fn validate_pair(base:&str,token:&str)->Result<String,&'static str>{
        let base=endpoint(base)?;
        if !token_valid(token){return Err("Enter the SyncYomi device API key.");}
        Ok(base)
    }
    fn direct()->ureq::Agent{
        ureq::Agent::config_builder().https_only(true).max_redirects(0).proxy(None)
            .http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into()
    }
    pub(crate) fn capabilities(base:&str,token:&str)->Result<(),&'static str>{
        let base=validate_pair(base,token)?;
        let mut reply=direct().get(format!("{base}/api/sync/v2/capabilities"))
            .header("X-API-Token",token).header("Accept-Encoding","identity").call().map_err(|_|UNAVAILABLE)?;
        if matches!(reply.status().as_u16(),401|403){return Err("SyncYomi rejected this device key.");}
        if reply.status()!=200{return Err("A SyncYomi v2 service with known-fields support is required.");}
        let mut bytes=Vec::new();reply.body_mut().as_reader().take(16385).read_to_end(&mut bytes).map_err(|_|UNAVAILABLE)?;
        if bytes.len()>16384{return Err(UNAVAILABLE);}
        let v:Value=serde_json::from_slice(&bytes).map_err(|_|UNAVAILABLE)?;
        let features=v["features"].as_array().ok_or("A SyncYomi v2 service with known-fields support is required.")?;
        let kinds=v["knownFields"]["kinds"].as_array().ok_or("A SyncYomi v2 service with known-fields support is required.")?;
        if v["version"]!=2||v["merge"]!="/api/sync/v2/merge"||v["snapshot"]!="/api/sync/v2/snapshot"||!["known-fields","keeps-unstated-lists"].iter().all(|f|features.iter().any(|v|v==*f))||
            !["manga","chapter","history"].iter().all(|k|kinds.iter().any(|v|v==*k)){
            return Err("A SyncYomi v2 service with known-fields support is required to preserve other devices' data.");
        }
        Ok(())
    }
    pub(crate) fn snapshot(base:&str,token:&str,device:&str)->Result<Option<Vec<u8>>,&'static str>{
        let base=validate_pair(base,token)?;
        if device.len()!=32||!device.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(INVALID);}
        let mut reply=direct().get(format!("{base}/api/sync/v2/snapshot")).header("X-API-Token",token)
            .header("X-Device-ID",device).header("X-Device-Name","TSUGI Native Reader").header("Accept-Encoding","identity").call().map_err(|_|UNAVAILABLE)?;
        // Pinned v2 snapshot returns 404 only for a key without merged data.
        // Caller accepts this solely on its initial cursor after capability auth.
        if reply.status()==404{return Ok(None);}
        if reply.status()!=200{return Err(UNAVAILABLE);}
        let mut bytes=Vec::new();reply.body_mut().as_reader().take((LIMIT+1) as u64).read_to_end(&mut bytes).map_err(|_|UNAVAILABLE)?;
        if bytes.len()>LIMIT{return Err("The SyncYomi library exceeds the bounded native sync size.");}
        Ok(Some(bytes))
    }
    pub(crate) fn merge(base:&str,token:&str,device:&str,cursor:u64,body:&[u8])->Result<Reply,&'static str>{
        let base=validate_pair(base,token)?;
        if device.len()!=32||!device.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))||body.len()>LIMIT{return Err(INVALID);}
        let cursor_text=cursor.to_string();
        let mut reply=direct().post(format!("{base}/api/sync/v2/merge"))
            .header("X-API-Token",token).header("X-Device-ID",device).header("X-Device-Name","TSUGI Native Reader")
            .header("X-Sync-Cursor",&cursor_text).header("X-Sync-Full","true")
            .header("X-Sync-Known-Fields",KNOWN).header("Content-Type","application/octet-stream")
            .header("Accept-Encoding","identity").send(body).map_err(|_|UNAVAILABLE)?;
        if reply.status()!=200{return Err(UNAVAILABLE);}
        fn single<'a>(headers:&'a ureq::http::HeaderMap,name:&str)->Result<Option<&'a str>,&'static str>{
            let mut rows=headers.get_all(name).iter();let first=rows.next().map(|v|v.to_str().map_err(|_|UNAVAILABLE)).transpose()?;
            if rows.next().is_some(){return Err(UNAVAILABLE);}Ok(first)
        }
        let raw=single(reply.headers(),"x-sync-cursor")?.ok_or(UNAVAILABLE)?;
        let next=raw.parse::<u64>().ok().filter(|n|*n<=i64::MAX as u64&&n.to_string()==raw).ok_or(UNAVAILABLE)?;
        let changed=match single(reply.headers(),"x-sync-changed")?{Some("true")=>true,Some("false")=>false,_=>return Err(UNAVAILABLE)};
        let full_requested=match single(reply.headers(),"x-sync-full-requested")?{Some("true")=>true,None|Some("false")=>false,_=>return Err(UNAVAILABLE)};
        let mut bytes=Vec::new();reply.body_mut().as_reader().take((LIMIT+1) as u64).read_to_end(&mut bytes).map_err(|_|UNAVAILABLE)?;
        if bytes.len()>LIMIT{return Err("The SyncYomi library exceeds the bounded native sync size.");}
        Ok(Reply{cursor:next,changed,full_requested,bytes})
    }
}

type Headers = Vec<(String, String)>;
fn header<'a>(headers: &'a Headers, name: &str) -> Option<&'a str> {
    headers.iter().find(|(key, _)| key == name).map(|(_, value)| value.as_str())
}

fn line(reader: &mut impl BufRead, max: usize, deadline: Instant) -> Result<String, &'static str> {
    if Instant::now() >= deadline { return Err(INVALID); }
    let mut bytes = Vec::new();
    let n = reader.take((max + 1) as u64).read_until(b'\n', &mut bytes).map_err(|_| INVALID)?;
    if n > max || !bytes.ends_with(b"\r\n") { return Err(INVALID); }
    bytes.truncate(n - 2);
    String::from_utf8(bytes).map_err(|_| INVALID)
}

fn request(reader: &mut impl BufRead, capability: &str, deadline: Instant) -> Result<(String, Headers, Vec<u8>), &'static str> {
    let start = line(reader, 1024, deadline)?;
    let (method, tail) = start.split_once(' ').ok_or(INVALID)?;
    let (path, version) = tail.split_once(' ').ok_or(INVALID)?;
    if version != "HTTP/1.1" || !matches!((method, path),
        ("GET", "/api/sync/v2/capabilities") | ("POST", "/api/sync/v2/merge") | ("POST", "/api/sync/event")) {
        return Err(INVALID);
    }
    let mut headers = Vec::new();
    for _ in 0..32 {
        let row = line(reader, 2048, deadline)?;
        if row.is_empty() { break; }
        let (key, value) = row.split_once(':').ok_or(INVALID)?;
        let key = key.to_ascii_lowercase();
        let value = value.trim();
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || value.bytes().any(|b| !b.is_ascii_graphic() && b != b' ')
            || header(&headers, &key).is_some() || headers.len() == 31 { return Err(INVALID); }
        headers.push((key, value.to_owned()));
    }
    if header(&headers, "x-api-token") != Some(capability) || header(&headers, "origin").is_some()
        || header(&headers, "expect").is_some() { return Err(INVALID); }
    let length = header(&headers, "content-length");
    let encoding = header(&headers, "transfer-encoding");
    if length.is_some() && encoding.is_some() { return Err(INVALID); }
    let max = if path == "/api/sync/event" { 16384 } else { LIMIT };
    let mut body = Vec::new();
    if let Some(length) = length {
        let size = length.parse::<usize>().ok().filter(|n| *n <= max).ok_or(INVALID)?;
        body.resize(size, 0);
        reader.read_exact(&mut body).map_err(|_| INVALID)?;
    } else if let Some(encoding) = encoding {
        if encoding != "chunked" { return Err(INVALID); }
        loop {
            let size = usize::from_str_radix(&line(reader, 16, deadline)?, 16).map_err(|_| INVALID)?;
            if size == 0 { if !line(reader, 2, deadline)?.is_empty() { return Err(INVALID); } break; }
            let start = body.len();
            let end = start.checked_add(size).filter(|n| *n <= max).ok_or(INVALID)?;
            body.resize(end, 0); reader.read_exact(&mut body[start..]).map_err(|_| INVALID)?;
            if !line(reader, 2, deadline)?.is_empty() { return Err(INVALID); }
        }
    }
    if method == "GET" && !body.is_empty() { return Err(INVALID); }
    Ok((path.to_owned(), headers, body))
}

fn respond(stream: &mut TcpStream, status: u16, headers: Headers, body: &[u8]) -> std::io::Result<()> {
    write!(stream, "HTTP/1.1 {status} Sync\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: {}\r\n", body.len())?;
    for (name, value) in headers { write!(stream, "{name}: {value}\r\n")?; }
    stream.write_all(b"\r\n")?;
    stream.write_all(body)
}

// The pinned engine's full/merge protocol is intentionally limited to v2.
// Its optional telemetry/event body may contain upstream errors; keep it local.
struct DeadlineReader<'a> { stream: &'a mut TcpStream, deadline: Instant }
impl Read for DeadlineReader<'_> {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        let remaining = self.deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() { return Err(std::io::ErrorKind::TimedOut.into()); }
        self.stream.set_read_timeout(Some(remaining.min(Duration::from_secs(5))))?;
        self.stream.read(bytes)
    }
}
fn serve(stream: &mut TcpStream, base: &str, token: &str, capability: &str, cancelled: &AtomicBool, receipt: &Mutex<Option<Vec<u8>>>, validate: fn(&[u8])->Result<(),&'static str>, validate_remote: fn(&[u8])->Result<(),&'static str>) -> Result<(), &'static str> {
    stream.set_read_timeout(Some(Duration::from_secs(5))).map_err(|_| INVALID)?;
    stream.set_write_timeout(Some(Duration::from_secs(5))).map_err(|_| INVALID)?;
    let deadline=Instant::now()+Duration::from_secs(45);
    let (path, headers, body) = request(&mut BufReader::new(DeadlineReader { stream: &mut *stream, deadline }), capability, deadline)?;
    if cancelled.load(Ordering::Acquire) { return Err(INVALID); }
    if path == "/api/sync/event" { return respond(stream, 204, vec![], &[]).map_err(|_| INVALID); }
    if path == "/api/sync/v2/capabilities" { return respond(stream, 200, vec![], b"{\"version\":2}").map_err(|_| INVALID); }
    if header(&headers, "content-encoding") != Some("gzip") || body.is_empty()
        || header(&headers, "x-sync-deleted-categories").is_some() { return Err(INVALID); }
    if receipt.lock().map_err(|_| INVALID)?.is_some() { return Err(INVALID); }
    validate(&body)?;
    let cursor = header(&headers, "x-sync-cursor").filter(|s| s.parse::<u64>().is_ok()).ok_or(INVALID)?;
    let full = header(&headers, "x-sync-full").filter(|s| matches!(*s, "true" | "false")).ok_or(INVALID)?;
    let device = header(&headers, "x-device-id").filter(|s| s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).ok_or(INVALID)?;
    let mut reply = agent().post(format!("{base}/api/sync/v2/merge"))
        .header("X-API-Token", token).header("X-Device-ID", device).header("X-Device-Name", "TSUGI")
        .header("X-Sync-Cursor", cursor).header("X-Sync-Full", full)
        .header("Content-Encoding", "gzip").header("Content-Type", "application/octet-stream")
        .header("Accept-Encoding", "identity").send(body.as_slice()).map_err(|_| UNAVAILABLE)?;
    if reply.status() != 200 { return Err(UNAVAILABLE); }
    let mut output = Vec::new();
    for name in ["x-sync-cursor", "x-sync-changed", "x-sync-full-requested"] {
        let value = match reply.headers().get(name).and_then(|v| v.to_str().ok()) {
            Some(value) => value,
            None if name == "x-sync-full-requested" => "false",
            None => return Err(UNAVAILABLE),
        };
        if (name == "x-sync-cursor" && value.parse::<u64>().is_err())
            || (name != "x-sync-cursor" && !matches!(value, "true" | "false")) { return Err(UNAVAILABLE); }
        output.push((name.to_owned(), value.to_owned()));
    }
    let mut bytes = Vec::new();
    reply.body_mut().as_reader().take((LIMIT + 1) as u64).read_to_end(&mut bytes).map_err(|_| UNAVAILABLE)?;
    if bytes.len() > LIMIT { return Err(UNAVAILABLE); }
    validate_remote(&bytes)?;
    output.push(("Content-Type".to_owned(), "application/octet-stream".to_owned()));
    *receipt.lock().map_err(|_| INVALID)? = Some(bytes.clone());
    respond(stream, 200, output, &bytes).map_err(|_| INVALID)
}

pub(super) struct Gateway {
    pub(super) address: String,
    pub(super) capability: String,
    cancel: Arc<AtomicBool>,
    receipt: Arc<Mutex<Option<Vec<u8>>>>,
    failure: Arc<Mutex<Option<&'static str>>>,
    worker: Option<JoinHandle<()>>,
}
impl Gateway {
    pub(super) fn start(base: String, token: String, validate: fn(&[u8])->Result<(),&'static str>, validate_remote: fn(&[u8])->Result<(),&'static str>) -> Result<Self, &'static str> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| INVALID)?;
        listener.set_nonblocking(true).map_err(|_| INVALID)?;
        let address = format!("http://{}", listener.local_addr().map_err(|_| INVALID)?);
        let mut bytes = [0; 32]; getrandom::fill(&mut bytes).map_err(|_| INVALID)?;
        let capability: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let cancel = Arc::new(AtomicBool::new(false));
        let active = cancel.clone(); let secret = capability.clone();
        let receipt = Arc::new(Mutex::new(None)); let received = receipt.clone();
        let failure = Arc::new(Mutex::new(None)); let failed = failure.clone();
        let worker = thread::Builder::new().spawn(move || {
            while !active.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _)) => { if let Err(error) = serve(&mut stream, &base, &token, &secret, &active, &received, validate, validate_remote) {
                        if let Ok(mut failure) = failed.lock() { *failure = Some(error); }
                        let _ = respond(&mut stream, 502, vec![], &[]);
                    } }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(25)),
                    Err(_) => break,
                }
            }
        }).map_err(|_| INVALID)?;
        Ok(Self { address, capability, cancel, receipt, failure, worker: Some(worker) })
    }
}
impl Gateway {
    pub(super) fn failure(&self) -> Option<&'static str> { self.failure.lock().ok().and_then(|value| *value) }
    pub(super) fn receipt(&self) -> Result<Vec<u8>, &'static str> {
        self.receipt.lock().map_err(|_| INVALID)?.as_ref().cloned().ok_or("No confirmed SyncYomi merge response.")
    }
}
impl Drop for Gateway {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() { let _ = worker.join(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_explicit_https_pairing_and_safe_token() {
        assert_eq!(endpoint("https://sync.example.org/reader/").unwrap(), "https://sync.example.org/reader");
        for bad in ["http://test.example", "https://user:pass@host.test", "https://host.test/?token=secret", "https://host.test/#frag", "file:///tmp/file"] {
            assert!(endpoint(bad).is_err());
        }
        assert!(!token_valid("a\r\nb")); assert!(token_valid("synthetic-key"));
    }
    #[test]
    fn accepts_chunked_gzip_wire_and_rejects_other_routes_and_ambiguous_framing() {
        let raw = "POST /api/sync/v2/merge HTTP/1.1\r\nX-API-Token: fixture\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n";
        let parse = |s: &str| request(&mut s.as_bytes(), "fixture", Instant::now()+Duration::from_secs(1));
        assert_eq!(parse(raw).unwrap().2, b"abc");
        for invalid in [raw.replace("fixture","wrong"), raw.replace("/api/sync/v2/merge","/api/keys"),
            raw.replace("Transfer-Encoding:", "Content-Length: 3\r\nTransfer-Encoding:"),
            raw.replace("X-API-Token:", "Origin: https://untrusted.test\r\nX-API-Token:"),
            raw.replace("3\r\nabc","FFFFFFFF\r\nabc")] { assert!(parse(&invalid).is_err()); }
    }
}
