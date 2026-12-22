# TSUGI Music desktop feature batch

One combined source batch on the post-1.0.4 patch branch. Do not start packaging or change the public release while the release hold is active. Checks below distinguish browser fixtures, automated Windows runs, and physical device/provider verification.

Reference: [BitChord-PC at 36bc8d4](https://github.com/TeamBitChord/BitChord-PC/tree/36bc8d4d158772dfaee53840d02e828d2913e8a2). Its [settings index](https://github.com/TeamBitChord/BitChord-PC/blob/36bc8d4d158772dfaee53840d02e828d2913e8a2/app/src/pages/SettingsPage.tsx) separates Playback, Desktop, Apps and integration controls, and its [queue design](https://github.com/TeamBitChord/BitChord-PC/blob/36bc8d4d158772dfaee53840d02e828d2913e8a2/docs/queue-and-player.md) distinguishes manual, context and automatic tracks. Reuse those boundaries, not BitChord's protocol implementation or visual skin. Keep TSUGI's quick player drawer for adjustments while playing; durable device and desktop controls belong in indexed settings.

| Area | Requested behavior | Baseline / acceptance |
| --- | --- | --- |
| Output | WASAPI shared/exclusive, selectable endpoints, pause on disconnect | Dedicated native playback path currently differs from the browser engine. Never expose a mode that silently selects another endpoint. Verify the actual Windows format/device before claiming exclusive output. |
| Output | Optional ASIO / DirectSound | Assess against supported Windows backends. Do not add a driver dependency for an unverified mode. |
| Output | ReplayGain track/album | Distinguish tagged native playback from untagged media and browser playback. No scan or normalization claim without evidence. |
| Output | Log-scale volume and manual fade | One slider mapping applies to browser and native calls. Mute is zero, full remains full. Manual fades must never delay privacy/source revocation or create overlapping tracks. |
| Output | Gapless and prefetch | Native prefetch and crossfade already exist. Gapless means sample-continuous handoff without overlapping audio; do not relabel crossfade as gapless. No eager fetch of unrelated tracks. |
| Windows | SMTC and thumbnail transport | Existing native SMTC and previous/play/pause/next thumbnail commands. Check enabled/disabled commands and add progress states separately. |
| Windows | Configurable global keys | Explicit opt-in; detect conflicts without capturing unrelated system keys. Verify foreground/background routing. |
| Windows | Minimize and close to tray; quick volume | Tray already exists; preserve shutdown, explicit Quit, and existing playback commands. |
| Windows | Optional prevent sleep | Scoped to active playback, released on pause, exit, or a switch away from Music ownership; do not keep the display on. |
| Files | Portable mode and single instance | Existing `.portable` marker and per-data-directory mutex. Add documented long-path and explicit Explorer launch behavior without changing file associations or exposing paths to the renderer. |
| Files | Drag into queue / drag actual files out | Handle authorised audio files without replacing the active queue. Folder support must use safe limits/permissions; don't advertise remote tracks as local files. |
| Network | DLNA/UPnP cast and receiver | Distinct outbound and opt-in inbound modes; no network discovery until explicitly invoked; never advertise compatibility without a known-device test. |
| Network | NAS/SMB, WebDAV, Subsonic | Mounted NAS can already use the local folder path. Native network sources need scoped credentials and validated, same-server playback. Test against a fixture separately from real hardware/NAS. |
| Library | Quiet rescans, sidecars, multi-artist, safe handles | Use existing folder permission; do not prompt or reopen missing files in background. Access covers/LRC next to the file. Preserve artist names containing a slash. |
| Library | M3U/M3U8 and position memory | Relatively match known local tracks and preserve order; keep long-track progress keyed by source/ID, not a local path or signed URL. |
| Queue | Undo clear or accidental replacement; stop after current | Restore exact occurrences and play-next ordering without interrupting playback. AutoMix/repeat/crossfade do not override the end-of-track instruction, but explicit Next remains available. |
| Player | Always-on-top compact mode | Existing floating Music player. Preserve existing layout, controls and preference. |
| Platform | GPU acceleration and DPI | Hardware acceleration preference must report restart requirements. Desktop renderer and mixed-DPI native window placement are different checks. |

## Candidate status

- Existing, retained: native media keys/SMTC, taskbar thumbnail commands, portable mode,
  per-profile single instance, floating always-on-top player, native prefetch and crossfade.
- Implemented: full Music settings page for desktop and playback preferences; Windows
  tray/shortcuts/progress/sleep and acceleration options; browser output selection;
  native tag-based ReplayGain and pause fade; one perceptual volume taper.
- Implemented: Explorer Open With for one supported local track without taking over
  file associations; Windows long-path manifest; file/folder drop into Up Next;
  read-only folder indexing, silent rescans, sidecar art and LRC, and multi-artist
  tags. Relative M3U/M3U8 and position memory for tracks 20 minutes or longer.
- Implemented: Undo for Clear upcoming and search/collection queue replacement; Stop
  after this track keeps Up Next. None of these changes replace the recommendation engine.
- Implemented: mounted SMB/NAS folders and Windows OpenSubsonic playback via a
  session-only API key. Real endpoint testing still requires a Windows machine,
  a mounted share or a supported OpenSubsonic server.
- Open: verified native WASAPI device selection/exclusive, native unplug handling,
  ASIO/DirectSound, true gapless, manual stop fade, network-aware two-track prefetch,
  native Explorer drag-out, direct WebDAV, and DLNA outbound/renderer.
- Native Windows integrations remain subject to Windows QA (real device,
  mixed-DPI displays, tray/shortcuts, Explorer and audio). A browser fixture is
  evidence of the rendered UI and its bridge contract, not evidence of OS behavior.

## Verification

- Standalone renderer build, TypeScript, ESLint, and all 1,154 web unit tests.
  A separate broad repository runner did not go green: 14 server-core suites
  could not initialize with the standalone checkout setup; no server-core source
  changes are included here.
- Browser app with a disposable profile: native Explorer cold/warm bridge events;
  Play and Next on session-scoped Subsonic fixture results; Undo with duplicate
  occurrences and queue priority; Stop after current; relative playlist roundtrip;
  real synthesized WAV decode, resume after a track switch, integer taskbar progress,
  and drop into Up Next
  without interrupting playback. Output loss uses simulated device events, and
  the test confirms audio remains paused until an explicit output choice and Play.
- Isolated native core: 356 tests passed, including authenticated network-stream
  behavior. Two opt-in tests passed against real libmpv 0.40, with independently
  measured ReplayGain of −6.021 dB Track and −12.041 dB Album and unchanged untagged
  output. Linux-only test accommodations do not change production code.
- Windows cross-type checks verified the narrow shell modules for taskbar, tray
  and desktop preferences and the Explorer path handling. These are not a full
  desktop build or a physical Windows audio, shell or mixed-DPI test.
- Measured the rendered settings at 2560×1440 and 440×850: one row of tabs,
  centered 44px Close control, no dropdown label/value overlap, no horizontal
  overflow while the active pill moves, and Escape returns keyboard focus.
