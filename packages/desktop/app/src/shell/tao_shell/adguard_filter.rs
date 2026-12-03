//! Native request filtering for one isolated WebView2, not the trusted shell.
//! The offline matcher is a contained, long-lived child. COM deferrals stay
//! on their owning UI thread; no browser callbacks wait synchronously for IPC.
use std::{
    cell::RefCell, collections::HashMap, io::{BufRead, BufReader, Read, Write},
    os::windows::process::CommandExt, path::PathBuf, process::{Child, Command, Stdio},
    rc::Rc, sync::{Arc, atomic::{AtomicBool, Ordering}, mpsc::{self, Receiver, SyncSender, TryRecvError}},
    time::{Duration, Instant},
};
use aiostreams_desktop_core::read_runtime::ReadJob;
use serde::{Deserialize, Serialize};
use webview2_com::{WebResourceRequestedEventHandler, take_pwstr, Microsoft::Web::WebView2::Win32::*};
use windows::core::{HSTRING, Interface, PWSTR};
use wry::{WebView, WebViewExtWindows};

const VERSION: &str = "6.1.0";
const MAX_PENDING: usize = 128;
const MAX_RULE_BYTES: u64 = 8 * 1024 * 1024;
const MATCH_TIMEOUT: Duration = Duration::from_secs(2);
const START_TIMEOUT: Duration = Duration::from_secs(35);
const PREFIX: &[u8] = b"TSUGI_FILTER ";
const FILTER_CONTEXTS: [COREWEBVIEW2_WEB_RESOURCE_CONTEXT; 7] = [
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING,
];

pub struct Assets {
    pub runtime: PathBuf,
    pub worker: PathBuf,
    pub rules: PathBuf,
    pub cache: PathBuf,
}

impl Assets {
    pub fn packaged() -> Result<Self, String> {
        let exe = std::env::current_exe().map_err(|_| "Could not locate TSUGI.")?;
        let root = exe.parent().ok_or("Could not locate TSUGI package.")?;
        let cache = dirs::data_local_dir().ok_or("Could not locate local application data.")?
            .join("Tsugi-Provider-Music").join("AdGuard-MatcherCache");
        let assets = Self { runtime: root.join("music-tools/deno.exe"),
            worker: root.join("provider-filter/worker.mjs"),
            rules: root.join("provider-filter/rules.txt"), cache };
        if !assets.runtime.is_file() || !assets.worker.is_file() || !assets.rules.is_file() {
            return Err("The standalone AdGuard matcher is missing from this evaluation package.".into());
        }
        Ok(assets)
    }
}

