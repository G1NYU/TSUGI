//! Preserve the painted Movies & TV catalogue frame while the Windows compositor
//! changes the host extent. Neither the catalogue nor the player is reloaded.
#[path = "window_frame_guard/surface.rs"]
mod surface;

use std::cell::{Cell, RefCell};
use std::io::Cursor;
use std::rc::Rc;
use std::time::{Duration, Instant};

use webview2_com::CapturePreviewCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, ICoreWebView2Controller,
    ICoreWebView2Controller3,
};
use windows::Win32::Foundation::{HGLOBAL, HWND};
use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;
use windows::Win32::System::Com::{IStream, STREAM_SEEK_END, STREAM_SEEK_SET};
use windows::core::Interface;
use windows_sys::Win32::Foundation::{POINT, RECT, SIZE};
use windows_sys::Win32::Graphics::Gdi::{
    ClientToScreen, GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetClientRect, GetForegroundWindow, GetWindowPlacement, IsIconic, IsZoomed, KillTimer,
    SC_CLOSE, SC_MAXIMIZE, SC_MINIMIZE, SC_RESTORE, SIZE_MINIMIZED, SendMessageW, SetTimer,
    WA_INACTIVE, WINDOWPLACEMENT, WM_ACTIVATE, WM_CLOSE, WM_DPICHANGED, WM_MOVE, WM_SIZE,
    WM_SYSCOMMAND, WM_TIMER,
};

use surface::Surface;

const TIMER: usize = 0x5453_4652;
const TICK: u32 = 25;
const CAPTURE_BUDGET: Duration = Duration::from_millis(240);
const INITIAL_PREVIEW_DELAY: Duration = Duration::from_millis(180);
// A correctly sized browser preview precedes DWM switching the parent's old frame.
// Give that compositor a brief settling window, but never hand off based on time alone.
const COMPOSITOR_SETTLE: Duration = Duration::from_millis(360);
const HANDOFF_LIMIT: Duration = Duration::from_millis(875);
const MAX_PIXELS: usize = 20_000_000;
const MAX_ENCODED: u64 = 32 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
struct Bounds {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

impl Bounds {
    fn width(self) -> i32 {
        self.right - self.left
    }
    fn height(self) -> i32 {
        self.bottom - self.top
    }
    fn valid(self) -> bool {
        pixels(self.width(), self.height()).is_some()
    }
}

#[derive(Clone, Copy)]
struct Request {
    wp: usize,
    lp: isize,
    source: Bounds,
    scale: f64,
    target: Option<Bounds>,
    start: Instant,
}

impl Request {
    fn command(self) -> u32 {
        self.wp as u32 & 0xfff0
    }
}

struct Transition {
    surface: Surface,
    bounds: Bounds,
    epoch: u64,
    start: Instant,
    probing: bool,
    replacement_ready: bool,
}

struct Frame {
    size: SIZE,
    bgra: Vec<u8>,
}

#[derive(Clone)]
struct Saved {
    frame: Rc<Frame>,
    scale: f64,
}

pub(super) struct FrameGuard(Rc<State>);

struct State {
    parent: HWND,
    controller: ICoreWebView2Controller,
    active: Cell<bool>,
    suspended: Cell<bool>,
    replay: Cell<bool>,
    destroyed: Cell<bool>,
    epoch: Cell<u64>,
    iconic: Cell<bool>,
    normal: Cell<Option<Bounds>>,
    capture: Cell<Option<u64>>,
    prime_at: Cell<Option<Instant>>,
    priming: Cell<Option<u64>>,
    awaiting: Cell<Option<Request>>,
    minimized: RefCell<Option<Saved>>,
    last_painted: RefCell<Option<Saved>>,
    transition: RefCell<Option<Transition>>,
}

impl FrameGuard {
    pub(super) fn new(parent: HWND, controller: ICoreWebView2Controller) -> Self {
        Self(Rc::new(State {
            parent,
            controller,
            active: Cell::new(false),
            suspended: Cell::new(false),
            replay: Cell::new(false),
            destroyed: Cell::new(false),
            epoch: Cell::new(0),
            iconic: Cell::new(false),
            normal: Cell::new(None),
            capture: Cell::new(None),
            prime_at: Cell::new(None),
            priming: Cell::new(None),
            awaiting: Cell::new(None),
            minimized: RefCell::new(None),
            last_painted: RefCell::new(None),
            transition: RefCell::new(None),
        }))
    }

