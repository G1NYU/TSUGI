//! CI-only check of the actual packaged AdGuard engine and native host adapter.
//! Only a synthetic localhost fixture is contacted. No provider traffic.
#[cfg(windows)]
#[path = "../src/shell/tao_shell/adguard_filter.rs"]
mod adguard_filter;

#[cfg(windows)]
fn run() -> Result<(), String> {
    use std::{io::{Read, Write}, net::TcpListener, path::PathBuf, sync::{Arc, atomic::{AtomicUsize, Ordering}}, time::{Duration, Instant}};
    use tao::{dpi::{LogicalSize, PhysicalPosition, PhysicalSize}, event::Event, event_loop::{ControlFlow, EventLoopBuilder}, platform::run_return::EventLoopExtRunReturn, window::WindowBuilder};
    use wry::{Rect, WebContext, WebViewBuilder};

    let mut args = std::env::args_os().skip(1);
    let runtime = PathBuf::from(args.next().ok_or("Expected bundled Deno path")?).canonicalize().map_err(|e| e.to_string())?;
    let worker = PathBuf::from(args.next().ok_or("Expected matcher bundle path")?).canonicalize().map_err(|e| e.to_string())?;
    let rules = PathBuf::from(args.next().ok_or("Expected pinned rules path")?).canonicalize().map_err(|e| e.to_string())?;
    let root = PathBuf::from(args.next().ok_or("Expected a fresh fixture directory")?);
    if args.next().is_some() || root.exists() { return Err("Expected four arguments and a fresh fixture directory".into()); }
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let server = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let fixture = format!("http://{}/", server.local_addr().map_err(|e| e.to_string())?);
    let blocked_hits = Arc::new(AtomicUsize::new(0));
    let excepted_hits = Arc::new(AtomicUsize::new(0));
    let hits = Arc::clone(&blocked_hits);
    let exceptions = Arc::clone(&excepted_hits);
    std::thread::spawn(move || {
        const PAGE: &str = r#"<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><body>Local request-filtering fixture<script>
        const read = async path => {
          try {
            const response = await fetch(path,{cache:'no-store',referrer:location.href,
              referrerPolicy:'unsafe-url',signal:AbortSignal.timeout(6000)});
            return String(response.status);
          } catch { return 'error'; }
        };
        Promise.all([read('/allowed.txt'),read('/blocked-fixture.txt'),read('/excepted-fixture.txt')])
          .then(r=>document.body.dataset.probe=r.join(':'));
        </script></body>"#;
        for stream in server.incoming() {
            let Ok(mut stream) = stream else { break; };
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
            let mut buffer = [0; 4096];
            let Ok(n) = stream.read(&mut buffer) else { continue; };
            let request = String::from_utf8_lossy(&buffer[..n]);
            let target = request.split_whitespace().nth(1).unwrap_or("");
            if target == "/blocked-fixture.txt" { hits.fetch_add(1, Ordering::SeqCst); }
            if target == "/excepted-fixture.txt" { exceptions.fetch_add(1, Ordering::SeqCst); }
            let (kind, body) = if target.starts_with("/?") || target == "/" { ("text/html", PAGE) } else { ("text/plain", "fixture") };
            let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        }
    });

    // Load the actual shipped general filter snapshot, plus three local test
    // rules. The production package never contains the fixture rules.
    let mut text = std::fs::read_to_string(rules).map_err(|e| e.to_string())?;
    text.push_str(&format!("\n|{fixture}blocked-fixture.txt|$xmlhttprequest\n|{fixture}excepted-fixture.txt|$xmlhttprequest\n@@|{fixture}excepted-fixture.txt|$xmlhttprequest\n"));
    let fixture_rules = root.join("fixture-rules.txt");
    std::fs::write(&fixture_rules, text).map_err(|e| e.to_string())?;
    let mut assets = Some(adguard_filter::Assets { runtime, worker, rules: fixture_rules, cache: root.join("matcher-cache") });
    println!("WebView2 runtime: {}", wry::webview_version().map_err(|e| e.to_string())?);
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum Phase { Baseline, Blank, Initializing, Filtered }
    #[derive(Debug)]
    enum ProbeEvent { Wake, Sample(Phase, String) }
    let mut event_loop = EventLoopBuilder::<ProbeEvent>::with_user_event().build();
    let window = WindowBuilder::new().with_title("TSUGI standalone content filter admission")
        .with_inner_size(LogicalSize::new(900.0, 620.0)).build(&event_loop).map_err(|e| e.to_string())?;
    let mut context = WebContext::new(Some(root.join("webview")));
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_devtools(false)
        .with_bounds(Rect { position: PhysicalPosition::new(24, 48).into(), size: PhysicalSize::new(800, 500).into() })
        .with_url(format!("{fixture}?baseline"))
        .build_as_child(&window).map_err(|e| format!("Child WebView2 initialization: {e}"))?;
    let proxy = event_loop.create_proxy();
    let mut filter: Option<adguard_filter::HostFilter> = None;
    let mut phase = Phase::Baseline;
    let mut pending = false;
    let mut next = Instant::now();
    let mut init_start = Instant::now();
    let deadline = Instant::now() + Duration::from_secs(65);
    let mut outcome = Err("Native content-filter admission did not finish".to_owned());
    event_loop.run_return(|event, _, flow| {
        if matches!(&event, Event::LoopDestroyed) { return; }
        let now = Instant::now();
        if now >= deadline {
            outcome = Err(format!("Timed out in {phase:?}; native filtering remains unverified"));
            *flow = ControlFlow::Exit;
            return;
        }
        let step = (|| -> Result<bool, String> {
            if let Some(host) = &mut filter {
                if host.poll()? && phase == Phase::Initializing {
                    println!("PASS: actual standalone engine initialized in {} ms", init_start.elapsed().as_millis());
                    view.load_url(&format!("{fixture}?filtered")).map_err(|e| e.to_string())?;
                    phase = Phase::Filtered;
                    pending = false;
                }
            }
            if let Event::UserEvent(ProbeEvent::Sample(sample_phase, raw)) = event {
                if sample_phase == phase {
                    pending = false;
                    let value = serde_json::from_str::<String>(&raw).unwrap_or_default();
                    match phase {
                        Phase::Baseline if value == "200:200:200" => {
                            if blocked_hits.load(Ordering::SeqCst) != 1 || excepted_hits.load(Ordering::SeqCst) != 1 {
                                return Err("Unexpected baseline fixture request counts".into());
                            }
                            println!("PASS: all fixture requests reached the server without a filter");
                            view.load_url("about:blank").map_err(|e| e.to_string())?;
                            phase = Phase::Blank;
                        }
                        Phase::Blank if value == "about:blank" => {
                            init_start = Instant::now();
                            let p = proxy.clone();
                            filter = Some(adguard_filter::HostFilter::start(&view, assets.take().ok_or("Missing fixture assets")?, move || {
                                let _ = p.send_event(ProbeEvent::Wake);
                            })?);
                            phase = Phase::Initializing;
                        }
                        Phase::Filtered if value == "200:403:200" => {
                            if blocked_hits.load(Ordering::SeqCst) != 1 || excepted_hits.load(Ordering::SeqCst) != 2 {
                                return Err("Blocked or allowlisted request reached the wrong destination".into());
                            }
                            let (matched, blocked, max_ms) = filter.as_ref().ok_or("Missing host filter")?.metrics();
                            if matched < 3 || blocked != 1 { return Err("Unexpected native matcher decision counts".into()); }
                            println!("PASS: real child WebView permits control and allowlisted requests, blocks exact synthetic request");
                            println!("Native matching: {matched} decisions, {blocked} blocked; maximum end-to-end decision delay {max_ms} ms");
                            return Ok(true);
                        }
                        Phase::Filtered if !value.is_empty() => {
                            return Err(format!("Actual fixture result {value}; expected 200:403:200"));
                        }
                        Phase::Baseline if !value.is_empty() => {
                            return Err(format!("Baseline fixture result {value}; expected 200:200:200"));
                        }
                        _ => {}
                    }
                }
            }
            if !pending && phase != Phase::Initializing && now >= next {
                let script = if phase == Phase::Blank { "location.href" } else { "document.body?.dataset.probe || ''" };
                let p = proxy.clone();
                let sampled = phase;
                view.evaluate_script_with_callback(script, move |raw| { let _ = p.send_event(ProbeEvent::Sample(sampled, raw)); })
                    .map_err(|e| format!("Read local fixture result: {e}"))?;
                pending = true;
                next = now + Duration::from_millis(100);
            }
            Ok(false)
        })();
        match step {
            Ok(true) => { outcome = Ok(()); *flow = ControlFlow::Exit; }
            Err(error) => { outcome = Err(error); *flow = ControlFlow::Exit; }
            Ok(false) => *flow = ControlFlow::WaitUntil(now + Duration::from_millis(100)),
        }
    });
    drop(filter);
    outcome
}

#[cfg(windows)]
fn main() {
    if let Err(error) = run() {
        eprintln!("FAIL: {error}");
        std::process::exit(1);
    }
}
#[cfg(not(windows))]
fn main() {
    eprintln!("Windows native filter admission only");
    std::process::exit(1);
}
