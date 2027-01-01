use crate::read_aidoku::{AidokuAction, validate_reviewed_aix};
use crate::read_aidoku_fixture::FixtureRead;
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
const LIMIT: usize = 256 * 1024;
const HTTP_DEADLINE: Duration = Duration::from_millis(800);
const COVER: &[u8] = include_bytes!("../fixtures/cover.png");
const PAGE0: &[u8] = include_bytes!("../fixtures/original-slot-0.png");
const PAGE1: &[u8] = include_bytes!("../fixtures/original-slot-1.png");
const PAGE2: &[u8] = include_bytes!("../fixtures/original-slot-2.png");
fn digest(b: &[u8]) -> String {
    format!("{:x}", Sha256::digest(b))
}
fn nonce() -> Result<String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|_| anyhow::anyhow!("nonce"))?;
    Ok(b.iter().map(|b| format!("{b:02x}")).collect())
}
fn read_bounded(r: impl Read, n: usize) -> Result<Vec<u8>> {
    let mut b = Vec::new();
    r.take(n as u64 + 1).read_to_end(&mut b)?;
    ensure!(b.len() <= n, "read bound");
    Ok(b)
}
fn write_frame(out: &mut impl Write, v: &Value) -> Result<()> {
    let b = serde_json::to_vec(v)?;
    ensure!(!b.is_empty() && b.len() <= LIMIT, "frame bound");
    out.write_all(&(b.len() as u32).to_le_bytes())?;
    out.write_all(&b)?;
    out.flush()?;
    Ok(())
}
fn read_frame(input: &mut impl Read) -> Result<Value> {
    let mut h = [0; 4];
    input.read_exact(&mut h)?;
    let n = u32::from_le_bytes(h) as usize;
    ensure!(n > 0 && n <= LIMIT, "frame bound");
    let mut b = vec![0; n];
    input.read_exact(&mut b)?;
    Ok(serde_json::from_slice(&b)?)
}
#[derive(Clone)]
struct Body {
    status: u16,
    mime: &'static str,
    bytes: Vec<u8>,
}
struct FixtureServer {
    addr: SocketAddr,
    scope: String,
    stop: Arc<AtomicBool>,
    join: Option<thread::JoinHandle<()>>,
    hits: Arc<Mutex<Vec<String>>>,
}
fn serve(
    mut stream: TcpStream,
    scope: &str,
    routes: &BTreeMap<String, Body>,
    hits: &Mutex<Vec<String>>,
) -> Result<()> {
    stream.set_read_timeout(Some(HTTP_DEADLINE))?;
    stream.set_write_timeout(Some(HTTP_DEADLINE))?;
    let mut b = Vec::new();
    let read_deadline = Instant::now() + HTTP_DEADLINE;
    while !b.ends_with(b"\r\n\r\n") {
        ensure!(
            b.len() < 2048 && Instant::now() < read_deadline,
            "request header bound/deadline"
        );
        stream.set_read_timeout(Some(
            read_deadline
                .saturating_duration_since(Instant::now())
                .max(Duration::from_millis(1)),
        ))?;
        let mut v = [0];
        stream.read_exact(&mut v)?;
        b.push(v[0]);
    }
    let s = std::str::from_utf8(&b)?;
    let mut lines = s.lines();
    let line = lines.next().context("request missing")?;
    let prefix = format!("GET /{scope}/");
    let path = line
        .strip_prefix(&prefix)
        .and_then(|v| v.strip_suffix(" HTTP/1.1"))
        .context("request refused")?;
    ensure!(
        !path.is_empty()
            && path
                .bytes()
                .all(|v| v.is_ascii_alphanumeric() || matches!(v, b'-' | b'/')),
        "path refused"
    );
    // All headers constructed by our own client; no cookies, credentials, forwarded source headers or arbitrary local target.
    ensure!(
        lines
            .next()
            .is_some_and(|x| x.starts_with("Host: 127.0.0.1:"))
            && lines.next() == Some("Connection: close")
            && lines.next() == Some("")
            && lines.next().is_none(),
        "unexpected request headers"
    );
    let body = routes.get(path).context("unreviewed fixture route")?;
    let mut log = hits.lock().map_err(|_| anyhow::anyhow!("hit log"))?;
    ensure!(log.len() < 32, "hit bound");
    log.push(path.into());
    drop(log);
    write!(
        stream,
        "HTTP/1.1 {} Fixture\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.status,
        body.mime,
        body.bytes.len()
    )?;
    stream.write_all(&body.bytes)?;
    stream.flush()?;
    Ok(())
}
impl FixtureServer {
    fn new(routes: BTreeMap<String, Body>) -> Result<Self> {
        let l = TcpListener::bind("127.0.0.1:0")?;
        let addr = l.local_addr()?;
        l.set_nonblocking(true)?;
        let scope = nonce()?;
        let tag = scope.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let st = stop.clone();
        let hits = Arc::new(Mutex::new(Vec::new()));
        let h = hits.clone();
        let join = thread::spawn(move || {
            while !st.load(Ordering::Acquire) {
                match l.accept() {
                    Ok((s, a)) if a.ip().is_loopback() => {
                        let _ = serve(s, &tag, &routes, &h);
                    }
                    Ok(_) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(2))
                    }
                    Err(_) => break,
                }
            }
        });
        Ok(Self {
            addr,
            scope,
            stop,
            join: Some(join),
            hits,
        })
    }
    fn fetch(&self, path: &str, mime: &str) -> Result<(u16, Vec<u8>)> {
        fetch(self.addr, &self.scope, path, mime)
    }
}
impl Drop for FixtureServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(h) = self.join.take() {
            let _ = h.join();
        }
    }
}
fn fetch(addr: SocketAddr, scope: &str, path: &str, mime: &str) -> Result<(u16, Vec<u8>)> {
    ensure!(
        addr.ip().is_loopback()
            && addr.is_ipv4()
            && path.len() <= 48
            && path
                .bytes()
                .all(|v| v.is_ascii_alphanumeric() || matches!(v, b'-' | b'/')),
        "fixture address/path"
    );
    let mut s = TcpStream::connect_timeout(&addr, HTTP_DEADLINE)?;
    s.set_read_timeout(Some(HTTP_DEADLINE))?;
    s.set_write_timeout(Some(HTTP_DEADLINE))?;
    write!(
        s,
        "GET /{scope}/{path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"
    )?;
    s.flush()?;
    let b = read_bounded(s, LIMIT + 2048)?;
    let end = b
        .windows(4)
        .position(|x| x == b"\r\n\r\n")
        .context("HTTP framing")?;
    ensure!(end <= 2048, "header bound");
    let h = std::str::from_utf8(&b[..end])?;
    let mut lines = h.lines();
    let first = lines.next().context("status")?;
    let status: u16 = first
        .strip_prefix("HTTP/1.1 ")
        .and_then(|v| v.strip_suffix(" Fixture"))
        .context("response status")?
        .parse()?;
    ensure!(
        (100..=599).contains(&status) && lines.next() == Some(&format!("Content-Type: {mime}")),
        "MIME/status"
    );
    let len: usize = lines
        .next()
        .and_then(|v| v.strip_prefix("Content-Length: "))
        .context("length")?
        .parse()?;
    ensure!(
        len <= LIMIT
            && lines.next() == Some("Connection: close")
            && lines.next().is_none()
            && b.len() == end + 4 + len,
        "HTTP length/headers"
    );
    Ok((status, b[end + 4..].to_vec()))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Callback {
    kind: String,
    index: usize,
    stage: u8,
    method: i32,
}
/// Execute only exact trusted fixture plan inside a contained worker. Parent-only socket address is captured here, never supplied to worker.
pub fn exchange(
    mut input: impl Write,
    mut output: impl Read,
    wasm: Vec<u8>,
    plan: Vec<u8>,
    addr: SocketAddr,
    scope: String,
    expected: Vec<(u8, i32)>,
    cancel: bool,
    reached: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<Value> {
    input.write_all(&(plan.len() as u32).to_le_bytes())?;
    input.write_all(&(wasm.len() as u32).to_le_bytes())?;
    input.write_all(&plan)?;
    input.write_all(&wasm)?;
    input.flush()?;
    let mut used = BTreeSet::new();
    loop {
        let frame = read_frame(&mut output)?;
        if frame["kind"] == "receipt" {
            ensure!(
                frame.as_object().is_some_and(|o| o.len() == 2) && used.len() == expected.len(),
                "receipt route count"
            );
            return Ok(frame["receipt"].clone());
        }
        let cb: Callback = serde_json::from_value(frame)?;
        ensure!(
            cb.kind == "route"
                && expected.get(cb.index) == Some(&(cb.stage, cb.method))
                && cb.method == 0
                && used.insert(cb.index),
            "callback binding"
        );
        if cancel {
            reached.store(true, Ordering::Release);
            bail!("cancelled native operation");
        }
        let (status, body) = fetch(
            addr,
            &scope,
            &format!("metadata/{}", cb.index),
            "application/json",
        )?;
        write_frame(
            &mut input,
            &json!({"kind":"route-result","index":cb.index,"status":status,"body":std::str::from_utf8(&body)?}),
        )?;
    }
}
#[derive(Clone)]
struct MediaManifest {
    source: String,
    series: String,
    chapter: String,
    wasm: String,
    slots: [String; 3],
    binding: String,
}
impl MediaManifest {
    fn new(source: &str, series: &str, chapter: &str, wasm: &str) -> Self {
        let slots = [digest(PAGE0), digest(PAGE1), digest(PAGE2)];
        let binding =
            digest(&serde_json::to_vec(&json!([source, series, chapter, wasm, slots])).unwrap());
        Self {
            source: source.into(),
            series: series.into(),
            chapter: chapter.into(),
            wasm: wasm.into(),
            slots,
            binding,
        }
    }
}
struct ReadSession {
    manifest: MediaManifest,
    nonce: Option<String>,
}
impl ReadSession {
    fn open(&mut self, source: &str, series: &str, chapter: &str) -> Result<String> {
        ensure!(
            (source, series, chapter)
                == (
                    self.manifest.source.as_str(),
                    self.manifest.series.as_str(),
                    self.manifest.chapter.as_str()
                ),
            "identity"
        );
        let n = nonce()?;
        self.nonce = Some(n.clone());
        Ok(n)
    }
    fn close(&mut self, n: &str) -> Result<()> {
        ensure!(self.nonce.as_deref() == Some(n), "session");
        self.nonce = None;
        Ok(())
    }
    fn page(
        &self,
        server: &FixtureServer,
        n: &str,
        index: usize,
        consent: bool,
    ) -> Result<Vec<u8>> {
        ensure!(
            consent && self.nonce.as_deref() == Some(n) && matches!(index, 0 | 1),
            "selected page/consent"
        );
        let (status, b) = server.fetch(&format!("media/slot-{index}"), "image/png")?;
        ensure!(
            status == 200 && digest(&b) == self.manifest.slots[index],
            "media identity"
        );
        decode(&b)?;
        Ok(b)
    }
}
fn decode(b: &[u8]) -> Result<(u32, u32)> {
    ensure!(b.len() <= 65536, "image byte bound");
    let mut reader =
        image::ImageReader::with_format(std::io::Cursor::new(b), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(64);
    limits.max_image_height = Some(64);
    limits.max_alloc = Some(1024 * 1024);
    reader.limits(limits);
    let image = reader.decode()?;
    let (w, h) = (image.width(), image.height());
    ensure!(w > 0 && h > 0 && w <= 64 && h <= 64, "image dimensions");
    let rgba = image.to_rgba8();
    ensure!(rgba.len() == (w * h * 4) as usize, "decoded pixels");
    Ok((w, h))
}
fn plan(source: &str) -> Result<Value> {
    let p = match source {
        "en.atsumaru" => include_str!("../fixtures/en.atsumaru.json"),
        "en.baetoon" => include_str!("../fixtures/en.baetoon.json"),
        "en.mangak" => include_str!("../fixtures/en.mangak.json"),
        _ => bail!("source not admitted"),
    };
    Ok(serde_json::from_str(p)?)
}
pub fn run_case(
    source: &str,
    version: u32,
    package: &Path,
    mut run: impl FnMut(Vec<u8>, Vec<u8>, SocketAddr, String, Vec<(u8, i32)>) -> Result<Value>,
) -> Result<Value> {
    let source = source.to_owned();
    let fault = String::new();
    let pkg = read_bounded(std::fs::File::open(package)?, 8 * 1024 * 1024)?;
    let wasm = validate_reviewed_aix(&source, version, &pkg).map_err(anyhow::Error::msg)?;
    let mut p = plan(&source)?;
    let rows = p["routes"].as_array_mut().context("routes")?;
    ensure!(rows.len() <= 12, "route cap");
    let mut routes = BTreeMap::new();
    let mut expected = vec![];
    for (index, row) in rows.iter_mut().enumerate() {
        let mut body = row["body"].as_str().context("body")?.to_owned();
        let mut status = 200;
        if fault == "bad-status" && index == 0 {
            status = 429
        }
        if fault == "promo-limited" && row["stage"] == 2 {
            body =
                json!({"readChapter":{"pages":[{"image":"/static/promo/denied.png"}]}}).to_string();
        }
        if fault == "wrong-reader" && row["stage"] == 2 {
            let mut d: Value = serde_json::from_str(&body)?;
            d["data"]["id"] = json!("not-selected");
            body = d.to_string();
        }
        routes.insert(
            format!("metadata/{index}"),
            Body {
                status,
                mime: "application/json",
                bytes: body.into_bytes(),
            },
        );
        expected.push((row["stage"].as_u64().context("stage")? as u8, 0));
        row["body"] = json!("");
        // Non-success HTTP isn't accepted even if guest fails to check status: plan expects normal 200.
    }
    for (name, data) in [("cover", COVER), ("slot-0", PAGE0), ("slot-1", PAGE1)] {
        routes.insert(
            format!("media/{name}"),
            Body {
                status: 200,
                mime: "image/png",
                bytes: if fault == "bad-image" && name == "slot-1" {
                    PAGE0.to_vec()
                } else {
                    data.to_vec()
                },
            },
        );
    }
    let server = FixtureServer::new(routes)?;
    let mut r = run(
        wasm,
        serde_json::to_vec(&p)?,
        server.addr,
        server.scope.clone(),
        expected.clone(),
    )?;
    ensure!(
        r["cover_slot"] == "cover" && r["checked_descriptor_slots"] == json!(["slot-0", "slot-1"]),
        "exact descriptor proof"
    );
    r.as_object_mut()
        .context("receipt shape")?
        .remove("cover_slot");
    r.as_object_mut()
        .unwrap()
        .remove("checked_descriptor_slots");
    let mut validated = FixtureRead::from_receipt(&source, version, &serde_json::to_vec(&r)?)
        .map_err(anyhow::Error::msg)?;
    let cat = validated
        .execute(AidokuAction::Catalogue {
            source: source.clone(),
            query: "sample".into(),
        })
        .map_err(anyhow::Error::msg)?;
    let series = cat["items"][0]["key"]
        .as_str()
        .context("series")?
        .to_owned();
    validated
        .execute(AidokuAction::Details {
            source: source.clone(),
            series: series.clone(),
        })
        .map_err(anyhow::Error::msg)?;
    let ch = validated
        .execute(AidokuAction::Chapters {
            source: source.clone(),
            series: series.clone(),
        })
        .map_err(anyhow::Error::msg)?;
    let chapter = ch["items"][0]["key"]
        .as_str()
        .context("chapter")?
        .to_owned();
    ensure!(
        server.hits.lock().unwrap().len() == expected.len(),
        "unexpected early media"
    );
    let manifest = MediaManifest::new(
        &source,
        &series,
        &chapter,
        r["wasm_sha256"].as_str().context("wasm hash")?,
    );
    let mut session = ReadSession {
        manifest,
        nonce: None,
    };
    ensure!(
        session.open(&source, &series, "wrong-chapter").is_err(),
        "unlisted"
    );
    let n = session.open(&source, &series, &chapter)?;
    ensure!(
        session.page(&server, &n, 0, false).is_err()
            && session.page(&server, "wrong-session", 0, true).is_err()
            && session.page(&server, &n, 2, true).is_err(),
        "page consent/binding"
    );
    ensure!(
        server.hits.lock().unwrap().len() == expected.len(),
        "unauthorized media hit"
    );
    let (status, cover) = server.fetch("media/cover", "image/png")?;
    ensure!(
        status == 200 && digest(&cover) == digest(COVER),
        "cover identity"
    );
    let cv = decode(&cover)?;
    let a = session.page(&server, &n, 0, true)?;
    let b = session.page(&server, &n, 1, true)?;
    ensure!(digest(&a) != digest(&b), "distinct images");
    let binding = session.manifest.binding.clone();
    session.close(&n)?;
    ensure!(
        session.page(&server, &n, 1, true).is_err(),
        "closed session"
    );
    let n2 = session.open(&source, &series, &chapter)?;
    ensure!(
        n != n2 && session.manifest.binding == binding,
        "reopen identity"
    );
    let reopen = session.page(&server, &n2, 1, true)?;
    ensure!(reopen == b, "reopen exact media");
    session.close(&n2)?;
    ensure!(
        server.hits.lock().unwrap().len() == expected.len() + 4,
        "hit count"
    );
    Ok(
        json!({"source":source,"wasm_sha256":session.manifest.wasm,"provider_requests":0,"authored_loopback_metadata_requests":expected.len(),"authored_loopback_media_requests":4,"decoded_distinct_page_slots":["slot-0","slot-1"],"cover_decoded_dimensions":cv,"manifest_binding":binding,"resume_same_manifest_middle_page":true,"consent_and_session_refusal":true,"fixtureOnly":true}),
    )
}

pub fn cancel_case(
    source: &str,
    version: u32,
    package: &Path,
    run: impl FnOnce(Vec<u8>, Vec<u8>, SocketAddr, String, Vec<(u8, i32)>) -> Result<()>,
) -> Result<()> {
    let pkg = read_bounded(std::fs::File::open(package)?, 8 * 1024 * 1024)?;
    let wasm = validate_reviewed_aix(source, version, &pkg).map_err(anyhow::Error::msg)?;
    let mut p = plan(source)?;
    let rows = p["routes"].as_array_mut().context("routes")?;
    let mut expected = vec![];
    for row in rows {
        expected.push((row["stage"].as_u64().context("stage")? as u8, 0));
        row["body"] = json!("");
    }
    let server = FixtureServer::new(BTreeMap::new())?;
    run(
        wasm,
        serde_json::to_vec(&p)?,
        server.addr,
        server.scope.clone(),
        expected,
    )?;
    ensure!(
        server.hits.lock().unwrap().is_empty(),
        "cancelled request accessed media/provider"
    );
    Ok(())
}
