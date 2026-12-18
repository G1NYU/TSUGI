//! Opt-in, content-free timestamps for the isolated Windows Restore replay.
//! Launch with TSUGI_WATCH_RESTORE_STAGE_TIMING=1 and AIOSTREAMS_LOG=debug.
//! at_us is row time relative to its id's start. JoinPending.peer_at_us is
//! elapsed on the capture's clock when Restore joined it. A Fast/Preview
//! callback occurs at started_us + main_us on that linked capture clock;
//! at_us can be later because its row is emitted after completion/forward.
//! Surface.main_us includes cover creation and scoped DWM setup;
//! Forward.main_us is the native SendMessageW call, not first live paint.
use std::fmt;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

static ENABLED: OnceLock<bool> = OnceLock::new();
static DIRECT_PREVIEW: OnceLock<bool> = OnceLock::new();

/// Only the opt-in lab may select direct WebView2 PNG for a measured request.
/// The normal handoff, replacement capture and default path are unchanged.
#[inline]
pub(super) fn direct_preview_for(trace: Option<Trace>) -> bool {
    trace.is_some() && *DIRECT_PREVIEW.get_or_init(|| {
        std::env::var_os("TSUGI_WATCH_RESTORE_CAPTURE_BACKEND").as_deref()
            == Some(std::ffi::OsStr::new("webview2"))
    })
}
static NEXT: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug)]
pub(super) enum Phase {
    Prepare, Request, Cached, JoinPending, Retained, Uncovered, Budget,
    Fast, FastStale, FastSubmitError, Preview, PreviewStale, PreviewSubmitError,
    Surface, SurfaceRejected, Forward,
}

#[derive(Clone, Copy)]
pub(super) struct Trace {
    id: u64,
    start: Instant,
}

impl Trace {
    #[inline]
    pub(super) fn begin(eligible: bool, phase: Phase) -> Option<Self> {
        if !eligible || !*ENABLED.get_or_init(|| {
            std::env::var_os("TSUGI_WATCH_RESTORE_STAGE_TIMING").as_deref() == Some(std::ffi::OsStr::new("1"))
                && log::log_enabled!(log::Level::Debug)
        }) {
            return None;
        }
        let trace = Self { id: NEXT.fetch_add(1, Ordering::Relaxed), start: Instant::now() };
        trace.row(phase, None, Timing::default(), None);
        Some(trace)
    }

    pub(super) fn mark(trace: Option<Self>, phase: Phase, related: Option<Self>) {
        if let Some(trace) = trace {
            trace.row(phase, related, Timing::default(), None);
        }
    }

    pub(super) fn report(trace: Option<Self>, phase: Phase, elapsed: Option<Duration>) {
        if let Some(trace) = trace {
            trace.row(phase, None, Timing { main: elapsed, ..Timing::default() }, None);
        }
    }

    #[inline]
    pub(super) fn timer(trace: Option<Self>) -> Option<Instant> {
        trace.map(|_| Instant::now())
    }

    #[inline]
    pub(super) fn elapsed(start: Option<Instant>) -> Option<Duration> {
        start.map(|start| start.elapsed())
    }

    pub(super) fn offset(trace: Option<Self>, instant: Option<Instant>) -> Option<Duration> {
        trace.zip(instant).map(|(trace, instant)| instant - trace.start)
    }

    pub(super) fn row(self, phase: Phase, related: Option<Self>, timing: Timing, valid: Option<bool>) {
        let now = Instant::now();
        let row = Row {
            id: self.id, at: now - self.start, phase,
            related: related.map(|value| (value.id, now - value.start)), timing, valid,
        };
        log::debug!("{row}");
    }
}

#[derive(Default)]
pub(super) struct Timing {
    pub(super) main: Option<Duration>,
    pub(super) started: Option<Duration>,
    pub(super) json: Option<Duration>,
    pub(super) base64: Option<Duration>,
    pub(super) png: Option<Duration>,
    pub(super) stream: Option<Duration>,
}

#[inline]
pub(super) fn measure<T>(trace: Option<Trace>, elapsed: &mut Option<Duration>, op: impl FnOnce() -> T) -> T {
    let start = Trace::timer(trace);
    let result = op();
    if let Some(start) = start {
        *elapsed = Some(start.elapsed());
    }
    result
}

struct Row {
    id: u64,
    at: Duration,
    phase: Phase,
    related: Option<(u64, Duration)>,
    timing: Timing,
    valid: Option<bool>,
}

impl fmt::Display for Row {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        fn elapsed(value: Option<Duration>) -> String {
            value.map_or_else(|| "-".into(), |value| value.as_micros().to_string())
        }
        write!(out, "WATCH_RESTORE_STAGE id={} phase={:?} at_us={} peer={} peer_at_us={} started_us={} main_us={} json_us={} base64_us={} png_us={} stream_us={} valid={}",
            self.id, self.phase, self.at.as_micros(), self.related.map_or_else(|| "-".into(), |(id, _)| id.to_string()),
            elapsed(self.related.map(|(_, at)| at)), elapsed(self.timing.started), elapsed(self.timing.main), elapsed(self.timing.json), elapsed(self.timing.base64),
            elapsed(self.timing.png), elapsed(self.timing.stream),
            self.valid.map_or("-", |value| if value { "true" } else { "false" }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_measurement_runs_once_and_never_takes_a_clock_sample() {
        let mut elapsed = None;
        let mut called = 0;
        assert!(Trace::begin(false, Phase::Request).is_none());
        assert_eq!(measure(None, &mut elapsed, || { called += 1; None::<u8> }), None);
        assert!(elapsed.is_none());
        assert_eq!(called, 1);
    }

    #[test]
    fn timing_does_not_change_success_or_failure() {
        let trace = Some(Trace { id: 21, start: Instant::now() });
        let mut elapsed = None;
        assert_eq!(measure(trace, &mut elapsed, || Err::<u8, _>("fixture")), Err("fixture"));
        assert!(elapsed.is_some());
        assert_eq!(measure(trace, &mut elapsed, || Ok::<u8, ()>(6)), Ok(6));
        assert!(elapsed.is_some());
    }

    #[test]
    fn content_free_rows_link_traces_and_preserve_missing_stages() {
        let row = Row { id: 5, at: Duration::from_micros(1234), phase: Phase::JoinPending, related: Some((4, Duration::from_micros(36000))),
            timing: Timing::default(), valid: None };
        assert_eq!(row.to_string(), "WATCH_RESTORE_STAGE id=5 phase=JoinPending at_us=1234 peer=4 peer_at_us=36000 started_us=- main_us=- json_us=- base64_us=- png_us=- stream_us=- valid=-");
        let row = Row { id: 4, phase: Phase::Fast, timing: Timing {
            main: Some(Duration::from_micros(98000)), started: Some(Duration::from_micros(400)), png: Some(Duration::from_micros(12201)), ..Timing::default()
        }, valid: Some(false), ..row };
        assert!(row.to_string().ends_with("started_us=400 main_us=98000 json_us=- base64_us=- png_us=12201 stream_us=- valid=false"));
    }
}
