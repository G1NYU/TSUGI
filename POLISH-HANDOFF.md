# TSUGI app-wide finish pass

## Visual contract

A cinematic, tactile media library, not separate products. Keep the approved TSUGI rail and wordmark, artwork-led Watch/Anime/Reader and exact OFFCUT HTML geometry, real fonts, transport glyphs and audio features. Shared command surfaces use existing theme tokens, readable density, visible keyboard focus, purposeful icon boxes and quiet separators. Service marks identify real services; navigation glyphs remain original TSUGI. Do not introduce new fonts, icon packages, remote logo lookup, invented metadata, generic gradient decoration or substitute for user-approved HTML. Apply Impeccable Operate/Experience modes and Unslop (Damir Sokolovsky / @heydamir, CC BY 4.0), with approved references taking precedence over generic style heuristics.

## Evidence and scope

Baseline: 09f9896606e6dcd73b932ffae8712aa189ea77d0 on research/s27-native-music-transport. Reviewed actual integrated browser screenshot sheets from artifact at 06b6bb1 (shell, Watch, Reader, Vault, settings, OFFCUT), plus earlier captures. Synthetic fixture artwork is not a real user's library. Initial audit is sampled, not exhaustive. Baseline corrected shared OFFCUT font checks independently; no polish source on baseline. New branch uses separate workflow concurrency, no release deployment.

| Stage | Surface | Evidence / acceptance | State |
| --- | --- | --- | --- |
| P1a | Shared shell, search, source sheets | 390px Watch overlay currently wraps close onto second row; reader search field has better definition. Source modal keyboard guard omitted ARIA dialogs. Verify one sticky row, 40/44px targets, clear focus, Escape/menu behavior, Tab wrapping and no Ctrl+K leak. Preserve current rail geometry. | Implemented, integrated verification pending |
| P1b | Provider identity | Baseline marks decoded; P1 introduced Refract decode failure at line 3065. Restore local eager loading/20px dimensions while preserving remote fallback. Verify actual rendered marks, fallback and theme contrast. | Recovery implemented, rerun pending |
| P2 | Watch/Movies/TV/Anime | R4 reference and actual selector/hero inspected; sticky Back/Refresh, 8px actions, narrow row alignment, hero strip clearance. Preserve exact formatting, theme and native playback. Inspect remaining episode navigation and metadata states; verify integrated screenshots. | P2a masthead-interception recovery implemented; P2b implemented; cumulative integrated verification pending |
| P3 | Music | Preserve accepted OFFCUT reference. Inspect Discover/LISTEN/INK/Library/Search/collection rows, title wrapping, consistent icons, keyboard actions, native controls and all player layouts. No cosmetic changes to accepted composition without evidence. | Pending |
| P4 | Reader, Vault, Settings, onboarding | Inspect source artwork, search/loading/empty/error states, chapter/settings navigation, compact utility alignment, accessibility and provider connection states. | Pending |
| P5 | Integrated acceptance | Review full before/after actual screenshots at 390/720/1440/2560 where supported, all themes and keyboard flows, lint/typecheck/unit/build/browser suite, then coordinate cumulative Windows evaluation. | Pending |

## Gates

Do not mark polish complete without integrated actual-render evidence. Full app checkout/build unavailable in current local sandbox (GitHub DNS/pnpm unavailable); CI must verify TSX and browser behavior. Independent baseline validation and packaging remain on the existing research branch until explicitly integrated. No changes to stable/main, release, installer or provider transport.

## P1b identity and provenance

Pinned actual paths: https://github.com/simple-icons/simple-icons/tree/b272c440b09ea0d2518bc5f3f27bfd028382dcde/icons (CC0; trademark rights remain with owners). The existing third-party notes cover the Simple Icons paths and existing Refract/Nuvio provenance. YouTube Music marks now share one component across Music sources and Vault; SoundCloud gets its authentic mark and the original Spotify track link has the Spotify mark without changing the accessible name or href. Existing bundled Nuvio/Refract and already-requested Eclipse store artwork use a fixed-size failure fallback; do not make a new lookup or request additional remote artwork. Added actual mark assertions to the Music source and imported-playlist browser flows. Failure-state and theme visual signoff remain pending.

## P1 recovery / P2a — Watch selector and hero commands (2026-12-04)

[OFFCUT baseline run 47275027309](https://github.com/G1NYU/TSUGI/actions/runs/47275027309) at 09f9896 passed every job step, including the complete integrated browser suite. [P1 run 47276027858](https://github.com/G1NYU/TSUGI/actions/runs/47276027858) at 5bc3d14 passed typecheck, lint, 203 units, standalone build, and the Watch formatter/hero interaction checks before failing at stremio-addons-browser.mjs:3065 (Refract img.decode EncodingError). The only relevant source change is the shared provider image wrapper's newly deferred loading. Restore eager loading, explicit 20px intrinsic sizing and the original local referrer behavior for bundled marks; retain lazy loading/no-referrer for remote registry images and the fixed-size error fallback. Exact cause still needs integrated confirmation. Keep original actual-decode assertions.

Reviewed approved R4 tsugi-stream-selector-preview.html and actual wide/narrow Watch formatter and inline hero captures. R4 specifies a 56px top bar, 8px rectangular controls, and narrow end-aligned actions; real long fixture text showed inaccessible scrolled-away Back/Refresh, and trailer status started at 28px inside the reserved native strip. Implement sticky top bar with scroll clearance and compact breadcrumb behavior; align action geometry in both title/in-player lists without altering formatter text, sorting, badges, preferences, playback grants, or theme colors. Place the trailer rail 8px below the reserved native strip, calculate remaining video space from actual slot offset, and retain the existing controller and native fallback. Add browser assertions for scrolled hit targets, rectilinear controls, native strip clearance and actual eager bundled icon decode. Integrated verification pending. No new dependency or release/Windows package changes.


### P2b detail follow-up

Candidate adds a 440px episode-column container query, localized singular season label, and browser assertions for narrow copy/action geometry and unchanged episode identity. Isolated Chromium layout probe passed eight content widths (240–960px). P2a completed with masthead interception; cumulative recovery now includes this change. Actual application screenshot and integrated suite still required.

## P2a recovery — measured masthead clearance (2026-12-04)

[Run 47277809844](https://github.com/G1NYU/TSUGI/actions/runs/47277809844) passed typecheck, lint, 203 units and production compilation, then failed the automatic trailer Pause action. The actual Playwright trace reports that `header.tsugi-watch-hub-header` intercepts pointer events. Moving the rail below the native strip alone placed it under the higher-stacking hub masthead. The correction measures the actual masthead bottom, hero offset and native strip together; computes rail and video frame as one geometry state; observes masthead resize; reserves an 8px rail clearance and 16px bottom clearance. Keep the existing frame-width threshold and full-player fallback, no z-index escalation or playback changes. Existing browser transport checks are retained; add actual hit-testing of every inline button/slider and masthead clearance. Include the already prepared episode layout commit ceb0d9c in cumulative validation now that the previous run ended. Refract decode recovery and P2b integration remain unverified. No stable branch, release, installer or dependency changes.

Isolated Chromium reproduction (not integrated app): original 48px rail under an 81px masthead at y64 intercepts all five controls. Corrected equation passed five inline cases (1600/1920 widths, 40/56px strips, 81/112/144px mastheads, LTR/RTL) and two constrained cases correctly returned zero inline width. Integrated native interaction and artwork decode remain pending.
