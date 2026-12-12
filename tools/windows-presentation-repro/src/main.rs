//! Test-only: compare two WebView2 presentation paths on the same borderless shell.
#![cfg(windows)]
#![windows_subsystem = "windows"]
use std::{env, fs, path::{Path, PathBuf}, sync::mpsc, thread, time::{Duration, SystemTime, UNIX_EPOCH}};
use tao::{
    dpi::PhysicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::{run_return::EventLoopExtRunReturn, windows::{WindowBuilderExtWindows, WindowExtWindows}},
    window::{WindowBuilder, Window},
};
use webview2_com::{
    CreateCoreWebView2CompositionControllerCompletedHandler,
    CreateCoreWebView2ControllerCompletedHandler, CreateCoreWebView2EnvironmentCompletedHandler,
    WebMessageReceivedEventHandler, take_pwstr,
    Microsoft::Web::WebView2::Win32::*,
};
use windows::{
    Win32::{
        Foundation::{E_FAIL, E_POINTER, HWND, LPARAM, RECT, WPARAM},
        Graphics::{DirectComposition::{DCompositionCreateDevice, IDCompositionDevice, IDCompositionTarget, IDCompositionVisual}, Dxgi::IDXGIDevice},
        System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED},
        UI::WindowsAndMessaging::*,
    },
    core::{HSTRING, IUnknown, Interface, PCWSTR, PWSTR, w},
};

const HTML: &str = r###"<!doctype html><meta charset=utf-8><title>Native presentation fixture</title><style>
html,body{width:100%;height:100%;margin:0;color:white;background:#323d51;font:20px system-ui}
main{width:100%;height:100%;background:radial-gradient(circle at 75% 22%, #d39471 0 11%, transparent 11.5%),linear-gradient(170deg,#2c476a,#252c37)}
header{display:flex;justify-content:space-between;padding:15px 20px;font-weight:800}
.caption{background:#365c8f;padding:5px 12px;color:#fff;letter-spacing:7px}
h1{font-size:clamp(36px,6vw,105px);margin:14vh 7vw 0}
.witness{position:fixed;right:5px;bottom:5px;background:#1af0ae;width:36px;height:36px}
</style><main><header><span>Presentation fixture</span><span class=caption>− □ ×</span></header>
<h1>Window transitions</h1><p style='margin-left:7vw'>A local frame probe, not the TSUGI app</p><div class=witness></div></main><script>window.addEventListener('load',()=>requestAnimationFrame(()=>requestAnimationFrame(()=>window.chrome.webview.postMessage('presentation-ready'))));</script>"###;

#[derive(Clone, Copy)]
enum Action { Ready, Maximize, Minimize, Taskbar, Restore, Done }

struct Visual {
    device: IDCompositionDevice,
    _target: IDCompositionTarget,
    _root: IDCompositionVisual,
    _controller: ICoreWebView2CompositionController,
}

fn anyhow<T, E: std::error::Error + 'static>(r:Result<T,E>) -> Result<T,Box<dyn std::error::Error>> {
    r.map_err(Into::into)
}

fn environment(profile: &Path) -> Result<ICoreWebView2Environment,Box<dyn std::error::Error>> {
    let (tx, rx) = mpsc::channel();
    let folder = HSTRING::from(profile.as_os_str());
    CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &folder, None, &handler)
                .map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |result, value| {
            result?;
            let _ = tx.send(value);
            Ok(())
        }),
    )?;
    Ok(rx.recv()?.ok_or_else(|| windows::core::Error::from(E_POINTER))?)
}

fn standard(env: ICoreWebView2Environment, hwnd: HWND) -> Result<ICoreWebView2Controller,Box<dyn std::error::Error>> {
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            env.CreateCoreWebView2Controller(hwnd, &handler).map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |result, value| { result?; let _ = tx.send(value); Ok(()) }),
    )?;
    Ok(rx.recv()?.ok_or_else(|| windows::core::Error::from(E_POINTER))?)
}

fn composition(env: ICoreWebView2Environment, hwnd: HWND) -> Result<(ICoreWebView2Controller,Visual),Box<dyn std::error::Error>> {
    let (tx, rx) = mpsc::channel();
    let env = env.cast::<ICoreWebView2Environment3>()?;
    CreateCoreWebView2CompositionControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            env.CreateCoreWebView2CompositionController(hwnd, &handler).map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |result, value| { result?; let _ = tx.send(value); Ok(()) }),
    )?;
    let controller = rx.recv()?.ok_or_else(|| windows::core::Error::from(E_POINTER))?;
    unsafe {
        let device: IDCompositionDevice = DCompositionCreateDevice(None::<&IDXGIDevice>)?;
        let target = device.CreateTargetForHwnd(hwnd, true)?;
        let root = device.CreateVisual()?;
        target.SetRoot(&root)?;
        controller.SetRootVisualTarget(&root.cast::<IUnknown>()?)?;
        device.Commit()?;
        Ok((controller.cast()?, Visual { device, _target:target,_root:root,_controller:controller }))
    }
}

fn resize(root: HWND, child: HWND, ctl: &ICoreWebView2Controller, visual: Option<&Visual>) -> windows::core::Result<()> {
    unsafe {
        if IsIconic(root).as_bool() { return Ok(()); }
        let mut size = RECT::default();
        GetClientRect(root,&mut size)?;
        SetWindowPos(child, None, 0, 0, size.right, size.bottom, SWP_NOZORDER | SWP_NOACTIVATE)?;
        ctl.SetBounds(size)?;
        ctl.NotifyParentWindowPositionChanged()?;
        if let Some(tree) = visual { tree.device.Commit()?; }
    }
    Ok(())
}