#[derive(Serialize)]
struct Query {
    #[serde(rename = "type")]
    message_type: &'static str,
    id: u64,
    url: String,
    source: String,
    kind: &'static str,
    method: String,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Reply {
    Ready { version: String, rules: usize },
    Decision { id: u64, block: bool },
    Failed,
}

fn send_json(out: &mut impl Write, value: &impl Serialize) -> Result<(), ()> {
    serde_json::to_writer(&mut *out, value).map_err(|_| ())?;
    out.write_all(b"\n").map_err(|_| ())?;
    out.flush().map_err(|_| ())
}

fn read_reply(input: &mut impl BufRead) -> Result<Reply, ()> {
    // Limit each line and the number of unrelated startup messages. The
    // worker's stdout is never copied into logs, even on malformed output.
    for _ in 0..16 {
        let mut line = Vec::new();
        let size = (&mut *input).take(8192).read_until(b'\n', &mut line).map_err(|_| ())?;
        if size == 0 || !line.ends_with(b"\n") { return Err(()); }
        if let Some(json) = line.strip_prefix(PREFIX) {
            return serde_json::from_slice(json).map_err(|_| ());
        }
    }
    Err(())
}

struct Worker {
    child: Child,
    _job: ReadJob,
    sender: SyncSender<Query>,
    replies: Receiver<Reply>,
}

impl Worker {
    fn start(assets: Assets, wake: impl Fn() + Clone + Send + 'static) -> Result<Self, String> {
        std::fs::create_dir_all(&assets.cache).map_err(|_| "Could not create isolated matcher cache.")?;
        let job = ReadJob::new().map_err(str::to_owned)?;
        let mut command = Command::new(&assets.runtime);
        command.args(["run", "--quiet", "--no-config", "--no-lock", "--no-npm",
            "--no-remote", "--cached-only", "--no-prompt"])
            .arg(&assets.worker).current_dir(assets.worker.parent().ok_or("Invalid matcher path.")?)
            .env_clear().env("DENO_DIR", &assets.cache).env("DENO_NO_UPDATE_CHECK", "1")
            .env("NO_COLOR", "1").creation_flags(0x08000000)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        for key in ["SystemRoot", "TEMP", "TMP"] {
            if let Some(value) = std::env::var_os(key) { command.env(key, value); }
        }
        let mut child = command.spawn().map_err(|_| "Could not start the offline AdGuard matcher.")?;
        if job.attach(&child).is_err() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Could not contain the offline matcher.".into());
        }
        let mut out = child.stdin.take().ok_or("Missing matcher input pipe.")?;
        let mut input = BufReader::new(child.stdout.take().ok_or("Missing matcher output pipe.")?);
        let (sender, queue) = mpsc::sync_channel::<Query>(MAX_PENDING);
        let (replies_tx, replies) = mpsc::channel::<Reply>();
        let signal = move |reply| {
            replies_tx.send(reply).map_err(|_| ())?;
            wake();
            Ok::<(), ()>(())
        };
        std::thread::Builder::new().name("tsugi-adguard-io".into()).spawn(move || {
            let work = (|| -> Result<(), ()> {
                let mut rules = String::new();
                std::fs::File::open(&assets.rules).map_err(|_| ())?
                    .take(MAX_RULE_BYTES + 1).read_to_string(&mut rules).map_err(|_| ())?;
                if rules.is_empty() || rules.len() as u64 > MAX_RULE_BYTES { return Err(()); }
                send_json(&mut out, &serde_json::json!({"type":"init","rules":rules}))?;
                let ready = read_reply(&mut input)?;
                if !matches!(&ready, Reply::Ready { version, rules } if version == VERSION && *rules > 0) { return Err(()); }
                signal(ready)?;
                while let Ok(query) = queue.recv() {
                    let id = query.id;
                    send_json(&mut out, &query)?;
                    let answer = read_reply(&mut input)?;
                    if !matches!(&answer, Reply::Decision { id: actual, .. } if *actual == id) { return Err(()); }
                    signal(answer)?;
                }
                Ok(())
            })();
            if work.is_err() { let _ = signal(Reply::Failed); }
        }).map_err(|_| "Could not start matcher pipe worker.")?;
        Ok(Self { child, _job: job, sender, replies })
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        // Kill-on-job-close also covers app termination and pipe-worker stalls.
        let _ = self.child.kill();
        let _ = self.child.try_wait();
    }
}