    pub(super) fn set_active(&self, active: bool) {
        let was_active = self.0.active.replace(active);
        if active {
            self.0.remember_normal();
            if self.0.normal.get().is_none() {
                self.0.normal.set(restored_client(self.0.parent));
            }
            if !was_active {
                self.0.schedule_prime();
            }
        } else {
            self.0.clear(true);
        }
    }

    pub(super) fn suspend(&self, suspended: bool) {
        self.0.suspended.set(suspended);
        if suspended {
            self.0.clear(true);
        } else {
            self.0.schedule_prime();
        }
    }

    pub(super) fn shutdown(&self) {
        self.0.destroyed.set(true);
        self.0.clear(false);
    }

    pub(super) fn message(&self, msg: u32, wp: usize, lp: isize) -> bool {
        let state = &self.0;
        match msg {
            WM_TIMER if wp == TIMER => {
                state.tick();
                return true;
            }
            WM_SYSCOMMAND if !state.replay.get() => match wp as u32 & 0xfff0 {
                SC_CLOSE => state.clear(false),
                SC_MINIMIZE | SC_MAXIMIZE | SC_RESTORE if state.enabled() => {
                    return state.request(wp, lp);
                }
                _ => {}
            },
            WM_CLOSE => state.clear(false),
            WM_ACTIVATE if (wp & 0xffff) as u32 == WA_INACTIVE && !state.replay.get() => {
                // Don't leave a non-activating owned surface over the newly active window.
                state.remove_surface();
            }
            WM_ACTIVATE if state.enabled() && state.last_painted.borrow().is_none() => {
                state.schedule_prime();
            }
            WM_SIZE if state.enabled() => {
                let minimized = wp as u32 == SIZE_MINIMIZED;
                let was_minimized = state.iconic.replace(minimized);
                if minimized {
                    state.remove_surface();
                } else if was_minimized {
                    // The taskbar may restore by changing show state directly rather than
                    // issuing WM_SYSCOMMAND. Use the same retained frame in either case.
                    state.restore_saved();
                }
                state.remember_normal();
            }
            WM_MOVE | WM_DPICHANGED if state.enabled() => state.remember_normal(),
            _ => {}
        }
        false
    }
}

impl State {
    fn enabled(&self) -> bool {
        self.active.get() && !self.suspended.get() && !self.destroyed.get()
    }

    fn remember_normal(&self) {
        if self.enabled()
            && !self.replay.get()
            && self.transition.borrow().is_none()
            && unsafe { IsZoomed(self.parent.0) == 0 && IsIconic(self.parent.0) == 0 }
            && let Some(bounds) = client(self.parent)
        {
            self.normal.set(Some(bounds));
        }
    }

    fn schedule_prime(&self) {
        if self.enabled() && self.awaiting.get().is_none() && self.start_timer() {
            self.prime_at.set(Some(Instant::now() + INITIAL_PREVIEW_DELAY));
        }
    }

