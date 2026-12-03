//! Opt-in provider-hosted Music window in the existing desktop event loop.
//! No TSUGI IPC, injected scripts, credential import, or media interception.
use std::path::PathBuf;
use aiostreams_desktop_core::bridge::{MusicProviderAction, Outbound};
use tao::{dpi::{LogicalSize, PhysicalSize}, event_loop::EventLoopWindowTarget, window::{Window, WindowBuilder}};
use tao::platform::windows::WindowBuilderExtWindows;
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder};
use crate::{UserEvent, platform};
use super::page_bounds;

const HOME: &str = "https://music.youtube.com/";

fn track_url(id: &str) -> Option<String> {
    (id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
        .then(|| format!("{HOME}watch?v={id}"))
}

fn allowed_navigation(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("https://") else { return false; };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    !value.bytes().any(|b| b.is_ascii_control() || b == b'\\' || b == b' ')
        && matches!(authority,
            "music.youtube.com" | "www.youtube.com" | "consent.youtube.com" | "consent.google.com" | "accounts.google.com" |
            "music.youtube.com:443" | "www.youtube.com:443" | "consent.youtube.com:443" | "consent.google.com:443" | "accounts.google.com:443")
}

pub(super) fn valid_command(request: &str, action: MusicProviderAction, video_id: Option<&str>) -> bool {
    !request.is_empty() && request.len() <= 64 && request.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') &&
        match action {
            MusicProviderAction::Select => video_id.is_some_and(|id| track_url(id).is_some()),
            _ => video_id.is_none(),
        }
}

fn profile_path() -> Option<PathBuf> {
    // Outside TSUGI's portable/managed backup directory, as in the earlier evaluation.
    Some(dirs::data_local_dir()?.join("Tsugi-Provider-Music").join("WebView2"))
}

pub(super) struct ProviderMusic {
    webview: WebView,
    _context: WebContext,
    pub window: Window,
    pub request: String,
}

impl ProviderMusic {
    pub fn open(target: &EventLoopWindowTarget<UserEvent>, request: String) -> Result<Self, &'static str> {
        let profile = profile_path().ok_or("Could not locate local application data.")?;
        std::fs::create_dir_all(&profile).map_err(|_| "Could not create the separate YouTube player profile.")?;
        let window = WindowBuilder::new()
            .with_title("Tsugi - YouTube Music")
            .with_window_icon(platform::window_icon())
            .with_taskbar_icon(platform::window_icon())
            .with_inner_size(LogicalSize::new(1200.0, 800.0))
            .with_min_inner_size(LogicalSize::new(640.0, 480.0))
            .with_minimizable(false)
            .with_visible(false)
            .build(target).map_err(|_| "Could not open the YouTube player window.")?;
        let mut context = WebContext::new(Some(profile));
        // Ordinary visible provider website, with no app bridge or native privileges.
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(page_bounds(window.inner_size()))
            .with_devtools(false)
            .with_navigation_handler(|url| allowed_navigation(&url))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_url(HOME)
            .build_as_child(&window).map_err(|_| "Could not start the YouTube player. Check WebView2 Runtime.")?;
        window.set_visible(true);
        Ok(Self { webview, _context: context, window, request })
    }

    pub fn select(&self, id: &str) -> Result<(), &'static str> {
        let url = track_url(id).ok_or("Invalid YouTube track.")?;
        self.webview.load_url(&url).map_err(|_| "Could not open the selected YouTube track.")?;
        self.focus();
        Ok(())
    }

    pub fn resize(&self, size: PhysicalSize<u32>) { let _ = self.webview.set_bounds(page_bounds(size)); }
    pub fn focus(&self) { self.window.set_focus(); let _ = self.webview.focus(); }
}

pub(super) fn close(slot: &mut Option<ProviderMusic>, error: Option<String>, emit: &impl Fn(Outbound)) {
    if let Some(view) = slot.take() {
        let request = view.request.clone();
        drop(view); // Destroy the actual browser, never leave a hidden player.
        emit(Outbound::MusicProviderState { request, open: false, error });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_admit_only_exact_public_ids_and_session_keys() {
        use MusicProviderAction::*;
        assert!(valid_command("player-123", Open, None));
        assert!(valid_command("player-123", Focus, None));
        assert!(valid_command("player-123", Close, None));
        assert!(valid_command("player-123", Select, Some("AbCdEf_12-3")));
        assert_eq!(track_url("AbCdEf_12-3").as_deref(), Some("https://music.youtube.com/watch?v=AbCdEf_12-3"));
        for bad in ["", "short", "abcdefghijkl", "abcdefghij/", "abcdefghij?", "https://example.test/", "abcdefghijé"] {
            assert!(!valid_command("player-123", Select, Some(bad)));
        }
        assert!(!valid_command("player-123", Select, None));
        assert!(!valid_command("player-123", Open, Some("AbCdEf_12-3")));
        for bad in ["", "token/path", "a b", "a\nb"] { assert!(!valid_command(bad, Open, None)); }
        assert!(!valid_command(&"a".repeat(65), Open, None));
    }

    #[test]
    fn provider_navigation_has_no_application_or_arbitrary_origin() {
        for good in [HOME, "https://music.youtube.com/watch?v=AbCdEf_12-3", "https://www.youtube.com/", "https://accounts.google.com/", "https://consent.google.com/"] {
            assert!(allowed_navigation(good));
        }
        for bad in ["", "http://music.youtube.com/", "file:///C:/Windows/", "javascript:alert(1)", "https://music.youtube.com.evil.test/", "https://music.youtube.com@evil.test/", "https://music.youtube.com:444/", "https://music.youtube.com\\@evil.test/", "https://music.youtube.com/\n", "https://music.youtube.com%2e/", "http://aiostreams.localhost/", "tsugi://open"] {
            assert!(!allowed_navigation(bad));
        }
    }
}
