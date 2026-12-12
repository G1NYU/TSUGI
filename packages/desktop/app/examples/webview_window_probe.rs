//! Windows-only fixture for the same child WebView2 layout used by TSUGI.
//! No user profile, network content, media providers, or installer.
#[cfg(windows)]
#[path = "../src/shell/tao_shell/webview_window.rs"]
mod webview_window;
#[cfg(windows)]
#[path = "../src/placement.rs"]
mod placement;

// Generated from tao_shell.rs by the Windows smoke job. Use the actual
// desktop fullscreen logic, not a reconstruction that can diverge from it.
#[cfg(windows)]
mod production {
    use tao::window::{Fullscreen, Window};
    include!("webview_window_fullscreen.generated.inc");
    pub(super) fn set(window: &Window, value: bool, remaximize: &mut bool) {
        set_fullscreen(window, Some(value), remaximize);
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("This probe requires Windows with WebView2.");
    std::process::exit(1);
}

#[cfg(windows)]
fn main() {
    use std::{fs, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
    use tao::{
        dpi::LogicalSize,
        event::{Event, WindowEvent},
        event_loop::{ControlFlow, EventLoopBuilder},
        platform::run_return::EventLoopExtRunReturn,
        platform::windows::{WindowBuilderExtWindows, WindowExtWindows},
        window::WindowBuilder,
    };
    use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, IsZoomed, PostMessageW, SC_RESTORE, WM_SYSCOMMAND};
    use wry::{WebContext, WebViewBuilder, WebViewExtWindows};

    #[derive(serde::Deserialize)]
    struct Measure { phase: usize, width: f64, height: f64, controls: bool }

    let profile = std::env::temp_dir().join(format!("tsugi-window-fixture-{}-{}",
        std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    fs::create_dir(&profile).expect("new fixture directory");
    let mut event_loop = EventLoopBuilder::<Measure>::with_user_event().build();
    let window = WindowBuilder::new().with_title("TSUGI window fixture")
        .with_visible(false).with_decorations(false).with_undecorated_shadow(true).with_inner_size(LogicalSize::new(700, 420))
        .build(&event_loop).expect("fixture parent window");
    let proxy = event_loop.create_proxy();
    let mut context = WebContext::new(Some(profile.clone()));
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        .with_transparent(true)
        .with_html(r#"<!doctype html><meta charset=utf-8><title>TSUGI window fixture</title>
            <style>body{margin:0;background:linear-gradient(120deg,#3464a0,#834f97);min-height:100vh}aside{position:fixed;right:8px;top:0;display:flex}
            button{width:44px;height:34px}</style><aside><button>Minimize</button><button>Restore</button><button>Close</button></aside>
            <script>window.measure=(phase)=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
              const controls=[...document.querySelectorAll('button')].every(b=>{
                const r=b.getBoundingClientRect();return b===document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
              });
              window.ipc.postMessage(JSON.stringify({phase,width:innerWidth*devicePixelRatio,height:innerHeight*devicePixelRatio,controls}));
            }));</script>"#)
        .with_ipc_handler(move |request| {
            if let Ok(value) = serde_json::from_str::<Measure>(request.body()) { let _ = proxy.send_event(value); }
        })
        .build_as_child(&window).expect("real child WebView2");
    let mut layout = webview_window::WindowWebview::attach(&window, &webview);
    let mut phase = 0;
    let mut remaximize = false;
    let restore_from_taskbar = || unsafe {
        PostMessageW(Some(HWND(window.hwnd() as _)), WM_SYSCOMMAND, WPARAM(SC_RESTORE as usize), LPARAM(0))
            .expect("post the Windows taskbar restore system command");
    };
    let phases = ["windowed", "maximize", "minimize maximized", "restore maximized via system command",
        "app fullscreen from maximized", "exit app fullscreen to maximized", "restore windowed",
        "minimize windowed", "restore windowed via system command", "app fullscreen from windowed", "exit app fullscreen to windowed"];
    let mut passed = false;
    let mut sample = None;
    let mut previous_extent = None;
    let mut painted_during_minimize = false;
    let mut began = Instant::now();
    let capture_dir = std::env::var_os("TSUGI_WINDOW_CAPTURE").map(std::path::PathBuf::from);
    let record_transition = |label: &str| {
        if let Some(dir) = &capture_dir {
            let epoch = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis();
            fs::write(dir.join("phase.txt"), format!("{epoch} {label}")).expect("write frame trace phase");
        }
    };
    let mut poll_at = Instant::now();
    let mut deadline = poll_at + Duration::from_secs(12);
    let mut settle_at = Some(poll_at);
    window.set_visible(true);

    event_loop.run_return(|event, _, flow| {
        *flow = ControlFlow::WaitUntil(poll_at);
        match event {
            Event::UserEvent(measure) if measure.phase == phase => sample = Some(measure),
            Event::WindowEvent { event: WindowEvent::Resized(_) | WindowEvent::Focused(true), .. } => {
                layout.sync(&window, &webview);
                settle_at = Some(Instant::now() + placement::SETTLE);
            }
            Event::WindowEvent { event: WindowEvent::Moved(_), .. } => {
                layout.parent_moved(&webview);
                settle_at = Some(Instant::now() + placement::SETTLE);
            }
            Event::MainEventsCleared if Instant::now() >= poll_at => {
                let now = Instant::now();
                if settle_at.is_some_and(|at| now >= at) {
                    settle_at = None;
                    layout.settle_minimize(&window, &webview);
                    layout.sync(&window, &webview);
                }
                let size = (!window.is_minimized()).then(|| window.inner_size());
                let controller = webview.controller();
                let mut visible = Default::default();
                let mut renderer = RECT::default();
                let mut child = RECT::default();
                unsafe {
                    controller.IsVisible(&mut visible).expect("controller visibility");
                    controller.Bounds(&mut renderer).expect("controller bounds");
                    GetClientRect(webview.hwnd(), &mut child).expect("WebView child client rect");
                }
                let minimized_phase = matches!(phase, 2 | 7);
                let zoomed = unsafe { IsZoomed(HWND(window.hwnd() as _)) }.as_bool();
                let matched = if minimized_phase {
                    if size.is_none() {
                        assert_eq!(previous_extent, Some((renderer.right, renderer.bottom)), "minimize must not clear the last rendered size");
                        if now.duration_since(began) < placement::SETTLE {
                            assert!(visible.as_bool(), "the WebView must remain visible for the native minimize animation");
                            painted_during_minimize = true;
                        }
                    }
                    size.is_none() && painted_during_minimize && !visible.as_bool()
                } else if let Some(size) = size {
                    let state = match phase {
                        1 | 3 | 5 => zoomed && window.is_maximized() && window.fullscreen().is_none(),
                        4 | 9 => !zoomed && window.fullscreen().is_some() && window.current_monitor().is_some_and(|m| m.size() == size),
                        _ => !zoomed && !window.is_maximized() && window.fullscreen().is_none(),
                    };
                    let dimensions = |r: RECT| (r.left, r.top, r.right - r.left, r.bottom - r.top);
                    let expected = (0, 0, size.width as i32, size.height as i32);
                    let matches_bounds = visible.as_bool() && dimensions(child) == expected && dimensions(renderer) == expected;
                    state && matches_bounds && sample.as_ref().is_some_and(|s| s.controls &&
                        (s.width - f64::from(size.width)).abs() <= 2. && (s.height - f64::from(size.height)).abs() <= 2.)
                } else { false };
                if matched && now.duration_since(began) >= Duration::from_millis(650) {
                    println!("PASS WebView2 {}: client={size:?}", phases[phase]);
                    if size.is_some() { previous_extent = Some((renderer.right, renderer.bottom)); }
                    sample = None;
                    painted_during_minimize = false;
                    phase += 1;
                    deadline = now + Duration::from_secs(12);
                    began = now;
                    record_transition(phases.get(phase).copied().unwrap_or("done"));
                    match phase {
                        1 | 6 => webview_window::toggle_maximize(&window).expect("native maximize/restore"),
                        2 | 7 => webview_window::minimize(&window).expect("native minimize"),
                        3 | 8 => restore_from_taskbar(),
                        4 | 9 => production::set(&window, true, &mut remaximize),
                        5 | 10 => production::set(&window, false, &mut remaximize),
                        _ => { passed = true; *flow = ControlFlow::Exit; return; }
                    }
                } else if now >= deadline {
                    eprintln!("Unsettled phase {}: window={size:?} child={child:?} controller={renderer:?}, visible={}, zoomed={zoomed}, maximized={}, fullscreen={}", phases[phase], visible.as_bool(), window.is_maximized(), window.fullscreen().is_some());
                    *flow = ControlFlow::Exit;
                    return;
                }
                if !matches!(phase, 2 | 7) { let _ = webview.evaluate_script(&format!("window.measure?.({phase});")); }
                poll_at = now + Duration::from_millis(30);
                *flow = ControlFlow::WaitUntil(poll_at);
            }
            _ => {}
        }
    });
    drop(webview);
    drop(context);
    let _ = fs::remove_dir_all(profile);
    if !passed { std::process::exit(1); }
}
