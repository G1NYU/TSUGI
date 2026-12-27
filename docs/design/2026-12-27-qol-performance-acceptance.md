# QoL responsiveness and recovery acceptance — 27 December 2026

The approved v1.1.3 source is the baseline. Measure the actual standalone Kai renderer with the **same harness and fixture data** for both baseline and reviewed candidate. Do not equate previous Linux Chromium-only timings with Windows performance, and do not compare a debug build with a release build. This procedure is an acceptance protocol, not measured results; retain actual logs and render/physical evidence before reporting an improvement.

## Paired renderer benchmark (no provider account)

Inputs: two already-built, exact-source standalone dist directories, each with its reviewed source revision. Use the same host, pinned Playwright 1.58.2 and Chromium binary, local-only fixture, CPU/power mode and quiet foreground. Close unrelated browsers and builds before measurement. The test runner serves the selected dist and uses the current test source for **both** builds, so changes to the harness do not become an artificial speedup. Run one fresh process per arm, each with a fresh browser context; repeat in the opposite order and reverse the viewport order. Record any timeouts rather than dropping a slow run.

```bash
# Run only AFTER the implementation/review gate, from the reviewed checkout.
# Set these to the exact baseline/candidate standalone build directories and
# exact source revisions. Do not rebuild in this benchmark command.
export TSUGI_READER_PLAYWRIGHT=/absolute/path/to/playwright/index.mjs
export TSUGI_APP_PERF_RENDERER=production-standalone
mkdir -p /tmp/tsugi-qol-perf
run_arm() {
  TSUGI_DESIGN_DIST="$1" TSUGI_APP_PERF_REVISION="$2" TSUGI_APP_PERF_ORDER="$3" \
    TSUGI_DESIGN_SCREENSHOTS=/tmp/tsugi-qol-perf/"$4" \
    node tools/visual-qa/run.mjs verifyAppPerformanceBrowser verifyMusicPerformanceBrowser \
    > /tmp/tsugi-qol-perf/"$4".log 2>&1
}
run_arm "$baseline_dist" "$baseline_sha" wide-first baseline-A
run_arm "$candidate_dist" "$candidate_sha" wide-first candidate-B
run_arm "$candidate_dist" "$candidate_sha" narrow-first candidate-B-repeat
run_arm "$baseline_dist" "$baseline_sha" narrow-first baseline-A-repeat
```

Optional `TSUGI_APP_PERF_QUICK=1` uses only the first viewport for a shorter functional/measurement smoke on CI. Do not use quick-run numbers as paired benchmark evidence. Hosted CI performance variance is expected; fail on missing functional witnesses or request violations, **not fixed millisecond thresholds**. If a fixture passes in one arm and fails in the other, inspect the precise failure before interpreting timing. If a new control is absent on baseline, report that route as incomparable rather than inserting a no-op in one arm.

The new logs are machine-readable, one JSON object per line:

| Task | Actual measurement / gate |
|---|---|
| AIO startup/artwork | navigation time origin → verified first title and Home row, then decoded first-slide image and two animation frames. Local synthetic artwork; renderer-ready upper bound, not pixels on a physical display. |
| Cross-hub navigation, Vault activation | trusted click → view visible, then representative usable fixture content + two animation frames. Four complete route trips; first and three warm samples, CDP metrics and native bridge request counts. No explicit YouTube search/audio load or Reader tracker/global catalogue search from hub switches. |
| Wide Music/Vault scrolling | true wheel bursts with observed movement, frame-gap p50/p95/max, >32 ms count, long tasks and CDP style/layout/script timing. Compare like-for-like movement and idle intervals; a non-scrollable fixture does not establish a fast scroll. |
| 1,000-entry Music Library | click → Overview card, click → actual playlist row ready, rendered row count, no implicit stream resolution. Four entries use same fixture data and preserve exact selected track identity. |
| First Music track / warmed track | keyboard Enter at the focused exact row → actual browser `playing` event, then advancing HTMLAudioElement clock. Fresh context cold vs three warm explicit stops/reopens, unchanged synthetic all-zero PCM WAV; no unrelated source search or stream. This is not native WASAPI/output timing or live provider latency. |
| Resource behavior | post-GC DOM/listener/JS heap diagnostics, not a proof of leak absence. |

Compare `APP_PERF_ENV`, `APP_PERF_NAV_SUMMARY` and `APP_PERF_SCROLL`, `APP_PERF_RETAINED_SUMMARY`, `MUSIC_PERF_SAMPLE`, `MUSIC_PERF_SUMMARY`. Preserve raw logs; compare medians of the matched arms, ranges of warm trials and worst/p95 frame gaps at the same width, DPR and motion state. For every repeatable slow path first inspect long tasks and provider counts before changing shared effects. Do not flag warm versus cold as improvement without matching the same phase.

