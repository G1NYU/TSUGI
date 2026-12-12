use tao::dpi::PhysicalSize;
use tao::window::Window;
use windows::Win32::Foundation::RECT;
use windows::Win32::UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos};
use wry::{WebView, WebViewExtWindows};

#[derive(Default)]
pub(super) struct WindowWebview {
    hidden_for_minimize: bool,
}

impl WindowWebview {
    pub(super) fn parent_moved(&self, webview: &WebView) {
        // Wry doesn't install its host-window resize/move subclass for child views.
        let _ = unsafe { webview.controller().NotifyParentWindowPositionChanged() };
    }

    pub(super) fn sync(&mut self, window: &Window, webview: &WebView) -> Option<PhysicalSize<u32>> {
        if window.is_minimized() {
            if !self.hidden_for_minimize {
                // A child WebView2 controller does not get the main window's minimize message.
                match webview.set_visible(false) {
                    Ok(()) => self.hidden_for_minimize = true,
                    Err(error) => log::warn!("could not hide minimized WebView2: {error}"),
                }
                if let Err(error) = unsafe { webview.controller().SetBounds(RECT::default()) } {
                    log::warn!("could not clear minimized WebView2 bounds: {error}");
                }
            }
            return None;
        }

        // A queued resize may describe the intermediate restored size, not the live client rect.
        let size = window.inner_size();
        if size.width == 0 || size.height == 0 {
            return None;
        }
        if let Err(error) = fit_webview(webview, size) {
            log::warn!("could not fit WebView2 to the main window: {error}");
        }
        if self.hidden_for_minimize {
            // Restore visibility only after applying the current geometry. Retry on the next
            // geometry or focus event if the controller does not accept the state yet.
            match webview.set_visible(true) {
                Ok(()) => self.hidden_for_minimize = false,
                Err(error) => log::warn!("could not restore WebView2 visibility: {error}"),
            }
        }
        Some(size)
    }
}

fn fit_webview(webview: &WebView, size: PhysicalSize<u32>) -> windows::core::Result<()> {
    let (width, height) = (size.width as i32, size.height as i32);
    unsafe {
        // The controller bounds are limited by its parent HWND. Resize Wry's child
        // synchronously *before* resizing the controller so it cannot retain the old
        // host extent in either direction of a maximize/restore or fullscreen transition.
        SetWindowPos(webview.hwnd(), None, 0, 0, width, height, SWP_NOACTIVATE | SWP_NOZORDER)?;
        webview.controller().SetBounds(RECT {
            left: 0,
            top: 0,
            right: width,
            bottom: height,
        })
    }
}