    fn prime(self: &Rc<Self>) {
        if !self.enabled()
            || self.capture.get().is_some()
            || unsafe { IsIconic(self.parent.0) != 0 || GetForegroundWindow() != self.parent.0 }
        {
            return;
        }
        let Some(bounds) = client(self.parent) else {
            return;
        };
        let epoch = self.next_epoch();
        let scale = self.scale();
        self.priming.set(Some(epoch));
        if !self.capture_frame(epoch, move |state, stream| {
            state.priming.set(None);
            let frame = if client(state.parent) == Some(bounds) {
                stream.and_then(|stream| Frame::read(stream, bounds))
            } else {
                None
            };
            if state.awaiting.get().is_some() {
                let frame = frame.filter(|_| {
                    state.awaiting.get().is_some_and(|request| request.source == bounds)
                });
                state.complete_request(frame);
            } else if let Some(frame) = frame {
                state.last_painted.replace(Some(Saved {
                    frame: Rc::new(frame),
                    scale,
                }));
                log::debug!("Watch frame guard: prepared initial {}x{} preview", bounds.width(), bounds.height());
            }
        }) {
            self.priming.set(None);
        }
    }

    fn request(self: &Rc<Self>, wp: usize, lp: isize) -> bool {
        let command = wp as u32 & 0xfff0;
        if unsafe { IsIconic(self.parent.0) } != 0 {
            self.iconic.set(true);
            return false; // WM_SIZE covers the actual restored client extent.
        }
        if self
            .awaiting
            .get()
            .is_some_and(|request| request.command() == command)
        {
            return true;
        }
        if let Some(prior) = self.awaiting.take() {
            self.forward(prior);
        }
        if unsafe { GetForegroundWindow() } != self.parent.0 {
            return false;
        }
        let Some(source) = client(self.parent) else {
            return false;
        };
        let zoomed = unsafe { IsZoomed(self.parent.0) } != 0;
        let target = match command {
            SC_MINIMIZE => None,
            SC_MAXIMIZE if !zoomed => monitor_work_area(self.parent),
            SC_RESTORE if zoomed => self.normal.get().or_else(|| restored_client(self.parent)),
            _ => return false,
        };
        if command != SC_MINIMIZE && target.is_none() {
            return false;
        }
        let request = Request {
            wp,
            lp,
            source,
            target,
            scale: self.scale(),
            start: Instant::now(),
        };
        if !self.start_timer() {
            return false;
        }
        self.awaiting.set(Some(request));
        self.prime_at.set(None);
        if can_share_prime(self.epoch.get(), self.capture.get(), self.priming.get()) {
            // Let the already-running preview finish instead of invalidating it
            // and resizing with no fallback. The original command deadline applies.
            return true;
        }
        let next = self.next_epoch();
        if self.capture.get().is_some()
            || !self.capture_frame(next, move |state, stream| {
                let frame = stream.and_then(|stream| Frame::read(stream, source));
                state.complete_request(frame);
            })
        {
            self.complete_request(None);
        }
        true
    }

    fn complete_request(&self, frame: Option<Frame>) {
        let Some(request) = self.awaiting.take() else {
            return;
        };
        // A late prime callback must not service a different request later.
        if self.priming.replace(None).is_some() {
            self.next_epoch();
        }
        if self.enabled() && unsafe { GetForegroundWindow() } == self.parent.0 {
            let frame = if let Some(frame) = frame {
                let saved = Saved {
                    frame: Rc::new(frame),
                    scale: request.scale,
                };
                self.last_painted.replace(Some(saved.clone()));
                Some(saved)
            } else {
                // A maximized preview can miss the time budget. Preserve the last
                // complete frame from this same catalogue rather than exposing the
                // stale/clipped parent while Windows restores or shrinks it.
                let saved = self.last_painted.borrow().clone();
                log::debug!(
                    "Watch frame guard: using retained frame={}; command={:#x}; source={}x{}",
                    saved.is_some(),
                    request.command(),
                    request.source.width(),
                    request.source.height()
                );
                saved
            };
            if let Some(saved) = frame {
                if let Some(target) = request.target {
                    self.cover(&saved.frame, saved.scale, target);
                } else if request.command() == SC_MINIMIZE {
                    self.minimized.replace(Some(saved));
                }
            } else {
                log::warn!(
                    "Watch frame guard: no complete preview; continuing native command {:#x} from {}x{}",
                    request.command(), request.source.width(), request.source.height()
                );
            }
        }
        self.forward(request);
    }