## Display/accessibility matrix

The renderer supports the historical wide/narrow CSS pair (2048×1124, 1100×620). For the user's 1861×1096 physical-size reference, rerun with `TSUGI_APP_PERF_DPI=96`, `120`, then `144` to exercise 1×/1.25×/1.5× Chromium DPR, corresponding wide CSS viewport plus the practical narrow desktop viewport. Music also exercises a compact 440×900 CSS viewport in this mode. Repeat with `TSUGI_APP_PERF_MEDIA=reduce` for emulated reduced motion **and** reduced transparency, including verification the media queries actually match. DPR emulation is not a native Windows DPI or compositor test. Use one fresh browser process per arm/environment, and report the matched state in every result.

Use the existing focused browser regressions for more compact keyboard and recovery coverage; save private Actions evidence instead of adding it to release assets:

```bash
node tools/visual-qa/run.mjs verifyWorkspaceMemoryBrowser verifySharedPalette \
  verifyMusicLibraryLayoutBrowser verifyMusicPlaybackFallbackBrowser \
  verifyNativeMusicOutputBrowser verifyMusicFolderRecoveryBrowser \
  verifyReaderResumeBrowser verifyVaultQueueControlBrowser \
  verifyAioHomeResumeBrowser verifyAioRefractBrowser \
  verifyWorkspaceSettingsSearchBrowser verifyPortableCataloguesBrowser \
  verifyAppSettingsGlassBrowser verifyKaiAioCohesionBrowser verifyKaiItemActionsMenu
```

Review actual captures side-by-side (ordinary/reduced/forced colours, wide and compact); don't copy baseline screenshot colours into an assertion if the intended material has changed. AIO's consistent translucent surfaces, visible warm/cool artwork, neutral controls, centered badge ink and readable focus are the reference, not a flat dark screenshot. Check menu dismissal, Escape/focus return, item actions, disabled/error/loading affordances, active rows, and caption strip clearance. Scroll/restart tests confirm saved profile state separately; throughput measurements do not prove those behaviors.

## Native Windows measurement and sign-off (separate evidence)

Current candidate CI compiles and tests the actual Rust native app/core, pinned mpv/FFmpeg and installer/updater boundaries. The native progressive-audio test checks real mpv advancement before EOF and seeking into gradually available bytes. To capture its existing synthetic startup timing logs on a staged Windows runner (no external music requests):

```powershell
Push-Location packages/desktop
cargo test --locked -p aiostreams-desktop-core --lib music_audio::tests::native_progressive_audio_decodes_before_transfer_completion -- --exact --nocapture --test-threads=1
Pop-Location
```

Record the decoder preparation and load-to-clock timing of the exact fixture codecs, repeat fresh process then warm process under matched host conditions. This proves native fixture decoder startup, not user-click-to-WASAPI, provider access or actual audible latency. Do not run `selected_track_normal_cold_start` with any copyrighted recording or live account; the synthetic/browser and native fixture lanes are sufficient for pre-release diagnostics.

The old [standard resize replay](../watch-standard-windows-resize.md) measures real Windows capture/IPC geometry for the **retired Direct Watch fixture**. Its report unit test remains useful, but the retired replay cannot certify current Kai AIO. Do not pass an old green native replay as the new AIO measurement. For current AIO, use the following controlled acceptance on an interactive Windows computer after the reviewed candidate has passed its CI gate:

1. Extract verified predecessor and candidate portable artifacts to fresh, separate folders. Record exact source revision and EXE SHA256, Windows/WebView2 version, display resolution/work area, physical window DPI (96/120/144), hardware/power mode, output device and animation/transparency setting. Match display and synthetic/disposable library data between arms. No personal accounts, private media or original installation changes. If a scale or quiet interactive host is unavailable, mark it **not tested**.
2. At 100%, 125%, 150% scaling (normal and accessibility reduction), use the same wide and compact restored sizes. On AIO Home, AIO detail/discover, Music Library and Vault, perform three mouse Maximize→Restore laps and one Minimize→Restore control lap. Record a single timestamped screen recording or trace per arm (rather than manual screenshots); use the first frame showing live, settled content at the target size as the measurement upper bound. Verify caption controls and artwork remain visible, click targets reachable and no screenshot-cover/black strip obscures live paint. Separately navigate with Tab/Shift+Tab, Enter, Space and Escape. If tracing is unavailable, report only functional observation, not invented milliseconds.
3. For first-track timing use the same generated **local silence WAV**, no provider URL. Write the exact fixture to a new disposable file using the command below, then import it in each portable profile. Test cold app launch, navigate to the seeded local library and Play. Then stop, close/reopen the playlist and play the next identical fixture. Time input → visible advancing playback clock as upper bound from trace; this does not prove audible output. Record actual action count and any retry. Compare warm/cold separately.
4. Exercise populated Library scroll/filter/return, Vault activation/completed-file action/retry, and AIO first visible artwork with the same fixture state and recording procedure. Confirm no unrelated provider requests, retained positions after returning, readable errors for missing/unavailable state, and focus/compact/reduced-mode behavior. Do not use real unauthorized providers or delete personal files.
5. Report raw timings, observed failures, whether evidence is hosted native fixture vs physical Windows, and which runs remain unavailable. A failed scale, non-moving scroll or missing playback clock cannot be interpreted as a quick successful trial. Keep QA recordings/logs as private evidence/Actions artifacts; release asset inventory remains only setup, portable ZIP and checksums.

