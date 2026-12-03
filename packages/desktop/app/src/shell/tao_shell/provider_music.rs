//! Experimental content-filtered provider surface inside the main Music workspace.
//! The ordinary visible website has a separate browser profile and no TSUGI bridge.
use std::path::PathBuf;
use aiostreams_desktop_core::bridge::{MusicProviderAction, MusicProviderFrame, Outbound};
use tao::{dpi::{PhysicalPosition, PhysicalSize}, event_loop::EventLoopProxy, window::Window};
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_13, ICoreWebView2Profile7};
use webview2_com::ProfileAddBrowserExtensionCompletedHandler;
use windows::core::{HSTRING, Interface};
use wry::{NewWindowResponse, Rect, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};
use crate::UserEvent;

const HOME: &str = "https://music.youtube.com/";
const FILTER_VERSION: &str = "2026.1127.1828";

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
    let path = std::env::current_exe().ok()?.parent()?.join("provider-filter").join("ubol");
    let manifest = std::fs::read(path.join("manifest.json")).ok()?;
    if manifest.len() > 1024 * 1024 { return None; }
    let value: serde_json::Value = serde_json::from_slice(&manifest).ok()?;
    if value["manifest_version"].as_u64() != Some(3)
        || value["author"].as_str() != Some("Raymond Hill")
        || value["version"].as_str() != Some(FILTER_VERSION) { return None; }
    Some(path)
}

pub(super) struct ProviderMusic {
    webview: WebView,
    _context: WebContext,
    pub request: String,
    frame: MusicProviderFrame,
    ready: bool,
    pending: Option<String>,
}

impl ProviderMusic {
    pub fn open(window: &Window, request: String, frame: Option<MusicProviderFrame>, scale: f64, proxy: EventLoopProxy<UserEvent>) -> Result<Self, &'static str> {
        let frame = frame.ok_or("The embedded player has no reserved space.")?;
        let bounds = frame_rect(frame, window.inner_size(), scale).ok_or("The embedded player does not fit the Music workspace.")?;
        let filter = filter_path().ok_or("The pinned browser content filter is not installed with this evaluation build.")?;
        // Never reuse the trusted shell's or the prior unfiltered evaluation's profile.
        let profile = dirs::data_local_dir().ok_or("Could not locate local application data.")?
            .join("Tsugi-Provider-Music").join("WebView2-Filtered");
        std::fs::create_dir_all(&profile).map_err(|_| "Could not create the isolated player profile.")?;
        let mut context = WebContext::new(Some(profile));
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(bounds)
            .with_focused(false)
            .with_devtools(false)
            .with_browser_extensions_enabled(true)
            .with_navigation_handler(|url| allowed_navigation(&url))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_url("about:blank")
            .build_as_child(window).map_err(|_| "Could not start the embedded player. Check WebView2 Runtime.")?;
        // The Wry directory loader discards async installation errors. Use the
        // actual completion result and enabled state before navigating anywhere.
        let browser = webview.webview().cast::<ICoreWebView2_13>().map_err(|_| "Browser extensions are unsupported by this WebView2 Runtime.")?;
        let profile = unsafe { browser.Profile() }.map_err(|_| "Could not obtain the isolated browser profile.")?
            .cast::<ICoreWebView2Profile7>().map_err(|_| "Browser extensions are unsupported by this WebView2 Runtime.")?;
        let session = request.clone();
        let handler = ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |result, extension| {
            let enabled = result.is_ok() && extension.is_some_and(|extension| {
                let mut enabled = Default::default();
                unsafe { extension.IsEnabled(&mut enabled) }.is_ok() && enabled.as_bool()
            });
            let _ = proxy.send_event(UserEvent::MusicProviderFilterReady(session.clone(), enabled));
            Ok(())
        }));
        let path = HSTRING::from(filter.as_os_str());
        unsafe { profile.AddBrowserExtension(&path, &handler) }.map_err(|_| "Could not install the packaged browser content filter.")?;
        Ok(Self { webview, _context: context, request, frame, ready: false, pending: None })
    }

    pub fn activate(&mut self, enabled: bool) -> Result<(), &'static str> {
        if !enabled { return Err("The browser content filter did not enable. No unfiltered session was opened."); }
        if self.ready { return Ok(()); }
        let url = self.pending.take().and_then(|id| track_url(&id)).unwrap_or_else(|| HOME.to_owned());
        self.webview.load_url(&url).map_err(|_| "Could not open YouTube Music in the embedded player.")?;
        self.ready = true;
        Ok(())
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

    pub fn focus(&self) { let _ = self.webview.focus(); }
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
