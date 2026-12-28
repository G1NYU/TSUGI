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

## Windows follow-up — material, not merely a computed declaration (26 December)

The installed Windows screenshots showed charcoal search/actions/selected tabs and a dark caption strip, while existing settings selects and cards retained their warm translucent appearance. The reduced-transparency media-query fallback recreated the opaque search/action fill in Chromium. Treat a static ink tint over the already-softened ambient page wash like the existing settings select: glass in both media states, without adding a backdrop blur per control. Continue to disable actual backdrop filters on reduction and defer to forced system colours. Reader/Books inline library fields, Vault header and destination actions, and the shared media dock use the same static material; preserve modal/reader-overlay legibility. The reduced-transparency Music source sheet uses an opaque cover-derived tint and the same light dismissible scrim instead of a black curtain. Use the same low-opacity caption feather across every Kai workspace. Over bright, unsoftened item art, keep caption contrast with a localized soft shade behind the window controls, not a full-width dark cap.

Acceptance now includes emulated Windows reduced-transparency and ordinary media states, actual coloured synthetic artwork, caption gradient/frost, neutral static controls and shared dock plate at 1861×1096 and compact widths. Preserve the existing glass on popup/overlapping surfaces, primary and status roles, focus and hover. Inspect the painted comparison before packaging; do not treat a passing desktop-only computed-alpha assertion as the end of QA.

## Current visual benchmark

The installed AIO/Watch side is the maintainer's reference. For every cross-workspace pass, compare its actual artwork wash, neutral glass controls/cards, icon and label alignment, optical badge centering, feedback states and whitespace with Music (Discover/Search/Library/player/settings), Reader (manga/Books/Light Novels/settings), Vault and Home. Preserve the destinations' own compositions and task-specific content rather than cloning the Watch layout. Capture both practical Windows-size and compact views in ordinary and reduced-transparency modes, then inspect representative screens together. A neutral control over an ambient wash should pick up the wash's hue; a black or charcoal plate introduced by a fallback is a defect. True overlays and intentional semantic/primary surfaces retain their accessible roles. The caption must never introduce a full-width dark band over the active artwork; only the local native-control footprint may use a soft contrast aid over bright unsoftened art.


## Overlay cohesion and playback recovery — 27 December

Treat the App Settings split dialog, source dropdowns (including Music search), Reader/Vault utilities and all shared modal/menu primitives as part of the same AIO glass material contract. The Music sources masthead does not need a divider above its tab group. Keep a single frost on the floating surface, translucent nested cards and a light scrim; no charcoal header or bright mouse-focus rim. Preserve keyboard focus cues, forced colours and reduced-transparency handling. Reopen overlays over warm and cool artwork, not just an empty neutral canvas. Run real renderer verifiers at desktop and compact sizes.

Music playback recovery must distinguish a definitively unusable audio stream from a transient error or an account/permission issue. With fallback enabled, retry only matching recordings on other connected sources, bound attempts, preserve queue position, and offer readable retry/skip actions if exhausted. Test exclusively with synthetic media/bridge fixtures; no real service account or music is necessary.


## Visible-edge and gate acceptance — 27 December

A wrapper aligning to the page does not mean its visible content aligns. For each changed screen, measure the rendered **first artwork edge, heading ink, input text/icon, control face, numeral ink and row content** against the shared content guide that applies to that element, including internal padding, borders, hover/focus clearance and transforms. Compare the entire first viewport with the installed AIO/Watch reference; use native component geometry and not arbitrary screenshot coordinates. Inspect at reported Windows size (where applicable 1861×1096), 1440, and a compact 440px with representative long content, keyboard focus, normal/reduced transparency and the applicable active state. A visual exception must have a functional reason, not a compensating one-off offset.

For a horizontal shelf, assert the first visible cover shares the heading's gutter and the final reachable card meets the trailing gutter. Measure actual child bounds and scroll extent after artwork decodes, not just outer section boxes. For glass pixel checks, sample the full composited frame and isolate the probe response from glyphs or decorative art; keep the no-blur and opaque negative controls. A cropped raster can change the effect being measured.

Before packaging, rerun the affected **complete** verifiers and their neighboring shared-component checks on the exact candidate; inspect all changed surfaces, including those not in the maintainer's screenshots. A failing inherited check is an active blocker: reproduce against the previous source, fix the actual defect or demonstrate and correct an invalid measurement with a retained negative test, then rerun. Do not waive, skip, weaken, or postpone it merely because it also failed on the previous build. Report the scope of actual evidence, never that all UI is flawless or that browser fixtures prove Windows hardware acceptance.

## Maintainer-approved Music Discover — 27 December 2026

AIO Movies & TV is the composition reference, not merely a color/style reference. On desktop use the same full-bleed hero height, leading keyline, lower action baseline and trailing slide controls. One sharp, real provider artwork fades into the AIO linear-light wash; never stack a separate square sleeve or second blurred hero in front of it. Artwork that cannot be sampled keeps the active theme; never fetch another image just to manufacture atmosphere. The original square artwork remains intact in catalogue, library and player cards. Collections/history remain below the hero.

Artwork must feather continuously into the ambient wash on both the leading and bottom edges; use eased opacity ramps, not a constant-rate cut-off. Keep the centre sharp, preserve compact breadcrumb contrast over near-white covers, and use the painted-pixel comparison in `verifyMusicDiscoverLowerBrowser` (including the old-ramp negative control) on bright and saturated art. No additional dark cap or artwork layer.

The active track's real imported audio badge pack belongs between title metadata and actions. Open album/artist/player and Automix remain labeled. Library, Add to playlist and Discography are unboxed, centered 44px icon controls with accessible names, title hints, hover/focus feedback and the exact existing action handlers. Preserve the full badge geometry when browsing another slide without showing the active track's details. At compact widths, the selector centers independently beneath the content; protect action/selector reachability with the actual floating player present. Verify the one artwork, full-size wash, shared keylines, all badge labels, keyboard/dialog actions, long title, missing artwork and compact clearance in the real renderer, including AIO comparison. Do not approve a separate dashboard composition or a decorative pile of artwork.

## Music output quick picker

- Use the existing native WASAPI and browser output inventories, not a second routing implementation. The speaker control is available in the mini player, Listening dock and expanded player. Enumerate on demand, preserve exact device identity and never silently fall back to speakers. An explicit output change pauses playback; Resume preserves the same queue item and checkpoint. Bluetooth pairing remains a Windows operation.
- Verify exact routing, unplug recovery, System default, keyboard focus and the 320–1861px player surfaces with simulated audio devices. Physical Bluetooth routing on Windows remains a separate acceptance check.
