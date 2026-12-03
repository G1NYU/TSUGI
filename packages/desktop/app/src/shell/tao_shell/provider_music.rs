//! Experimental content-filtered provider surface inside the main Music workspace.
//! The ordinary visible website has a separate browser profile and no TSUGI bridge.
use std::{cell::RefCell, path::PathBuf, rc::Rc, sync::{Arc, atomic::{AtomicBool, Ordering}}, time::Duration};
use aiostreams_desktop_core::bridge::{MusicProviderAction, MusicProviderFrame, Outbound};
use tao::{dpi::{PhysicalPosition, PhysicalSize}, event_loop::EventLoopProxy, window::Window};
use wry::{NewWindowResponse, Rect, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows};
use crate::UserEvent;

const HOME: &str = "https://music.youtube.com/";
#[path = "full_ubo.rs"]
mod full_ubo;

fn track_url(id: &str) -> Option<String> {
    (id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
        .then(|| format!("{HOME}watch?v={id}"))
}

fn allowed_navigation(value: &str) -> bool {
    if value == "about:blank" { return true; }
    let Some(rest) = value.strip_prefix("https://") else { return false; };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    !value.bytes().any(|b| b.is_ascii_control() || b == b'\\' || b == b' ')
        && matches!(authority,
            "music.youtube.com" | "www.youtube.com" | "consent.youtube.com" | "consent.google.com" | "accounts.google.com" |
            "music.youtube.com:443" | "www.youtube.com:443" | "consent.youtube.com:443" | "consent.google.com:443" | "accounts.google.com:443")
}

pub(super) fn valid_command(request: &str, action: MusicProviderAction, video_id: Option<&str>, frame: Option<MusicProviderFrame>) -> bool {
    !request.is_empty() && request.len() <= 64 && request.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') &&
        match action {
            MusicProviderAction::Open | MusicProviderAction::Layout => video_id.is_none() && frame.is_some_and(MusicProviderFrame::valid),
            MusicProviderAction::Select => frame.is_none() && video_id.is_some_and(|id| track_url(id).is_some()),
            _ => video_id.is_none() && frame.is_none(),
        }
}

fn frame_rect(frame: MusicProviderFrame, size: PhysicalSize<u32>, scale: f64) -> Option<Rect> {
    if !frame.valid() || !scale.is_finite() || !(0.25..=8.0).contains(&scale) { return None; }
    let x = (frame.x * scale).round();
    let y = (frame.y * scale).round();
    let right = ((frame.x + frame.width) * scale).round();
    let bottom = ((frame.y + frame.height) * scale).round();
    if right > size.width as f64 + 1.0 || bottom > size.height as f64 + 1.0
        || x >= size.width as f64 || y >= size.height as f64 { return None; }
    let width = right.min(size.width as f64) - x;
    let height = bottom.min(size.height as f64) - y;
    if width < 1.0 || height < 1.0 { return None; }
    Some(Rect {
        position: PhysicalPosition::new(x as i32, y as i32).into(),
        size: PhysicalSize::new(width as u32, height as u32).into(),
    })
}

fn filter_path() -> Option<PathBuf> {
    // Only the separately packaged, pinned extension beside the executable.
    // No renderer-controlled path, network download or browser-profile import.
    let path = std::env::current_exe().ok()?.parent()?.join("provider-filter").join("ubo");
    let manifest = std::fs::read(path.join("manifest.json")).ok()?;
    (full_ubo::valid_manifest(&manifest) && path.join("dashboard.html").is_file()).then_some(path)
}

pub(super) struct ProviderMusic {
    webview: WebView,
    _context: WebContext,
    pub request: String,
    frame: MusicProviderFrame,
    ready: bool,
    pending: Option<String>,
    dashboard: Rc<RefCell<Option<String>>>,
    probe_pending: bool,
    stop_probe: Arc<AtomicBool>,
}

impl ProviderMusic {
    pub fn open(window: &Window, request: String, frame: Option<MusicProviderFrame>, scale: f64, proxy: EventLoopProxy<UserEvent>) -> Result<Self, &'static str> {
        let frame = frame.ok_or("The embedded player has no reserved space.")?;
        let bounds = frame_rect(frame, window.inner_size(), scale).ok_or("The embedded player does not fit the Music workspace.")?;
        let filter = filter_path().ok_or("The pinned browser content filter is not installed with this evaluation build.")?;
        // Never reuse the trusted shell's or the prior unfiltered evaluation's profile.
        let profile = dirs::data_local_dir().ok_or("Could not locate local application data.")?
            .join("Tsugi-Provider-Music").join("WebView2-Full-uBO");
        std::fs::create_dir_all(&profile).map_err(|_| "Could not create the isolated player profile.")?;
        let mut context = WebContext::new(Some(profile));
        let dashboard = Rc::new(RefCell::new(None::<String>));
        let allowed_dashboard = Rc::clone(&dashboard);
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(bounds)
            .with_focused(false)
            .with_visible(false)
            .with_devtools(false)
            .with_browser_extensions_enabled(true)
            .with_navigation_handler(move |url| allowed_navigation(&url)
                || allowed_dashboard.borrow().as_ref().is_some_and(|expected| url.split('#').next() == Some(expected.as_str())))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_url("about:blank")
            .build_as_child(window).map_err(|_| "Could not start the embedded player. Check WebView2 Runtime.")?;
        let session = request.clone();
        full_ubo::install(&webview, &filter, move |result| {
            let _ = proxy.send_event(UserEvent::MusicProviderFilterInstalled(session, result));
        }).map_err(|error| {
            log::warn!("Full uBlock Origin: {error}");
            "Could not install full uBlock Origin in this WebView2 Runtime."
        })?;
        Ok(Self { webview, _context: context, request, frame, ready: false, pending: None,
            dashboard, probe_pending: false, stop_probe: Arc::new(AtomicBool::new(false)) })
    }

    pub fn begin_probe(&mut self, result: Result<String, String>, proxy: EventLoopProxy<UserEvent>) -> Result<(), String> {
        let dashboard = result?;
        if self.ready || self.dashboard.borrow().is_some() { return Ok(()); }
        *self.dashboard.borrow_mut() = Some(dashboard.clone());
        self.webview.load_url(&dashboard).map_err(|e| format!("Opening full uBlock Origin dashboard: {e}"))?;
        let stop = Arc::clone(&self.stop_probe);
        let request = self.request.clone();
        std::thread::Builder::new().name("tsugi-full-ubo-ready".into()).spawn(move || {
            for _ in 0..120 {
                if stop.load(Ordering::Acquire) { return; }
                if proxy.send_event(UserEvent::MusicProviderFilterProbe(request.clone(), false)).is_err() { return; }
                std::thread::sleep(Duration::from_millis(250));
            }
            if !stop.load(Ordering::Acquire) {
                let _ = proxy.send_event(UserEvent::MusicProviderFilterProbe(request, true));
            }
        }).map_err(|e| format!("Starting extension readiness check: {e}"))?;
        Ok(())
    }

    pub fn probe_ready(&mut self, expired: bool, proxy: EventLoopProxy<UserEvent>) -> Result<(), &'static str> {
        if self.ready { return Ok(()); }
        if expired { return Err("Full uBlock Origin did not become ready. No unfiltered session was opened."); }
        if self.probe_pending { return Ok(()); }
        let expected = self.dashboard.borrow().clone();
        let Some(expected) = expected else { return Ok(()); };
        if !self.webview.url().is_ok_and(|url| url.split('#').next() == Some(expected.as_str())) { return Ok(()); }
        let request = self.request.clone();
        self.webview.evaluate_script_with_callback(full_ubo::READY_JS, move |value| {
            let _ = proxy.send_event(UserEvent::MusicProviderFilterReady(request.clone(), value == "true"));
        }).map_err(|_| "Could not verify full uBlock Origin readiness.")?;
        self.probe_pending = true;
        Ok(())
    }

    pub fn activate(&mut self, ready: bool) -> Result<bool, &'static str> {
        self.probe_pending = false;
        if self.ready || !ready || self.dashboard.borrow().is_none() { return Ok(false); }
        self.stop_probe.store(true, Ordering::Release);
        *self.dashboard.borrow_mut() = None;
        let url = self.pending.take().and_then(|id| track_url(&id)).unwrap_or_else(|| HOME.to_owned());
        self.webview.load_url(&url).map_err(|_| "Could not open YouTube Music in the embedded player.")?;
        self.webview.set_visible(true).map_err(|_| "Could not display the embedded player.")?;
        self.ready = true;
        Ok(true)
    }

    pub fn select(&mut self, id: &str) -> Result<(), &'static str> {
        let url = track_url(id).ok_or("Invalid YouTube track.")?;
        if !self.ready {
            self.pending = Some(id.to_owned());
            return Ok(());
        }
        self.webview.load_url(&url).map_err(|_| "Could not open the selected YouTube track.")
    }

    pub fn layout(&mut self, frame: Option<MusicProviderFrame>, size: PhysicalSize<u32>, scale: f64) -> Result<(), &'static str> {
        let frame = frame.ok_or("The embedded player has no reserved space.")?;
        let bounds = frame_rect(frame, size, scale).ok_or("The embedded player does not fit the Music workspace.")?;
        self.webview.set_bounds(bounds).map_err(|_| "Could not resize the embedded player.")?;
        self.frame = frame;
        Ok(())
    }

    pub fn fits(&self, size: PhysicalSize<u32>, scale: f64) -> bool {
        frame_rect(self.frame, size, scale).is_some()
    }

    pub fn focus(&self) { if self.ready { let _ = self.webview.focus(); } }
}

