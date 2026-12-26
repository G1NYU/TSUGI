# TSUGI visual QA loop

Keep the released Windows installer immutable. Use a normal descendant of the current release source. This loop renders the **real Kai renderer in Chromium**, with synthetic provider/native-bridge fixtures and no personal accounts, media, profile, or network credentials. It is not a substitute for WebView2, native DPI/caption and actual installed-build acceptance.

## One-time setup

Install the repository's pinned dependencies and build its standalone renderer, as in [maintainer guide](../MAINTAINER-GUIDE.md). Install the Playwright version used by release CI into a separate temporary directory, not the project lockfile. E.g. PowerShell:

```powershell
$qa = Join-Path $env:TEMP 'tsugi-playwright'
npm install --prefix $qa --no-audit --no-fund --no-save playwright@1.58.2
& (Join-Path $qa 'node_modules/.bin/playwright.cmd') install chromium
$env:TSUGI_READER_PLAYWRIGHT = Join-Path $qa 'node_modules/playwright/index.mjs'
```

On Linux/macOS, use `npm install --prefix /tmp/tsugi-playwright --no-save playwright@1.58.2`, run its `node_modules/.bin/playwright install chromium` and export `TSUGI_READER_PLAYWRIGHT=/tmp/tsugi-playwright/node_modules/playwright/index.mjs`. If a compatible browser is already available, `TSUGI_READER_CHROMIUM` may point to its executable. Python is already a project prerequisite. Keep all test data disposable.

## Every UI repair

1. Reproduce in the actual renderer using the matching fixture, at the reported width and a compact width. Capture before changing code if feasible. Check neighboring states too.
2. Edit the owning component/CSS rule, not a series of screenshot-specific overrides. Preserve existing behavior, focus, active state, themes and shared controls.
3. Rebuild the renderer from the exact patch (`TSUGI_EDITION=kai`, `TSUGI_DISTRIBUTION=tsugi`, `TSUGI_READER_WEBVIEW_TRIAL=1`, `TSUGI_MEDIA_PLANNER_PREVIEW=1`; use `pnpm -F @aiostreams/web build:standalone`). The runner intentionally does **not** build or install anything. Do not commit i18n regeneration caused only by a local validation build.
4. From the repository root, run `node tools/visual-qa/run.mjs`. It defaults the test process to the Kai/TSUGI edition and distribution (explicit environment overrides remain supported), starts a disposable loopback preview, uses the existing Playwright search + Tape Deck/lyrics checks, writes screenshots to a temporary directory, and returns a failing exit code if either verifier fails. No manual screenshot collection.
5. For other screens, supply existing verifier names, e.g. `node tools/visual-qa/run.mjs verifyKaiRetainedHubs verifyBooksCarouselBrowser`. To run the complete music layout verifier, pass `verifyMusicPlayerLayoutBrowser` explicitly (the default quick loop uses its Tape-only path). Set `TSUGI_DESIGN_SCREENSHOTS` to keep evidence in an explicitly chosen private location. Inspect the screenshots visually *and* check the assertions; neither alone is final design approval. Compare stable fixture images/diff geometry, not volatile live-provider content or animated timestamps.
6. Fix findings, rerun the focused checks, and report a concise change list plus evidence. Add a regression assertion each time a previously approved design rule breaks. Include the relevant verifier in the next source/release gate. Only ask the maintainer to review ambiguous taste decisions or physical Windows-only behavior; do not make them rediscover routine spacing, contrast, stray surfaces or misalignment.

## Music feedback, 26 December 2026

- Search rows should not paint alternating opaque bars over the artwork/atmosphere. With hover and keyboard focus, a subtle tint is still visible; the current track keeps its accent/tint and semantic marker. Reader chapter bands and unrelated table styles are unchanged.
- Expanded Lyrics transport has no full-width horizontal divider. Do not remove progress rails or meaningful interactive borders.
- Tape Deck's `Side A` and playback state share a horizontal centerline. Preserve printed label geometry and transport behavior.

Checks live in `music-search-history-browser.mjs` and `music-player-layout-browser.mjs`: idle transparent rows, hover/focus/playing feedback, current-track translucency, divider width, tape label centerline, viewport fit and playback continuity. Captures include the reported 2048×1124 dimensions and 440×900 compact view. The optional native Windows acceptance remains separate; no installer was produced by this pass.

## Proactive cross-workspace pass

See [26 December audit and regression evidence](design/2026-12-26-proactive-visual-pass.md). For a wide sweep, use the existing retained-hubs, Home, video detail/filter/playlist/handoff, Music Discover/settings, Vault glass, Books carousel and Reader hero verifiers. Inspect representative desktop and compact captures, reproduce suspected defects with measured assertions, then re-run affected and neighboring screens. Treat native Windows rendering and provider-specific artwork as separate evidence.

## Installed-build feedback — shared glass and optical centering (26 December)

The maintainer's 1861×1096 Windows captures establish the following continuing acceptance criteria, **not** per-screen exceptions:

- Count badges: zero, one-, two- and multi-digit counts use the same material and genuinely centered numeral ink (measure the loaded font's actual glyph bounds, not only CSS line-box centering). Check heading and compact badges in Music, Settings/source tabs, search, Reader/Books, Watch and Vault. Keep the original hit target and rim; longer numbers may grow horizontally. Review at the reported width, compact width and Windows DPI when available.
- Ambient surfaces: ordinary neutral Settings actions, selected nav items and native sort/select triggers use subdued translucent ink-based fills so warm/cool artwork remains visible. Opaque appearance is reserved for intentional contrast, accessibility fallbacks and primary/status actions. Do not blanket recolor the application or introduce an expensive refraction shader. Check default and unboxed modes, dark/light palettes, hover/focus/selected/disabled states and reduced transparency/forced colors.
- Music track surfaces: the Search, Library playlist/album/songs/recent, remote collection and queue rows share translucent idle/hover/focus/current material. Keep meaningful semantic playback markers and legible text; do not hide the ambient canvas behind the old solid row tokens. Check active playback using only synthetic bridge/album art fixtures.
- Drawer: a light dismissible scrim preserves recognizable artwork, with the drawer's single frosted surface; its header and tabs sit above the scroll viewport so they never repaint a black rectangular band. Inspect the opened drawer on a colorful playing-track backdrop **and** an empty source state. Ensure keyboard order, Escape, the close affordance and compact overflow work.
- Provider marks: use the existing authentic provider asset at the common heading/icon geometry (Refract included); no redrawn pseudo-logo or extra brand art.

Every candidate must include the actual `verifyMusicLibraryLayoutBrowser`, `verifyMusicSearchHistoryBrowser`, `verifyMusicSettingsDrawerDensityBrowser` and `verifyKaiAioCohesionBrowser` alongside the existing current Kai gates. Review neighboring rendered captures (Reader/Books, Vault, AIO details, other Music views), including hover and selected states; record measured deviations and fix the shared owner before asking for another screenshot. A passing headless renderer still does not certify local WebView2/DPI/GPU rendering or all live-provider states.
