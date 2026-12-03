//! CI-only check of the actual extension in a child WebView2 and an ephemeral profile.
//! No provider traffic or changes to installed browser policies.
#[cfg(windows)]
#[path = "../src/shell/tao_shell/full_ubo.rs"]
mod full_ubo;

#[cfg(windows)]
fn run() -> Result<(), String> {
    use std::{io::{Read, Write}, net::TcpListener, path::PathBuf, sync::{Arc, atomic::{AtomicUsize, Ordering}}, time::{Duration, Instant}};
    use tao::{dpi::{LogicalSize, PhysicalPosition, PhysicalSize}, event::Event, event_loop::{ControlFlow, EventLoopBuilder}, platform::run_return::EventLoopExtRunReturn, window::WindowBuilder};
    use wry::{Rect, WebContext, WebViewBuilder, WebViewBuilderExtWindows};

    let mut args = std::env::args_os().skip(1);
    let extension = PathBuf::from(args.next().ok_or("Expected unpacked official extension directory")?).canonicalize().map_err(|e| e.to_string())?;
    let profile = PathBuf::from(args.next().ok_or("Expected a fresh isolated profile directory")?);
    if args.next().is_some() || profile.exists() { return Err("Expected two arguments and a fresh profile".into()); }
    if !full_ubo::valid_manifest(&std::fs::read(extension.join("manifest.json")).map_err(|e| e.to_string())?) {
        return Err("Not the full pinned upstream MV2 extension".into());
    }
    println!("WebView2 runtime: {}; full uBlock: {}", wry::webview_version().map_err(|e| e.to_string())?, full_ubo::VERSION);
    std::fs::create_dir_all(&profile).map_err(|e| e.to_string())?;
    let server = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let fixture = format!("http://{}/", server.local_addr().map_err(|e| e.to_string())?);
    let blocked_hits = Arc::new(AtomicUsize::new(0));
    let hits = Arc::clone(&blocked_hits);
    std::thread::spawn(move || {
        const PAGE: &str = r#"<!doctype html><body>Local filter fixture<script>
        const read = async path => {
          try { return (await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(5000)})).ok ? 'allowed' : 'error'; }
          catch { return 'blocked'; }
        };
        Promise.all([read('/allowed.txt'),read('/blocked-fixture.txt')]).then(r=>document.body.dataset.probe=r.join(':'));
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
            let (kind, body) = if target.starts_with("/?") || target == "/" { ("text/html", PAGE) } else { ("text/plain", "fixture") };
            let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        }
    });
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum Phase { Baseline, Installing, Dashboard, Configuring, Filtered }
    #[derive(Debug)]
    enum ProbeEvent { Installed(Result<String, String>), Sample(Phase, String) }
    let mut event_loop = EventLoopBuilder::<ProbeEvent>::with_user_event().build();
    let window = WindowBuilder::new().with_title("TSUGI full extension admission").with_inner_size(LogicalSize::new(900.0, 620.0)).build(&event_loop).map_err(|e| e.to_string())?;
    let mut context = WebContext::new(Some(profile));
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_browser_extensions_enabled(true)
        .with_devtools(false)
        .with_on_page_load_handler(|event, url| {
            // Only synthetic fixture and the extension's own dashboard are used.
            let phase = match event {
                wry::PageLoadEvent::Started => "started",
                wry::PageLoadEvent::Finished => "finished",
            };
            println!("CI fixture page load {phase}: {}", url.split('?').next().unwrap_or(""));
        })
        .with_bounds(Rect { position: PhysicalPosition::new(24, 48).into(), size: PhysicalSize::new(800, 500).into() })
        .with_url(format!("{fixture}?baseline"))
        .build_as_child(&window).map_err(|e| format!("Child WebView2 initialization: {e}"))?;
    let proxy = event_loop.create_proxy();
    let mut phase = Phase::Baseline;
    let mut pending = false;
    let mut dashboard = String::new();
    let mut last_dashboard_sample = String::new();
    let mut dashboard_callbacks = 0u32;
    let mut next = Instant::now();
    let deadline = Instant::now() + Duration::from_secs(100);
    let mut outcome = Err("Runtime admission did not finish".to_owned());
    event_loop.run_return(|event, _, flow| {
        if matches!(&event, Event::LoopDestroyed) { return; }
        let now = Instant::now();
        if now >= deadline {
            outcome = Err(format!("Timed out in {phase:?}; full extension admission unverified; dashboard callbacks={dashboard_callbacks}; outstanding callback={pending}; last dashboard state={last_dashboard_sample}"));
            *flow = ControlFlow::Exit;
            return;
        }
        let step = (|| -> Result<bool, String> {
            match event {
                Event::UserEvent(ProbeEvent::Installed(result)) if phase == Phase::Installing => {
                    dashboard = result?;
                    println!("PASS: full extension installed and enabled; keeping CI dashboard visible to exclude hidden-view throttling");
                    view.set_visible(true).map_err(|e| format!("Show CI extension dashboard: {e}"))?;
                    view.load_url(&dashboard).map_err(|e| format!("Opening full extension dashboard: {e}"))?;
                    phase = Phase::Dashboard;
                    pending = false;
                }
                Event::UserEvent(ProbeEvent::Sample(sample_phase, raw)) if sample_phase == phase => {
                    pending = false;
                    let value = serde_json::from_str::<String>(&raw).unwrap_or_default();
                    let dashboard_ready = if phase == Phase::Dashboard {
                        dashboard_callbacks += 1;
                        if raw != last_dashboard_sample {
                            println!("Dashboard state: {raw}");
                            last_dashboard_sample = raw.clone();
                        }
                        serde_json::from_str::<serde_json::Value>(&raw).ok()
                            .is_some_and(|state| state["ready"].as_bool() == Some(true))
                    } else { false };
                    match phase {
                        Phase::Baseline if value == "allowed:allowed" => {
                            if blocked_hits.load(Ordering::SeqCst) != 1 { return Err("Unexpected baseline request count".into()); }
                            println!("PASS: both fixture requests work before installation");
                            phase = Phase::Installing;
                            let p = proxy.clone();
                            full_ubo::install(&view, &extension, move |result| { let _ = p.send_event(ProbeEvent::Installed(result)); })?;
                        }
                        Phase::Dashboard if dashboard_ready => {
                            println!("PASS: upstream dashboard reports background filtering engine ready");
                            let rule = serde_json::to_string(&format!("|{fixture}blocked-fixture.txt|$xhr\n")).map_err(|e| e.to_string())?;
                            let expected = serde_json::to_string(&dashboard).map_err(|e| e.to_string())?;
                            let script = format!(r#"(() => {{
                              if (location.href.split('#')[0] !== {expected}) return;
                              document.documentElement.dataset.tsugiProbe='pending';
                              (async () => {{
                                const r=await vAPI.messaging.send('dashboard',{{what:'writeUserFilters',content:{rule},enabled:true,trusted:false}});
                                if(!r || r.error) throw Error('Filter settings rejected');
                                await vAPI.messaging.send('dashboard',{{what:'reloadAllFilters'}});
                                document.documentElement.dataset.tsugiProbe='configured';
                              }})().catch(()=>document.documentElement.dataset.tsugiProbe='error');
                            }})()"#);
                            view.evaluate_script(&script).map_err(|e| format!("Configure local test rule: {e}"))?;
                            phase = Phase::Configuring;
                        }
                        Phase::Configuring if value == "error" => return Err("Full extension's own filter configuration failed".into()),
                        Phase::Configuring if value == "configured" => {
                            view.load_url(&format!("{fixture}?filtered")).map_err(|e| e.to_string())?;
                            view.set_visible(true).map_err(|e| e.to_string())?;
                            phase = Phase::Filtered;
                        }
                        Phase::Filtered if value == "allowed:blocked" => {
                            if blocked_hits.load(Ordering::SeqCst) != 1 { return Err("Blocked request reached the local server".into()); }
                            println!("PASS: same child WebView permits control request and blocks exact synthetic request");
                            return Ok(true);
                        }
                        Phase::Filtered if value == "allowed:allowed" => return Err("Full extension enabled but did not block the configured fixture request".into()),
                        _ => {}
                    }
                }
                _ => {}
            }
            if !pending && phase != Phase::Installing && now >= next {
                let dashboard_script = format!(r#"(() => {{
                    const read = (f) => {{ try {{ return f(); }} catch (_) {{ return 'unavailable'; }} }};
                    return {{
                        protocol: location.protocol,
                        path: location.pathname,
                        documentReady: document.readyState,
                        visibility: document.visibilityState,
                        dashboardPresent: !!document.querySelector('#dashboard-nav'),
                        notReady: !!document.body?.classList.contains('notReady'),
                        manifestVersion: read(() => window.chrome?.runtime?.getManifest?.()?.manifest_version ?? null),
                        backgroundPage: read(() => typeof window.chrome?.extension?.getBackgroundPage === 'function'
                            ? !!window.chrome.extension.getBackgroundPage() : 'api absent'),
                        webRequestApi: read(() => typeof window.chrome?.webRequest?.onBeforeRequest?.addListener),
                        messaging: read(() => typeof window.vAPI?.messaging?.send),
                        ready: read(() => {ready})
                    }};
                }})()"#, ready=full_ubo::READY_JS);
                let script = match phase {
                    Phase::Baseline | Phase::Filtered => "document.body?.dataset.probe || ''",
                    Phase::Dashboard => dashboard_script.as_str(),
                    Phase::Configuring => "document.documentElement?.dataset.tsugiProbe || ''",
                    Phase::Installing => unreachable!(),
                };
                let p = proxy.clone();
                let sampled = phase;
                view.evaluate_script_with_callback(script, move |raw| { let _ = p.send_event(ProbeEvent::Sample(sampled, raw)); })
                    .map_err(|e| format!("Read local admission state: {e}"))?;
                pending = true;
                next = now + Duration::from_millis(250);
            }
            Ok(false)
        })();
        match step {
            Ok(true) => { outcome = Ok(()); *flow = ControlFlow::Exit; }
            Err(error) => { outcome = Err(error); *flow = ControlFlow::Exit; }
            Ok(false) => *flow = ControlFlow::WaitUntil(now + Duration::from_millis(250)),
        }
    });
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
    eprintln!("Windows runtime admission only");
    std::process::exit(1);
}