    fn forward(&self, request: Request) {
        // The asynchronous preview has returned to the UI thread. Re-enter the actual
        // native command once; do not replace it with a synthetic browser click.
        self.replay.set(true);
        unsafe {
            SendMessageW(self.parent.0, WM_SYSCOMMAND, request.wp, request.lp);
        }
        self.replay.set(false);
    }

    fn restore_saved(&self) {
        let saved = self.minimized.borrow_mut().take();
        if let (Some(saved), Some(bounds)) = (saved, client(self.parent)) {
            self.cover(&saved.frame, saved.scale, bounds);
        }
    }

    fn cover(&self, frame: &Frame, scale: f64, bounds: Bounds) {
        if !self.start_timer() {
            return;
        }
        if let Some(surface) = Surface::show(self.parent.0, frame, bounds, scale, self.scale()) {
            surface.reveal();
            log::debug!(
                "Watch Home frame guard presented {}×{}",
                bounds.width(),
                bounds.height()
            );
            let epoch = self.next_epoch();
            self.transition.replace(Some(Transition {
                surface,
                bounds,
                epoch,
                start: Instant::now(),
                probing: false,
                replacement_ready: false,
            }));
        } else {
            log::warn!("Watch frame guard: could not present replacement {}x{}", bounds.width(), bounds.height());
        }
    }

    fn tick(self: &Rc<Self>) {
        if let Some(request) = self.awaiting.get() {
            if request.start.elapsed() >= CAPTURE_BUDGET {
                self.complete_request(None);
            }
            return;
        }

        let mut retired = None;
        let next = {
            let mut slot = self.transition.borrow_mut();
            if let Some(state) = slot.as_mut() {
                let elapsed = state.start.elapsed();
                if (state.replacement_ready && !state.surface.accepts_press())
                    || elapsed >= HANDOFF_LIMIT
                {
                    // Fail open if WebView2 stops answering, or if Windows changes the
                    // expected size mid-transition. Never trap input under stale pixels.
                    retired = slot.take();
                    None
                } else if elapsed >= COMPOSITOR_SETTLE
                    && !state.probing
                    && self.capture.get().is_none()
                {
                    let actual = client(self.parent);
                    if actual.is_some_and(|actual| actual != state.bounds) {
                        retired = slot.take();
                        None
                    } else {
                        state.probing = true;
                        Some((state.epoch, state.bounds))
                    }
                } else {
                    return;
                }
            } else {
                None
            }
        };
        drop(retired);
        if let Some((epoch, bounds)) = next {
            if !self.capture_frame(epoch, move |state, stream| {
                let frame = stream.and_then(|stream| Frame::read(stream, bounds));
                let ready = frame.is_some();
                if let Some(transition) = state.transition.borrow_mut().as_mut()
                    && transition.epoch == epoch
                {
                    transition.probing = false;
                    transition.replacement_ready = ready;
                    if let Some(frame) = frame {
                        state.last_painted.replace(Some(Saved {
                            frame: Rc::new(frame),
                            scale: state.scale(),
                        }));
                    }
                }
            }) && let Some(transition) = self.transition.borrow_mut().as_mut()
            {
                transition.probing = false;
            }
        } else {
            if self.prime_at.get().is_some_and(|at| Instant::now() < at) {
                return;
            }
            unsafe {
                KillTimer(self.parent.0, TIMER);
            }
            self.remember_normal();
            if self.prime_at.take().is_some() {
                self.prime();
            }
        }
    }

    fn remove_surface(&self) {
        let retired = self.transition.borrow_mut().take();
        drop(retired);
    }

    fn start_timer(&self) -> bool {
        unsafe { SetTimer(self.parent.0, TIMER, TICK, None) != 0 }
    }

    fn next_epoch(&self) -> u64 {
        let next = self.epoch.get().wrapping_add(1);
        self.epoch.set(next);
        next
    }

