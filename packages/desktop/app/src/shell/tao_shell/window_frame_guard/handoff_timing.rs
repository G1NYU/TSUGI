//! Pure timing predicates for the isolated Windows Movies Home capture-overlap lab.
use std::time::Duration;

// Probe can run early; the compositor settle interval still governs release.
const EARLY_PROBE: Duration = Duration::from_millis(200);
pub(super) const COMPOSITOR_SETTLE: Duration = Duration::from_millis(360);
// For shrink-only Restore on Movies Home an exact-size replacement was
// already accepted at 259–289 ms in the wide production replay. Keep a
// 280 ms floor, and still require that replacement and a released caption.
const RESTORE_SETTLE: Duration = Duration::from_millis(280);
pub(super) const HANDOFF_LIMIT: Duration = Duration::from_millis(875);

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) struct ProbeIdentity {
    pub(super) epoch: u64,
    geometry: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum HandoffAction {
    Wait,
    Probe,
    Handoff,
    Timeout,
}

#[derive(Default)]
pub(super) struct ReplacementTiming {
    restoring: bool,
    attempted_early: bool,
    geometry: u64,
    pending: Option<ProbeIdentity>,
}

impl ReplacementTiming {
    pub(super) fn new(restoring: bool) -> Self {
        Self { restoring, ..Self::default() }
    }

    pub(super) fn action(
        &self,
        elapsed: Duration,
        geometry_matches: bool,
        frame_ready: bool,
        pointer_held: bool,
        capture_busy: bool,
    ) -> HandoffAction {
        if elapsed >= HANDOFF_LIMIT {
            return HandoffAction::Timeout;
        }
        if !geometry_matches {
            return HandoffAction::Wait;
        }
        if frame_ready {
            let settle = if self.restoring { RESTORE_SETTLE } else { COMPOSITOR_SETTLE };
            return if elapsed >= settle && !pointer_held {
                HandoffAction::Handoff
            } else {
                HandoffAction::Wait
            };
        }
        let probe_at = if self.attempted_early { COMPOSITOR_SETTLE } else { EARLY_PROBE };
        if !capture_busy && !self.probing() && elapsed >= probe_at {
            HandoffAction::Probe
        } else {
            HandoffAction::Wait
        }
    }

    pub(super) fn begin(&mut self, epoch: u64, elapsed: Duration) -> ProbeIdentity {
        self.attempted_early |= elapsed < COMPOSITOR_SETTLE;
        let token = ProbeIdentity { epoch, geometry: self.geometry };
        self.pending = Some(token);
        token
    }

    pub(super) fn probing(&self) -> bool {
        self.pending.is_some()
    }

    pub(super) fn complete(&mut self, token: ProbeIdentity, active_epoch: u64, geometry_matches: bool) -> bool {
        if self.pending != Some(token) {
            return false;
        }
        self.pending = None;
        token.epoch == active_epoch && token.geometry == self.geometry && geometry_matches
    }

    pub(super) fn geometry_changed(&mut self) {
        self.geometry = self.geometry.wrapping_add(1);
        self.pending = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn at(ms: u64) -> Duration { Duration::from_millis(ms) }

    #[test]
    fn early_probe_never_shortens_dwm_dwell_or_held_caption_press() {
        let mut timing = ReplacementTiming::default();
        assert_eq!(timing.action(at(199), true, false, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(200), true, false, false, false), HandoffAction::Probe);
        let token = timing.begin(7, at(200));
        assert!(timing.complete(token, 7, true));
        assert_eq!(timing.action(at(359), true, true, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(360), true, true, true, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(361), false, true, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(361), true, true, false, false), HandoffAction::Handoff);
    }

    #[test]
    fn protected_restore_releases_a_current_frame_earlier_only_after_caption_release() {
        let mut timing = ReplacementTiming::new(true);
        assert_eq!(timing.action(at(200), true, false, false, false), HandoffAction::Probe);
        let token = timing.begin(7, at(200));
        assert!(timing.complete(token, 7, true));
        assert_eq!(timing.action(at(279), true, true, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(280), true, true, true, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(280), false, true, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(280), true, false, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(280), true, true, false, false), HandoffAction::Handoff);
        assert_eq!(timing.action(at(360), true, false, false, false), HandoffAction::Probe);
        assert_eq!(timing.action(at(875), false, false, true, true), HandoffAction::Timeout);
    }

    #[test]
    fn invalid_or_failed_early_probe_uses_the_ordinary_late_retry() {
        let mut timing = ReplacementTiming::default();
        assert_eq!(timing.action(at(204), false, false, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(204), true, false, false, true), HandoffAction::Wait);
        let token = timing.begin(7, at(205));
        assert_eq!(timing.action(at(400), true, false, false, true), HandoffAction::Wait);
        assert!(!timing.complete(token, 7, false));
        // A PNG decode failure also leaves frame_ready false at the same point.
        assert_eq!(timing.action(at(359), true, false, false, false), HandoffAction::Wait);
        assert_eq!(timing.action(at(360), true, false, false, false), HandoffAction::Probe);
        let retry = timing.begin(7, at(360));
        assert!(timing.complete(retry, 7, true));
        assert_eq!(timing.action(at(520), true, true, false, false), HandoffAction::Handoff);
    }

    #[test]
    fn disallowed_geometry_change_and_new_transition_reject_stale_completions() {
        let mut timing = ReplacementTiming::default();
        let obsolete = timing.begin(7, at(210));
        timing.geometry_changed();
        assert!(!timing.complete(obsolete, 7, true));
        let next = timing.begin(8, at(385));
        assert!(!timing.complete(obsolete, 8, true));
        assert!(timing.probing());
        assert!(!timing.complete(next, 9, true));
        assert!(!timing.probing());
    }

    #[test]
    fn recovery_never_holds_the_cover_past_the_existing_hard_timeout() {
        let timing = ReplacementTiming::default();
        assert_eq!(timing.action(at(874), false, false, true, true), HandoffAction::Wait);
        assert_eq!(timing.action(at(875), false, false, true, true), HandoffAction::Timeout);
    }
}