fn epoch_ms() -> u128 { SystemTime::now().duration_since(UNIX_EPOCH).expect("system clock after epoch").as_millis() }

fn window_command(window: &Window, a: Action) -> windows::core::Result<()> {
    let hwnd=HWND(window.hwnd() as _);
    unsafe {
        match a {
            Action::Maximize => PostMessageW(Some(hwnd),WM_SYSCOMMAND,WPARAM(SC_MAXIMIZE as usize),LPARAM(0)),
            Action::Minimize => PostMessageW(Some(hwnd),WM_SYSCOMMAND,WPARAM(SC_MINIMIZE as usize),LPARAM(0)),
            Action::Taskbar => {
                if !IsIconic(hwnd).as_bool() { return Err(E_FAIL.into()); }
                ShowWindowAsync(hwnd,SW_RESTORE).ok()
            },
            Action::Restore => PostMessageW(Some(hwnd),WM_SYSCOMMAND,WPARAM(SC_RESTORE as usize),LPARAM(0)),
            _ => Ok(()),
        }
    }
}

fn main() -> Result<(),Box<dyn std::error::Error>> {
    let mut args=env::args_os().skip(1);
    let mode=args.next().ok_or("expected standard or composition")?;
    if mode!="standard" && mode!="composition" { return Err("unsupported capture mode".into()); }
    let out=PathBuf::from(args.next().ok_or("expected isolated fixture output directory")?);
    fs::create_dir_all(&out)?;
    unsafe { CoInitializeEx(None,COINIT_APARTMENTTHREADED).ok()?; }
    let mut event = EventLoopBuilder::<Action>::with_user_event().build();
    let window = WindowBuilder::new().with_title("TSUGI presentation repro")
        .with_visible(false).with_decorations(false).with_undecorated_shadow(true)
        .with_inner_size(PhysicalSize::new(1090,738)).build(&event)?;
    let parent=HWND(window.hwnd() as _);
    let child=unsafe { CreateWindowExW(WINDOW_EX_STYLE(0),w!("STATIC"),PCWSTR::null(),
        WS_VISIBLE | WS_CHILD | WS_CLIPCHILDREN,0,0,1090,738,Some(parent),None,None,None)? };
    let env=environment(&out.join("private-webview-profile"))?;
    let (controller,visual)=if mode=="composition" {
        let (controller,tree)=composition(env,child)?; (controller,Some(tree))
    } else { (standard(env,child)?,None) };
    let view=unsafe {
        controller.cast::<ICoreWebView2Controller2>()?.SetDefaultBackgroundColor(
            COREWEBVIEW2_COLOR { A:0, R:0, G:0, B:0 },
        )?;
        controller.CoreWebView2()?
    };
    let proxy=event.create_proxy();
    let handler=WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
        if let Some(args)=args {
            let mut s=PWSTR::null();
            unsafe { args.TryGetWebMessageAsString(&mut s)?; }
            if take_pwstr(s)=="presentation-ready" { let _=proxy.send_event(Action::Ready); }
        }
        Ok(())
    }));
    unsafe {
        let mut token=0;
        view.add_WebMessageReceived(&handler, &mut token)?;
    }
    window.set_visible(true);
    unsafe {
        controller.SetIsVisible(true)?;
        let _ = BringWindowToTop(parent);
        let _ = SetForegroundWindow(parent);
    }
    resize(parent,child,&controller,visual.as_ref())?;
    unsafe { view.NavigateToString(&HSTRING::from(HTML))?; }
    let mut started=false;
    let mut index=0usize;
    let mut passed=false;
    let proc_proxy=event.create_proxy();
    event.run_return(|e,_,flow| {
        *flow=ControlFlow::Wait;
        match e {
            Event::UserEvent(Action::Ready) if !started => {
                started=true;
                fs::write(out.join("ready.txt"), "painted fixture page").expect("write fixture readiness");
                let tx=proc_proxy.clone();
                thread::spawn(move || {
                    for _ in 0..6 {
                        for a in [Action::Maximize, Action::Minimize, Action::Taskbar, Action::Restore] {
                            thread::sleep(Duration::from_millis(1150));
                            if tx.send_event(a).is_err(){return;}
                        }
                    }
                    thread::sleep(Duration::from_millis(1150));
                    let _=tx.send_event(Action::Done);
                });
            }
            Event::UserEvent(Action::Ready) => {}
            Event::UserEvent(Action::Done) => { passed=true; *flow=ControlFlow::Exit; }
            Event::UserEvent(a) => {
                index+=1;
                let label=match a { Action::Maximize=>"maximize", Action::Minimize=>"minimize", Action::Taskbar=>"taskbar", Action::Restore=>"restore", _=>unreachable!() };
                fs::write(out.join("phase.txt"),format!("{} {:02}-{}",epoch_ms(),index,label)).expect("write fixture phase");
                if let Err(e)=window_command(&window,a) { eprintln!("could not dispatch fixture caption action: {e}"); *flow=ControlFlow::Exit; }
            }
            Event::WindowEvent {event:WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::Focused(true),..} => {
                if let Err(e)=resize(parent,child,&controller,visual.as_ref()) { eprintln!("fixture resize failed: {e}"); *flow=ControlFlow::Exit; }
            }
            Event::WindowEvent {event:WindowEvent::CloseRequested,..} => *flow=ControlFlow::Exit,
            _=>{}
        }
    });
    let _=unsafe { controller.Close() };
    if !passed { return Err("presentation probe stopped before all transitions".into()); }
    anyhow(fs::write(out.join("done.txt"), "pass"))
}
