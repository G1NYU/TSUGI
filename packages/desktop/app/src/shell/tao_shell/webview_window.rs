use std::cell::Cell;
use std::time::{Duration, Instant};

use tao::dpi::PhysicalSize;
use tao::platform::windows::WindowExtWindows;
use tao::window::Window;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClientRect, IsIconic, IsZoomed, PostMessageW, SC_MAXIMIZE, SC_MINIMIZE, SC_RESTORE, SWP_NOACTIVATE,
    NCCALCSIZE_PARAMS, SetWindowPos, SIZE_MINIMIZED, SWP_NOCOPYBITS, SWP_NOSIZE, SWP_NOZORDER,
    WINDOWPOS, WM_NCCALCSIZE, WM_NCDESTROY, WM_SIZE, WM_SYSCOMMAND, WM_WINDOWPOSCHANGING,
    WVR_REDRAW,
};
use wry::{WebView, WebViewExtWindows};

#[derive(Default)]
pub(super) struct WindowWebview {
    hidden_for_minimize: bool,
    _native_resize: Option<NativeResize>,
}

const NATIVE_RESIZE_SUBCLASS: usize = 0x5453_5756;
// Bound the redraw policy to the caption sequence, not ordinary live resizing.
// This is an expiration time, not a wait or redraw timer.
const CAPTION_REDRAW_WINDOW: Duration = Duration::from_millis(650);


struct NativeResize {
    // The box keeps the subclass reference stable when WindowWebview moves into Tao's event loop.
    state: Box<NativeResizeState>,
}

struct NativeResizeState {
    parent: Cell<HWND>,
    child: HWND,
    controller: ICoreWebView2Controller,
    resizing: Cell<bool>,
    caption_until: Cell<Option<Instant>>,
    minimized: Cell<bool>,
    probe: Option<NoCopyProbe>,
}

#[derive(Clone, Copy)]
enum NoCopyProbe {
    PositionOnly,
    PositionAndClient,
}

impl NoCopyProbe {
    fn from_env() -> Option<Self> {
        match std::env::var("TSUGI_TEST_NATIVE_WINDOW_COPY").as_deref().ok()? {
            "no-copy" => Some(Self::PositionOnly),
            "no-copy-redraw" => Some(Self::PositionAndClient),
            _ => None,
        }
    }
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
                caption_until: Cell::new(None),
                minimized: Cell::new(false),
                probe: NoCopyProbe::from_env(),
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
    if let Some(probe) = state.probe {
        if msg == WM_SYSCOMMAND
            && matches!((wparam.0 & 0xfff0) as u32, SC_MAXIMIZE | SC_RESTORE | SC_MINIMIZE)
        {
            state.caption_until.set(Some(Instant::now() + CAPTION_REDRAW_WINDOW));
        } else if msg == WM_SIZE {
            state.minimized.set(wparam.0 == SIZE_MINIMIZED as usize);
        } else if msg == WM_WINDOWPOSCHANGING && lparam.0 != 0
            && needs_caption_redraw(state.caption_until.get(), state.minimized.get(), Instant::now())
        {
            // Let Tao and Win32 compute the position and constraints, then
            // ask Win32 not to copy the old client bits into the new rectangle.
            let result = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
            let pos = unsafe { &mut *(lparam.0 as *mut WINDOWPOS) };
            if pos.flags.0 & SWP_NOSIZE.0 == 0 && pos.flags.0 & SWP_NOCOPYBITS.0 == 0 {
                pos.flags.0 |= SWP_NOCOPYBITS.0;
                log::info!("window pre-position no-copy probe: {}x{}", pos.cx, pos.cy);
            }
            return result;
        } else if msg == WM_NCCALCSIZE && wparam.0 != 0 && lparam.0 != 0
            && matches!(probe, NoCopyProbe::PositionAndClient)
            && needs_caption_redraw(state.caption_until.get(), state.minimized.get(), Instant::now())
        {
            let params = lparam.0 as *const NCCALCSIZE_PARAMS;
            let prior = unsafe { (*params).rgrc[2] };
            let result = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
            let next = unsafe { (*params).rgrc[0] };
            return caption_resize_result(result, prior, next);
        }
    }

    if msg == WM_NCDESTROY {
        state.parent.set(HWND::default());
        unsafe { RemoveWindowSubclass(hwnd, Some(native_resize_proc), id) };
    } else if msg == WM_SIZE
        && wparam.0 != SIZE_MINIMIZED as usize
        && !unsafe { IsIconic(hwnd) }.as_bool()
        && !state.resizing.replace(true)
    {
        // Size the child in the native message, before Tao delivers its buffered event.
        // In the interim DWM may otherwise animate a larger parent with the old child extent.
        let mut client = RECT::default();
        if unsafe { GetClientRect(hwnd, &mut client) }.is_ok()
            && client.right > 0 && client.bottom > 0
            && let Err(error) = fit_webview(state.child, &state.controller, client)
        {
            log::warn!("could not fit WebView2 during native resize: {error}");
        }
        state.resizing.set(false);
    }
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

fn needs_caption_redraw(until: Option<Instant>, minimized: bool, now: Instant) -> bool {
    minimized || until.is_some_and(|end| now <= end)
}

fn caption_resize_result(result: LRESULT, prior: RECT, next: RECT) -> LRESULT {
    let extent = |r: RECT| (r.right - r.left, r.bottom - r.top);
    if result.0 == 0 && extent(prior) != extent(next) {
        LRESULT(WVR_REDRAW as isize)
    } else {
        result
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caption_redraw_applies_only_during_a_caption_change_or_taskbar_restore() {
        let now = Instant::now();
        let end = now + CAPTION_REDRAW_WINDOW;
        assert!(!needs_caption_redraw(None, false, now));
        assert!(needs_caption_redraw(Some(end), false, now));
        assert!(!needs_caption_redraw(Some(end), false, end + Duration::from_millis(1)));
        assert!(needs_caption_redraw(None, true, now));
    }

    #[test]
    fn caption_redraw_keeps_nondefault_results_and_ignores_moves() {
        let prior = RECT { left: 10, top: 20, right: 1100, bottom: 758 };
        let moved = RECT { left: 20, top: 35, right: 1110, bottom: 773 };
        let maximized = RECT { left: 0, top: 0, right: 1920, bottom: 1032 };
        assert_eq!(caption_resize_result(LRESULT(0), prior, maximized).0, WVR_REDRAW as isize);
        assert_eq!(caption_resize_result(LRESULT(0), maximized, prior).0, WVR_REDRAW as isize);
        assert_eq!(caption_resize_result(LRESULT(0), prior, moved).0, 0);
        let nondefault = LRESULT(1024);
        assert_eq!(caption_resize_result(nondefault, prior, maximized).0, nondefault.0);
    }
}
