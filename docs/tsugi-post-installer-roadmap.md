# TSUGI overnight roadmap and brainstorm
Date: 2026-12-18 (Europe/Brussels). Active development follows the verified UI-cleanup installer. None of the follow-up work is in build #209. No public release is authorized.

## Checklist
- [x] Record the six workstreams, acceptance criteria, and delivery order.
- [x] Release gate: [build #209 verified](https://github.com/G1NYU/TSUGI/actions/runs/50217774905) and [Windows x64 setup delivered](https://github.com/G1NYU/TSUGI/actions/runs/50217774905/artifacts/17194584613) at 05:35 CET. All five jobs passed, including current-user and all-users installation, Beta 1 and same-version upgrade, and downloadable EXE verification. EXE SHA-256: `6c0a138048ed4e1192a7dff0febf56cf7503f629c8a8fa23e295cfac2aa857a9`. This is a test artifact, not a public release.
- [ ] PERF-1: record a repeatable Windows baseline for Movies Home (expanded hero on/off), AIO, Music, Reader and Vault; include cold/warm runs, scrolling near the hero and click-to-visible maximize/restore.
- [ ] HERO-1: isolate the hero regression with one-variable tests for artwork and blur, animations and observers, custom posters and rating badges; make the smallest measured improvement without flattening the design. Compare median and p95 on the same media and window size, and repeat across both hero configurations.
- [ ] CTRL-1: document Stremio's controller behavior as a reference and map a full TSUGI-only-from-the-couch journey; validate unplug/reconnect and reduced motion.
- [ ] CTRL-2: implement shared focus/navigation for hub switch, cards, menus, modal back, player transport and returning from playback. Verify on a real Xbox-compatible pad where available; use a Gamepad API fixture for repeat-timing and disconnect regressions, without calling that hardware verification.
- [ ] CTRL-3: build an Xbox-controller diagram in TSUGI's Player Settings visual language and a TV-distance on-screen search keyboard. Search needs A–Z, 0–9, space, backspace, done and cancel; consider a second language layout later, and keep normal keyboard input available. A selects, B backs out, D-pad/stick moves, shoulder navigation and seek need a conflict-free map.
- [ ] OFF-1: audit which current Watch/Stremio/AIO and other hub provider types are actually savable. Compare explicit offline grants, authorized direct downloads and unavailable sources; do not copy protection tokens, bypass DRM, or promise that every stream can be saved.
- [ ] OFF-2: reuse Vault for source-supported offline saves, size/space reporting, cancellation, and durable association with the title/episode. Verify a lawful fixture from supported provider through Save → Downloaded → restart offline → playback/resume → delete; unlicensed/live/unavailable cases explain why and allow ordinary playback.
- [ ] SYNC-1: verify Komikku's actual supported sync contract and license from its upstream source. The success path uses only Komikku on phone and TSUGI on PC, with no second mobile app.
- [ ] SYNC-2: implement the supported pairing/data flow if the protocol permits; test both directions, out-of-order progress, differing source IDs, offline conflict, and no credentials in logs. If Komikku exposes no safe interoperable progress contract, document what works (chapter vs page), do not label one-time import as sync, and continue the other tracks.
- [ ] NUV-1: use Nuvio as behavior reference, not a code transplant. Expand Home catalogue browsing beyond its initial list with next-page, retry, filters, keyboard focus restoration, and per-profile remembered state.
- [x] NUV-2: retained existing per-profile Home order, visibility and pinning. The full #209 browser run verifies moving pinned rows, keeping focus and visibility, persistence after restart, and reset at 390px. The existing `watch-search.test.ts` profile-isolation test passed on the same baseline (16/16 Watch unit tests). Optional Stremio catalogues remain an independent opt-in; no duplicate layout settings were added.
- [ ] NUV-3: search settings across hubs with hub context and exact destination/focus rather than a second settings UI.
- [ ] QA-1: independent review plus desktop/compact Playwright screenshots for new surfaces, actual-state measurements, project typecheck/lint/tests, and separately identified Windows/device/provider verification.
- [ ] DOC-1: update repository roadmap, progress, handoff, user-facing README/changelog as warranted and affected feature/QA docs; leave unrelated or vendor Markdown unchanged. Keep this box open until the integrated result is documented. Every checkmark gets a test/log/screenshot/commit/artifact reference.

## Parallel work once the installer is delivered
1. Separate performance and hero reviewers: PERF-1 and HERO-1. Avoid simultaneous CPU-heavy measurements. Measure first before changing render paths, use Music/Reader for controls, compare UI under real load and rate continuous versus worst stalls.
2. Controller agent: CTRL-1–3. Own controller/settings/search integration, do not edit Watch Home hero files. Use Player Settings as the visual reference, comfortable focus spacing and reduced motion; no prototype controls.
3. Offline agent: OFF-1–2. Reuse Vault and a native authorized download path if present. Never treat a successful online stream as permission to save.
4. Reader agent: SYNC-1–2. Verify supported transport before deciding implementation. Keep library/source IDs and tokens private, distinguish tracker chapter sync from exact page progress.
5. Nuvio agent: NUV-1–3. Start with read-only audit; coordinate source ownership before touching Watch. Avoid conflicting edits; can begin with settings discoverability.
6. Root integration and independent QA: pin base SHA; assign separate worktrees/paths; integrate small independently reversible changes; inspect screenshots for cohesion and gather actual evidence before ticking boxes. No new build until all selected checks pass.

## Design choices to test
- Controller: directional nearest-neighbor focus over the existing visual layout, not a second touch-first UI. Home focuses last card on return; buttons retain stable hit areas. Keyboard is a temporary overlay and gives focus back to Search.
- Offline: only show Save when available, with an explicit reason when unavailable. Download progress is visible in Vault and on the item, with one clear Downloaded state, no extra divider stacks.
- Komikku: prioritize a supported one-time setup and ongoing two-way sync. Keep exact page resume only if both sides expose reliable chapter/page identity.
- Performance: compare hero states with unchanged sources, viewport and profiles. Report actual frame pacing, long tasks and click-to-visible latency, not a claim that one implementation detail alone explains the issue.