    fn clear(&self, finish_native_action: bool) {
        self.next_epoch();
        self.remove_surface();
        self.prime_at.set(None);
        self.priming.set(None);
        self.minimized.borrow_mut().take();
        self.last_painted.borrow_mut().take();
        unsafe {
            KillTimer(self.parent.0, TIMER);
        }
        if let Some(request) = self.awaiting.take()
            && finish_native_action
        {
            self.forward(request);
        }
    }

    fn scale(&self) -> f64 {
        let mut zoom = 1.;
        let mut raster = 1.;
        unsafe {
            let _ = self.controller.ZoomFactor(&mut zoom);
            if let Ok(controller3) = self.controller.cast::<ICoreWebView2Controller3>() {
                let _ = controller3.RasterizationScale(&mut raster);
            }
        }
        (zoom * raster).clamp(0.5, 6.)
    }

    fn capture_frame(
        self: &Rc<Self>,
        epoch: u64,
        completed: impl FnOnce(&State, Option<&IStream>) + 'static,
    ) -> bool {
        let Ok(core) = (unsafe { self.controller.CoreWebView2() }) else {
            return false;
        };
        let Ok(stream) = (unsafe { CreateStreamOnHGlobal(HGLOBAL::default(), true) }) else {
            return false;
        };
        let callback_stream = stream.clone();
        let state = Rc::downgrade(self);
        let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
            if let Some(state) = state.upgrade() {
                if state.capture.get() == Some(epoch) {
                    state.capture.set(None);
                }
                if state.enabled() && state.epoch.get() == epoch {
                    completed(&state, result.is_ok().then_some(&callback_stream));
                }
            }
            Ok(())
        }));
        self.capture.set(Some(epoch));
        if unsafe {
            core.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &handler,
            )
        }
        .is_err()
        {
            self.capture.set(None);
            return false;
        }
        true
    }
}

fn can_share_prime(epoch: u64, capture: Option<u64>, prime: Option<u64>) -> bool {
    capture == Some(epoch) && prime == capture
}

fn pixels(width: i32, height: i32) -> Option<usize> {
    (width > 0 && height > 0).then_some(())?;
    let count = (width as usize).checked_mul(height as usize)?;
    (count <= MAX_PIXELS).then_some(count)
}

fn client(parent: HWND) -> Option<Bounds> {
    let (mut client, mut origin) = (RECT::default(), POINT::default());
    unsafe {
        if GetClientRect(parent.0, &mut client) == 0 || ClientToScreen(parent.0, &mut origin) == 0 {
            return None;
        }
    }
    let b = Bounds {
        left: origin.x,
        top: origin.y,
        right: origin.x.checked_add(client.right)?,
        bottom: origin.y.checked_add(client.bottom)?,
    };
    b.valid().then_some(b)
}

fn restored_client(parent: HWND) -> Option<Bounds> {
    let mut placement = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let monitor = MonitorFromWindow(parent.0, MONITOR_DEFAULTTONEAREST);
        if GetWindowPlacement(parent.0, &mut placement) == 0
            || monitor.is_null()
            || GetMonitorInfoW(monitor, &mut info) == 0
        {
            return None;
        }
    }
    // A normal application window stores its restored placement in workspace
    // coordinates. Convert the taskbar inset back to physical screen coordinates.
    let x = info.rcWork.left - info.rcMonitor.left;
    let y = info.rcWork.top - info.rcMonitor.top;
    let RECT {
        left,
        top,
        right,
        bottom,
    } = placement.rcNormalPosition;
    let bounds = Bounds {
        left: left + x,
        top: top + y,
        right: right + x,
        bottom: bottom + y,
    };
    bounds.valid().then_some(bounds)
}

fn monitor_work_area(parent: HWND) -> Option<Bounds> {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let monitor = MonitorFromWindow(parent.0, MONITOR_DEFAULTTONEAREST);
        if monitor.is_null() || GetMonitorInfoW(monitor, &mut info) == 0 {
            return None;
        }
    }
    let RECT {
        left,
        top,
        right,
        bottom,
    } = info.rcWork;
    let bounds = Bounds {
        left,
        top,
        right,
        bottom,
    };
    bounds.valid().then_some(bounds)
}