impl Drop for ProviderMusic {
    fn drop(&mut self) { self.stop_probe.store(true, Ordering::Release); }
}

pub(super) fn close(slot: &mut Option<ProviderMusic>, error: Option<String>, emit: &impl Fn(Outbound)) {
    if let Some(view) = slot.take() {
        let request = view.request.clone();
        drop(view);
        emit(Outbound::MusicProviderState { request, open: false, error });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame() -> MusicProviderFrame {
        MusicProviderFrame { x: 420.0, y: 80.0, width: 400.0, height: 480.0 }
    }

    #[test]
    fn commands_admit_only_exact_public_ids_and_session_keys() {
        use MusicProviderAction::*;
        assert!(valid_command("player-123", Open, None, Some(frame())));
        assert!(valid_command("player-123", Layout, None, Some(frame())));
        assert!(valid_command("player-123", Focus, None, None));
        assert!(valid_command("player-123", Close, None, None));
        assert!(valid_command("player-123", Select, Some("AbCdEf_12-3"), None));
        assert_eq!(track_url("AbCdEf_12-3").as_deref(), Some("https://music.youtube.com/watch?v=AbCdEf_12-3"));
        for bad in ["", "short", "abcdefghijkl", "abcdefghij/", "abcdefghij?", "https://example.test/", "abcdefghijé"] {
            assert!(!valid_command("player-123", Select, Some(bad), None));
        }
        assert!(!valid_command("player-123", Select, None, None));
        assert!(!valid_command("player-123", Select, Some("AbCdEf_12-3"), Some(frame())));
        assert!(!valid_command("player-123", Open, None, None));
        assert!(!valid_command("player-123", Layout, Some("AbCdEf_12-3"), Some(frame())));
        for bad in ["", "token/path", "a b", "a\nb"] { assert!(!valid_command(bad, Open, None, Some(frame()))); }
        assert!(!valid_command(&"a".repeat(65), Open, None, Some(frame())));
    }

    #[test]
    fn provider_rectangle_is_bounded_and_dpi_aware() {
        let f = frame();
        assert!(frame_rect(f, PhysicalSize::new(1200, 900), 1.0).is_some());
        assert!(frame_rect(f, PhysicalSize::new(1800, 1350), 1.5).is_some());
        assert!(frame_rect(f, PhysicalSize::new(800, 900), 1.0).is_none());
        assert!(frame_rect(f, PhysicalSize::new(1200, 540), 1.0).is_none());
        assert!(frame_rect(f, PhysicalSize::new(1200, 900), f64::NAN).is_none());
        assert!(!MusicProviderFrame { x: -1.0, ..f }.valid());
        assert!(!MusicProviderFrame { width: 0.0, ..f }.valid());
        assert!(!MusicProviderFrame { height: f64::INFINITY, ..f }.valid());
    }

    #[test]
    fn provider_navigation_has_no_application_or_arbitrary_origin() {
        for good in [HOME, "about:blank", "https://music.youtube.com/watch?v=AbCdEf_12-3", "https://www.youtube.com/", "https://accounts.google.com/", "https://consent.google.com/"] {
            assert!(allowed_navigation(good));
        }
        for bad in ["", "http://music.youtube.com/", "file:///C:/Windows/", "javascript:alert(1)", "https://music.youtube.com.evil.test/", "https://music.youtube.com@evil.test/", "https://music.youtube.com:444/", "https://music.youtube.com\\@evil.test/", "https://music.youtube.com/\n", "https://music.youtube.com%2e/", "http://aiostreams.localhost/", "tsugi://open"] {
            assert!(!allowed_navigation(bad));
        }
    }
}