fn kind(context: COREWEBVIEW2_WEB_RESOURCE_CONTEXT) -> Option<&'static str> {
    match context {
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT => Some("Script"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET => Some("Stylesheet"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE => Some("Image"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH => Some("XmlHttpRequest"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT => Some("Font"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING => Some("Ping"),
        // Navigation, media, downloads, authentication submissions and unknown
        // contexts are not modified by this basic request-filtering adapter.
        _ => None,
    }
}

fn http_source(s: &str) -> bool {
    s.len() <= 32768 && (s.starts_with("https://") || s.starts_with("http://"))
        && !s.bytes().any(|b| b.is_ascii_control())
}

fn request_query(args: &ICoreWebView2WebResourceRequestedEventArgs) -> windows::core::Result<Option<Query>> {
    unsafe {
        let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
        args.ResourceContext(&mut context)?;
        let Some(kind) = kind(context) else { return Ok(None); };
        let request = args.Request()?;
        let mut method = PWSTR::null();
        request.Method(&mut method)?;
        let method = take_pwstr(method);
        if method != "GET" && method != "HEAD" { return Ok(None); }
        let mut uri = PWSTR::null();
        request.Uri(&mut uri)?;
        let url = take_pwstr(uri);
        if !http_source(&url) { return Ok(None); }
        let headers = request.Headers()?;
        let mut source = None;
        for name in ["Referer", "Origin"] {
            let mut value = PWSTR::null();
            if headers.GetHeader(&HSTRING::from(name), &mut value).is_ok() {
                let value = take_pwstr(value);
                if http_source(&value) { source = Some(value); break; }
            }
        }
        // Do not guess initiator context if WebView2 did not provide it.
        Ok(source.map(|source| Query { message_type: "match", id: 0, url, source, kind, method }))
    }
}

fn empty_response(env: &ICoreWebView2Environment, args: &ICoreWebView2WebResourceRequestedEventArgs, status: i32) -> windows::core::Result<()> {
    unsafe {
        let reason = if status == 403 { "Blocked by content filter" } else { "Content filter unavailable" };
        let response = env.CreateWebResourceResponse(None, status, &HSTRING::from(reason),
            &HSTRING::from("Content-Type: text/plain\r\nCache-Control: no-store\r\nContent-Length: 0\r\n"))?;
        args.SetResponse(&response)
    }
}

struct Pending {
    args: ICoreWebView2WebResourceRequestedEventArgs,
    deferral: Option<ICoreWebView2Deferral>,
    since: Instant,
}
impl Pending {
    fn finish(mut self, env: &ICoreWebView2Environment, status: Option<i32>) -> Result<(), String> {
        let response = status.map_or(Ok(()), |status| empty_response(env, &self.args, status));
        let done = self.deferral.take().map_or(Ok(()), |d| unsafe { d.Complete() });
        response.and(done).map_err(|_| "Could not complete the browser filter request.".into())
    }
}
impl Drop for Pending {
    fn drop(&mut self) {
        if let Some(d) = self.deferral.take() { let _ = unsafe { d.Complete() }; }
    }
}

#[derive(Default)]
struct State {
    ready: bool,
    failed: bool,
    next: u64,
    pending: HashMap<u64, Pending>,
    matched: usize,
    blocked: usize,
    slowest_ms: u128,
}

pub struct HostFilter {
    browser: ICoreWebView2,
    environment: ICoreWebView2Environment,
    token: i64,
    state: Rc<RefCell<State>>,
    worker: Worker,
    stop: Arc<AtomicBool>,
    started: Instant,
}

impl HostFilter {
    pub fn start(view: &WebView, assets: Assets, wake: impl Fn() + Clone + Send + 'static) -> Result<Self, String> {
        let started = Instant::now();
        let browser = view.webview();
        let environment = view.environment();
        let supported = browser.cast::<ICoreWebView2_22>().map_err(|_| "WebView2 request-source filtering is unavailable.")?;
        let worker = Worker::start(assets, wake.clone())?;
        let state = Rc::new(RefCell::new(State::default()));
        let requests = Rc::clone(&state);
        let env = environment.clone();
        let sender = worker.sender.clone();
        let notify = wake.clone();
        let mut token = 0i64;
        unsafe {
            // Avoid even raising native callbacks for main documents and media.
            for pattern in ["https://*", "http://*"] {
                for context in FILTER_CONTEXTS {
                    supported.AddWebResourceRequestedFilterWithRequestSourceKinds(&HSTRING::from(pattern),
                        context, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL)
                        .map_err(|_| "Could not attach the browser request filter.")?;
                }
            }
            browser.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()); };
                let mut query = match request_query(&args) {
                    Ok(Some(query)) => query,
                    Ok(None) => return Ok(()),
                    Err(_) => {
                        requests.borrow_mut().failed = true;
                        notify();
                        return empty_response(&env, &args, 503);
                    }
                };
                let id = {
                    let mut state = requests.borrow_mut();
                    if !state.ready || state.failed || state.pending.len() >= MAX_PENDING {
                        state.failed = true;
                        None
                    } else {
                        state.next += 1;
                        Some(state.next)
                    }
                };
                let Some(id) = id else {
                    notify();
                    return empty_response(&env, &args, 503);
                };
                let deferral = match args.GetDeferral() {
                    Ok(deferral) => deferral,
                    Err(_) => {
                        requests.borrow_mut().failed = true;
                        notify();
                        return empty_response(&env, &args, 503);
                    }
                };
                query.id = id;
                requests.borrow_mut().pending.insert(id, Pending { args, deferral: Some(deferral), since: Instant::now() });
                if sender.try_send(query).is_err() {
                    let pending = {
                        let mut state = requests.borrow_mut();
                        state.failed = true;
                        state.pending.remove(&id)
                    };
                    if let Some(pending) = pending { let _ = pending.finish(&env, Some(503)); }
                    notify();
                }
                Ok(())
            })), &mut token).map_err(|_| "Could not register the isolated request filter.")?;
        }
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = Arc::clone(&stop);
        let filter = Self { browser, environment, token, state, worker, stop, started };
        // One bounded-lifetime heartbeat handles deadlines even if the child
        // is stuck in a pipe read. Replies themselves wake the loop immediately.
        std::thread::Builder::new().name("tsugi-adguard-deadline".into()).spawn(move || {
            while !stopped.load(Ordering::Acquire) {
                std::thread::sleep(Duration::from_millis(100));
                if !stopped.load(Ordering::Acquire) { wake(); }
            }
        }).map_err(|_| "Could not start matcher deadline monitor.")?;
        Ok(filter)
    }

    pub fn poll(&mut self) -> Result<bool, String> {
        loop {
            match self.worker.replies.try_recv() {
                Ok(Reply::Ready { version, rules }) if version == VERSION && rules > 0 => {
                    let mut state = self.state.borrow_mut();
                    if state.ready { return Err("Duplicate matcher readiness.".into()); }
                    state.ready = true;
                    log::info!("AdGuard {VERSION} ready: {rules} rules in {} ms", self.started.elapsed().as_millis());
                }
                Ok(Reply::Decision { id, block }) => {
                    let pending = self.state.borrow_mut().pending.remove(&id).ok_or("Unexpected matcher response.")?;
                    let elapsed = pending.since.elapsed();
                    if elapsed >= MATCH_TIMEOUT {
                        let _ = pending.finish(&self.environment, Some(503));
                        return Err("Content filter response exceeded its deadline.".into());
                    }
                    {
                        let mut state = self.state.borrow_mut();
                        state.matched += 1;
                        if block { state.blocked += 1; }
                        state.slowest_ms = state.slowest_ms.max(elapsed.as_millis());
                    }
                    pending.finish(&self.environment, block.then_some(403))?;
                }
                Err(TryRecvError::Empty) => break,
                _ => return Err("The standalone AdGuard matcher stopped or returned an invalid response.".into()),
            }
        }
        let state = self.state.borrow();
        if state.failed { return Err("The embedded browser filter encountered an error or reached its request limit.".into()); }
        if !state.ready && self.started.elapsed() >= START_TIMEOUT {
            return Err("The standalone AdGuard matcher did not initialize in time.".into());
        }
        if state.pending.values().any(|p| p.since.elapsed() >= MATCH_TIMEOUT) {
            return Err("A browser filter request timed out.".into());
        }
        Ok(state.ready)
    }

    #[allow(dead_code)]
    pub fn metrics(&self) -> (usize, usize, u128) {
        let state = self.state.borrow();
        (state.matched, state.blocked, state.slowest_ms)
    }
}

