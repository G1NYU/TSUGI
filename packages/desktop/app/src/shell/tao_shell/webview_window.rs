use std::cell::Cell;

use tao::dpi::PhysicalSize;
use tao::platform::windows::WindowExtWindows;
use tao::window::Window;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Controller3,
};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClientRect, IsIconic, IsZoomed, PostMessageW, SC_MAXIMIZE, SC_MINIMIZE, SC_RESTORE, SWP_NOACTIVATE,
    SWP_NOZORDER, SetWindowPos, SIZE_MINIMIZED, WM_NCDESTROY, WM_SIZE, WM_SYSCOMMAND,
};
use windows::core::Interface;
use wry::{WebView, WebViewExtWindows};

#[derive(Default)]
pub(super) struct WindowWebview {
    hidden_for_minimize: bool,
    _native_resize: Option<NativeResize>,
}

const NATIVE_RESIZE_SUBCLASS: usize = 0x5453_5756;

struct NativeResize {
    // The box keeps the subclass reference stable when WindowWebview moves into Tao's event loop.
    state: Box<NativeResizeState>,
}

struct NativeResizeState {
    parent: Cell<HWND>,
    child: HWND,
    controller: ICoreWebView2Controller,
    resizing: Cell<bool>,
    probe_repaint: bool,
    was_maximized: Cell<bool>,
    was_minimized: Cell<bool>,
    repaint_after_show: Cell<bool>,
}

impl NativeResize {
    fn attach(window: &Window, webview: &WebView) -> Option<Self> {
        let parent = HWND(window.hwnd() as _);
        let hook = Self {
            state: Box::new(NativeResizeState {
                parent: Cell::new(parent),
                child: webview.hwnd(),
                controller: webview.controller(),
                resizing: Cell::new(false),
                probe_repaint: std::env::var_os("TSUGI_TEST_WINDOW_RASTER_REFRESH")
                    .is_some_and(|value| value == "1"),
                was_maximized: Cell::new(window.is_maximized()),
                was_minimized: Cell::new(false),
                repaint_after_show: Cell::new(false),
            }),
        };
        let data = (&*hook.state as *const NativeResizeState) as usize;
        if !unsafe { SetWindowSubclass(parent, Some(native_resize_proc), NATIVE_RESIZE_SUBCLASS, data) }.as_bool() {
            log::warn!("could not attach the native WebView2 resize hook");
            return None;
        }
        Some(hook)
    }
}

impl Drop for NativeResize {
    fn drop(&mut self) {
        let hwnd = self.state.parent.get();
        if !hwnd.0.is_null() {
            unsafe { RemoveWindowSubclass(hwnd, Some(native_resize_proc), NATIVE_RESIZE_SUBCLASS) };
        }
    }
}

unsafe extern "system" fn native_resize_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    // Only the owning UI thread calls this subclass, and Drop removes it before freeing state.
    let state = unsafe { &*(data as *const NativeResizeState) };
    if msg == WM_NCDESTROY {
        state.parent.set(HWND::default());
        unsafe { RemoveWindowSubclass(hwnd, Some(native_resize_proc), id) };
    } else if msg == WM_SIZE {
        if wparam.0 == SIZE_MINIMIZED as usize || unsafe { IsIconic(hwnd) }.as_bool() {
            state.was_minimized.set(true);
        } else if !state.resizing.replace(true) {
            // Set the native child and controller size before Tao's queued event.
            let maximized = unsafe { IsZoomed(hwnd) }.as_bool();
            let changed_caption_state = state.was_maximized.replace(maximized) != maximized;
            let restoring_from_taskbar = state.was_minimized.replace(false);
            let mut client = RECT::default();
            if unsafe { GetClientRect(hwnd, &mut client) }.is_ok()
                && client.right > 0 && client.bottom > 0
            {
                match fit_webview(state.child, &state.controller, client) {
                    Err(error) => log::warn!("could not fit WebView2 during native resize: {error}"),
                    Ok(()) if state.probe_repaint && restoring_from_taskbar => {
                        // Wait until sync has restored controller visibility.
                        state.repaint_after_show.set(true);
                    }
                    Ok(()) if state.probe_repaint && changed_caption_state => {
                        probe_raster_refresh(&state.controller, "caption");
                    }
                    Ok(()) => {}
                }
            }
            state.resizing.set(false);
        }
    }
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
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
    pub(super) fn attach(window: &Window, webview: &WebView) -> Self {
        Self {
            hidden_for_minimize: false,
            _native_resize: NativeResize::attach(window, webview),
        }
    }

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
        let bounds = RECT {
            left: 0,
            top: 0,
            right: size.width as i32,
            bottom: size.height as i32,
        };
        if let Err(error) = fit_webview(webview.hwnd(), &webview.controller(), bounds) {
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
        if !self.hidden_for_minimize
            && let Some(native) = &self._native_resize
            && native.state.repaint_after_show.replace(false)
        {
            probe_raster_refresh(&native.state.controller, "taskbar");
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

// Isolated candidate: ask the WebView to invalidate its raster surface
// without changing the app's window bounds, settled DPI, or Windows animation.
fn probe_raster_refresh(controller: &ICoreWebView2Controller, transition: &str) {
    let result = (|| -> windows::core::Result<()> {
        let view = controller.cast::<ICoreWebView2Controller3>()?;
        let mut original = 0.0;
        unsafe {
            view.RasterizationScale(&mut original)?;
            if original.is_finite() && original > 0.0 {
                view.SetRasterizationScale(original + 0.00001)?;
                if let Err(error) = view.SetRasterizationScale(original) {
                    // Immediately retry a failed restoration; never hold an
                    // artificial scale after the resize callback returns.
                    view.SetRasterizationScale(original).map_err(|_| error)?;
                }
            }
        }
        Ok(())
    })();
    match result {
        Ok(()) => log::info!("window raster refresh probe: {transition}"),
        Err(error) => log::warn!("window raster refresh probe failed ({transition}): {error}"),
    }
}

fn fit_webview(
    child: HWND,
    controller: &ICoreWebView2Controller,
    expected: RECT,
) -> windows::core::Result<()> {
    unsafe {
        // The controller bounds are limited by its parent HWND. Resize Wry's child
        // synchronously *before* resizing the controller so it cannot retain the old
        // host extent in either direction of a maximize/restore or fullscreen transition.
        let mut current = RECT::default();
        GetClientRect(child, &mut current)?;
        if current != expected {
            SetWindowPos(child, None, 0, 0, expected.right, expected.bottom, SWP_NOACTIVATE | SWP_NOZORDER)?;
        }
        controller.Bounds(&mut current)?;
        if current != expected {
            controller.SetBounds(expected)?;
        }
        Ok(())
    }
}
