//! The upstream manual source viewer in a standalone window. It does not get
//! the app IPC bridge, our restricted web protocols, or the main browser profile.
use std::{path::PathBuf, rc::Rc};

use aiostreams_desktop_core::read_runtime::SourceWebview;
use tao::{
    dpi::{LogicalSize, PhysicalSize}, event_loop::EventLoopWindowTarget,
    platform::windows::WindowBuilderExtWindows, window::{Window, WindowBuilder},
};
use webview2_com::{Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET}, WebResourceRequestedEventHandler, take_pwstr};
use windows::core::{PCWSTR, PWSTR, w};
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewExtWindows};

use super::page_bounds;
use crate::{UserEvent, platform};

pub(super) struct ReaderSourceWindow {
    webview: WebView,
    _context: WebContext,
    pub window: Window,
}

impl ReaderSourceWindow {
    pub fn open(target: &EventLoopWindowTarget<UserEvent>, viewer: SourceWebview, profile: PathBuf) -> Result<Self, ()> {
        let window = WindowBuilder::new()
            .with_title(format!("Tsugi • {} • Source WebView", viewer.name))
            .with_inner_size(LogicalSize::new(970.0, 740.0))
            .with_min_inner_size(LogicalSize::new(430.0, 320.0))
            .with_window_icon(platform::window_icon())
            .with_taskbar_icon(platform::window_icon())
            .with_visible(false)
            .build(target).map_err(|_| ())?;
        let mut context = WebContext::new(Some(profile));
        let viewer = Rc::new(viewer);
        let policy = viewer.clone();
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(page_bounds(window.inner_size()))
            .with_incognito(true)
            .with_devtools(false)
            .with_download_started_handler(|_, _| false)
            .with_navigation_handler(move |url| policy.permits_navigation(&url))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .build_as_child(&window).map_err(|_| ())?;
        let endpoints = [viewer.internal_request_url(false), viewer.internal_request_url(true)];
        let authenticate = viewer.clone();
        install_viewer_authorization(&webview, &endpoints, move |uri| authenticate.authorization_for(uri).map(str::to_owned))?;
        webview.load_url(viewer.url()).map_err(|_| ())?;
        window.set_visible(true);
        window.set_focus();
        let _ = webview.focus();
        Ok(Self { webview, _context: context, window })
    }

    pub fn resize(&self, size: PhysicalSize<u32>) {
        let _ = self.webview.set_bounds(page_bounds(size));
    }
}


fn install_viewer_authorization(webview: &WebView, endpoints: &[String; 2],
    authorization: impl Fn(&str) -> Option<String> + 'static) -> Result<(), ()> {
    unsafe {
        let native = webview.webview();
        // The pinned server returns 404 rather than a standard HTTP 401
        // challenge. Supply a credential only for the two private routes.
        for (endpoint, context) in [(&endpoints[0], COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT),
            (&endpoints[1], COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET)] {
            let endpoint: Vec<u16> = endpoint.encode_utf16().chain([0]).collect();
            native.AddWebResourceRequestedFilter(PCWSTR(endpoint.as_ptr()), context).map_err(|_| ())?;
        }
        let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()); };
            let request = args.Request()?;
            let mut uri = PWSTR::null();
            request.Uri(&mut uri)?;
            let uri = take_pwstr(uri);
            if let Some(header) = authorization(&uri) {
                let header: Vec<u16> = header.encode_utf16().chain([0]).collect();
                request.Headers()?.SetHeader(w!("Authorization"), PCWSTR(header.as_ptr()))?;
            }
            Ok(())
        }));
        let mut token = 0;
        native.add_WebResourceRequested(&handler, &mut token).map_err(|_| ())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{BufRead, BufReader, Read, Write}, net::TcpListener, sync::mpsc, time::{Duration, Instant}};
    use tao::{event::Event, event_loop::{ControlFlow, EventLoopBuilder},
        platform::{run_return::EventLoopExtRunReturn, windows::EventLoopBuilderExtWindows}};

    #[test]
    #[ignore = "requires an interactive Windows runner with WebView2"]
    fn reader_viewer_sends_auth_only_to_its_document_and_socket() {
        const ROUTE: &str = "/api/v1/webview";
        const HEADER: &str = "Basic Zml4dHVyZTphZG1pdHRlZA==";
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = socket.local_addr().unwrap();
        let (send, receive) = mpsc::channel();
        socket.set_nonblocking(true).unwrap();
        std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(22);
            while Instant::now() < deadline {
                let Ok((mut stream, _)) = socket.accept() else { std::thread::sleep(Duration::from_millis(10)); continue; };
                let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
                let mut lines = BufReader::new((&mut stream).take(16_384)).lines();
                let Some(Ok(first)) = lines.next() else { continue; };
                let path = first.split_whitespace().nth(1).unwrap_or_default();
                let mut authorization = false;
                let mut websocket = false;
                for line in lines.map_while(Result::ok).take_while(|line| !line.is_empty()) {
                    let Some((key,value)) = line.split_once(':') else { continue; };
                    if key.eq_ignore_ascii_case("authorization") { authorization = value.trim() == HEADER; }
                    if key.eq_ignore_ascii_case("upgrade") { websocket = value.trim().eq_ignore_ascii_case("websocket"); }
                }
                let kind = match (path, websocket) { (ROUTE, false) => "document", (ROUTE, true) => "websocket", ("/unused", _) => "unrelated", _ => "other" };
                let _ = send.send((kind, authorization));
                let body = if (path, websocket) == (ROUTE, false) {
                    "<!doctype html><meta charset=utf-8><title>Reader scope fixture</title><script>fetch('/unused');new WebSocket(location.origin.replace(/^http/,'ws') + location.pathname);</script>"
                } else { "" };
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/html\r\nContent-Length: {}\r\n\r\n{}", body.len(), body);
            }
        });
        let mut loop_ = EventLoopBuilder::<UserEvent>::with_user_event().with_any_thread(true).build();
        let window = WindowBuilder::new().with_title("TSUGI Reader WebView fixture")
            .with_inner_size(LogicalSize::new(480.0, 360.0)).build(&loop_).unwrap();
        let webview = WebViewBuilder::new().with_incognito(true).build_as_child(&window).unwrap();
        let endpoints = [format!("http://{address}{ROUTE}"), format!("ws://{address}{ROUTE}")];
        let allow = endpoints.clone();
        install_viewer_authorization(&webview, &endpoints, move |uri| allow.iter().any(|endpoint| endpoint == uri).then(|| HEADER.to_owned())).unwrap();
        webview.load_url(&endpoints[0]).unwrap();
        let deadline = Instant::now() + Duration::from_secs(15);
        let mut requests = std::collections::BTreeMap::new();
        loop_.run_return(|event, _, flow| {
            if let Event::MainEventsCleared = event {
                requests.extend(receive.try_iter().filter(|(kind, _)| *kind != "other"));
                *flow = if requests.len() >= 3 || Instant::now() > deadline { ControlFlow::Exit } else { ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(70)) };
            }
        });
        assert_eq!(requests.get("document"), Some(&true), "native WebView2 document request must carry only its local credential");
        assert_eq!(requests.get("websocket"), Some(&true), "native WebView2 socket upgrade needs the same locally scoped credential");
        assert_eq!(requests.get("unrelated"), Some(&false), "unrelated local route must not gain the viewer credential");
    }
}