Generate the same local-only fixture on the Windows computer (from the reviewed checkout; creates a new file and refuses to overwrite a file):

```powershell
$fixture = Join-Path $env:TEMP ('tsugi-silence-' + [guid]::NewGuid().ToString('N') + '.wav')
node --input-type=module -e 'import {silentFixtureWav} from "./packages/web/tests/music-performance-browser.mjs"; import {writeFileSync} from "node:fs"; writeFileSync(process.argv[1],silentFixtureWav,{flag:"wx"});' $fixture
```

Status at source-review stage: harness/source added; **no new build, timing measurements, live-provider checks or physical Windows sign-off yet**. Preserve this distinction until the actual corresponding evidence exists.

## Initial v1.1.3 baseline findings (27 December)

The official source tree was rebuilt with the pinned standalone flags and a matching Linux headless Chromium 131.0.6778.0. Both 2048×1124 and 1100×620 cross-hub fixture passes produced actual trusted navigation, usable-content, artwork and wheel measurements. Host scheduling and software rendering contributed substantial variance; these numbers are diagnostic, not native Windows targets. At wide width, warm median usable time for AIO→Music was 642.7 ms, Music→Reader 1619.7 ms, Reader→Vault 1460.0 ms and Vault→AIO 1403.1 ms. The corresponding narrow medians were 801.1, 908.6, 2433.3 and 1452.1 ms.

The separate 1,000-row wide Music test found a much stronger repeatable bottleneck: initial collection click→usable 9416.9 ms, warm median 6483.7 ms; first trusted keyboard input→playing 27845.9 ms, warm median 19580.0 ms. These are all-zero original WAV fixtures, not a live provider or actual audio-output measurement. The wide run finished its four samples and passed exact stream/clock/unrelated-source witnesses. The optional narrow Music continuation was stopped to focus on fixing the confirmed wide issue. The source review identified eagerly built per-row menu actions and hundreds of idle Radix trees. Reuse the already-established shared menu host and lazy action builders rather than add another dependency or reduce list functionality. Verify the 1,000 real rows, exact source-owned menu action and focus restoration before comparing the candidate.

The shared menu host alone reduced cold playback modestly (25.1s) but did not solve warmed playback (19.7s median). Deferring offscreen row layout on lists over 100 entries, without removing DOM rows, produced a repeatable reduction to 4.58s cold / 4.00s warm median input→playing, 5.07s cold / 4.81s warm median input→advancing clock. This is roughly 80% lower warm playback latency in the Linux software renderer. The original role-based readiness probe reported slower collection-open timings (17.7s cold / 12.9s warm median) on the contained rows. Because scanning a 1,000-row accessibility tree can itself force offscreen layout, the probe now targets the exact visible row directly; compare matched runs with the new probe before attributing the slowdown to users. No fixed latency threshold was introduced. The actual compact layout and keyboard-focus/last-row tests remain required.

The 1,000-row resize acceptance caught a separate Chromium grid behavior: shrinking a 1912px track table to 784px could retain the former grid auto-track width when offscreen row layout was deferred. Constraining the grid column and each row's inline dimension independently of its reserved block size corrected the issue in the targeted browser probe: 1912/1912px at wide, 784/784px at intermediate, and 358/358px at compact, with 64/64/104px row heights respectively. The actual first/last row controls remain aligned; the complete production-renderer regression remains the release gate.

Final production-renderer regression completed successfully after the inline-size fix: all 1,000 rows, first/final controls and duration alignment across 2048→900→440, compact 104px rows, real Tab focus, context menu/Escape and explicit queue action with unchanged playback/occurrence. No test weakened the geometry or behavioral assertions. Hosted native and physical Windows acceptance remain separate.