impl Drop for HostFilter {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        let _ = unsafe { self.browser.remove_WebResourceRequested(self.token) };
        if let Ok(supported) = self.browser.cast::<ICoreWebView2_22>() {
            for pattern in ["https://*", "http://*"] {
                for context in FILTER_CONTEXTS {
                    let _ = unsafe { supported.RemoveWebResourceRequestedFilterWithRequestSourceKinds(
                        &HSTRING::from(pattern), context, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL) };
                }
            }
        }
        let pending = {
            let mut state = self.state.borrow_mut();
            state.ready = false;
            std::mem::take(&mut state.pending)
        };
        for (_, pending) in pending { let _ = pending.finish(&self.environment, Some(503)); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_supported_request_contexts_are_classified() {
        assert_eq!(kind(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH), Some("XmlHttpRequest"));
        assert_eq!(kind(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT), Some("Script"));
        assert_eq!(kind(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT), None);
        assert_eq!(kind(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA), None);
        assert!(!http_source("file:///C:/Windows"));
        assert!(!http_source("https://example.test/\n"));
        assert!(http_source("https://example.test/"));
    }

    #[test]
    fn reply_protocol_checks_prefix_and_bounds() {
        let mut input = std::io::Cursor::new(b"startup\nTSUGI_FILTER {\"type\":\"decision\",\"id\":1,\"block\":true}\n");
        assert!(matches!(read_reply(&mut input), Ok(Reply::Decision { id: 1, block: true })));
        assert!(read_reply(&mut std::io::Cursor::new(vec![b'x'; 9000])).is_err());
        assert!(read_reply(&mut std::io::Cursor::new(b"TSUGI_FILTER invalid\n")).is_err());
    }
}
