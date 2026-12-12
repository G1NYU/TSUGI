use tao::dpi::PhysicalSize;
use tao::platform::windows::WindowExtWindows;
use tao::window::Window;
use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClientRect, IsZoomed, PostMessageW, SC_MAXIMIZE, SC_MINIMIZE, SC_RESTORE, SWP_NOACTIVATE,
    SWP_NOZORDER, SetWindowPos, WM_SYSCOMMAND,
};
use wry::{WebView, WebViewExtWindows};

#[derive(Default)]
pub(super) struct WindowWebview {
    hidden_for_minimize: bool,
}

pub(super) fn minimize(window: &Window) -> windows::core::Result<()> {
    system_command(HWND(window.hwnd() as _), SC_MINIMIZE)
}

pub(super) fn toggle_maximize(window: &Window) -> windows::core::Result<()> {
    let hwnd = HWND(window.hwnd() as _);
    let command = if unsafe { IsZoomed(hwnd) }.as_bool() { SC_RESTORE } else { SC_MAXIMIZE };
    system_command(hwnd, command)
}

fn system_command(hwnd: HWND, command: u32) -> windows::core::Result<()> {
    // Let Windows animate the standard caption command. Tao's programmatic
    // maximize also reapplies the frame styles after ShowWindow.
    unsafe { PostMessageW(Some(hwnd), WM_SYSCOMMAND, WPARAM(command as usize), LPARAM(0)) }
}

impl WindowWebview {
    pub(super) fn parent_moved(&self, webview: &WebView) {
        // Wry doesn't install its host-window resize/move subclass for child views.
        let _ = unsafe { webview.controller().NotifyParentWindowPositionChanged() };
    }

    pub(super) fn sync(&mut self, window: &Window, webview: &WebView) -> Option<PhysicalSize<u32>> {
        if window.is_minimized() {
            // DWM still needs the old WebView surface for the shrinking frame.
            // A minimized parent has no useful new content size.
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
            match unsafe { webview.controller().SetIsVisible(true) } {
                Ok(()) => self.hidden_for_minimize = false,
                Err(error) => log::warn!("could not restore WebView2 visibility: {error}"),
            }
        }
        Some(size)
    }

    pub(super) fn settle_minimize(&mut self, window: &Window, webview: &WebView) {
        if window.is_minimized() && !self.hidden_for_minimize {
            // The native transition has had the window-settle interval. Throttle
            // rendering without hiding the child HWND or erasing its last bounds.
            match unsafe { webview.controller().SetIsVisible(false) } {
                Ok(()) => self.hidden_for_minimize = true,
                Err(error) => log::warn!("could not throttle minimized WebView2: {error}"),
            }
        }
    }
}

fn fit_webview(webview: &WebView, size: PhysicalSize<u32>) -> windows::core::Result<()> {
    let (width, height) = (size.width as i32, size.height as i32);
    unsafe {
        // The controller bounds are limited by its parent HWND. Resize Wry's child
        // synchronously *before* resizing the controller so it cannot retain the old
        // host extent in either direction of a maximize/restore or fullscreen transition.
        let expected = RECT {
            left: 0,
            top: 0,
            right: width,
            bottom: height,
        };
        let mut current = RECT::default();
        GetClientRect(webview.hwnd(), &mut current)?;
        if current != expected {
            SetWindowPos(webview.hwnd(), None, 0, 0, width, height, SWP_NOACTIVATE | SWP_NOZORDER)?;
        }
        let controller = webview.controller();
        controller.Bounds(&mut current)?;
        if current != expected {
            controller.SetBounds(expected)?;
        }
        Ok(())
    }
}