impl Frame {
    fn read(stream: &IStream, bounds: Bounds) -> Option<Self> {
        let mut length = 0;
        unsafe {
            stream.Seek(0, STREAM_SEEK_END, Some(&mut length)).ok()?;
            if length == 0 || length > MAX_ENCODED {
                return None;
            }
            stream.Seek(0, STREAM_SEEK_SET, None).ok()?;
        }
        let mut bytes = vec![0u8; length as usize];
        let mut count = 0;
        unsafe {
            stream
                .Read(bytes.as_mut_ptr().cast(), length as u32, Some(&mut count))
                .ok()
                .ok()?;
        }
        if count as u64 != length {
            return None;
        }
        Self::decode(&bytes, bounds.width(), bounds.height())
    }

    fn decode(bytes: &[u8], width: i32, height: i32) -> Option<Self> {
        let count = pixels(width, height)?;
        let mut decoder = png::Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info().ok()?;
        if reader.info().width as i32 != width || reader.info().height as i32 != height {
            return None;
        }
        let mut image = vec![0; reader.output_buffer_size()];
        let info = reader.next_frame(&mut image).ok()?;
        let channels = match info.color_type {
            png::ColorType::Rgb => 3,
            png::ColorType::Rgba => 4,
            _ => return None,
        };
        let image = image.get(..info.buffer_size())?;
        if image.len() != count * channels {
            return None;
        }
        let mut bgra = Vec::with_capacity(count * 4);
        for px in image.chunks_exact(channels) {
            // The Movies Home frame is opaque. Don't present an empty transparent
            // capture as a successful replacement.
            if channels == 4 && px[3] < 255 {
                return None;
            }
            bgra.extend_from_slice(&[px[2], px[1], px[0], 255]);
        }
        Some(Self {
            size: SIZE {
                cx: width,
                cy: height,
            },
            bgra,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rgba_png(alpha: u8) -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, 2, 1);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder
                .write_header()
                .unwrap()
                .write_image_data(&[24, 50, 80, 255, 7, 9, 8, alpha])
                .unwrap();
        }
        bytes
    }

    #[test]
    fn a_caption_click_waits_for_a_prime_only_while_it_is_current() {
        assert!(can_share_prime(10, Some(10), Some(10)));
        assert!(!can_share_prime(11, Some(10), Some(10)));
        assert!(!can_share_prime(10, Some(10), None));
        assert!(!can_share_prime(10, None, Some(10)));
        assert!(!can_share_prime(10, None, None));
    }

    #[test]
    fn decodes_the_reported_maximized_preview_size() {
        const WIDTH: u32 = 2560;
        const HEIGHT: u32 = 1405;
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, WIDTH, HEIGHT);
            encoder.set_color(png::ColorType::Rgb);
            encoder.set_depth(png::BitDepth::Eight);
            encoder
                .write_header()
                .unwrap()
                .write_image_data(&vec![19; (WIDTH * HEIGHT * 3) as usize])
                .unwrap();
        }
        let frame = Frame::decode(&bytes, WIDTH as i32, HEIGHT as i32).unwrap();
        assert_eq!(frame.bgra.len(), (WIDTH * HEIGHT * 4) as usize);
        assert!(Frame::decode(&bytes, 1920, 1032).is_none());
    }

    #[test]
    fn only_a_complete_matching_frame_can_replace_the_live_view() {
        let bytes = rgba_png(255);
        let frame = Frame::decode(&bytes, 2, 1).unwrap();
        assert_eq!(frame.bgra, [80, 50, 24, 255, 8, 9, 7, 255]);
        assert!(Frame::decode(&bytes, 1, 2).is_none());
        assert!(Frame::decode(&bytes[..22], 2, 1).is_none());
        assert!(Frame::decode(&rgba_png(0), 2, 1).is_none());
        assert!(Frame::decode(&bytes, 7680, 4320).is_none());
    }
}
