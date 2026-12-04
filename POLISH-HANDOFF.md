# TSUGI app-wide finish pass

## Visual contract

A cinematic, tactile media library, not separate products. Keep the approved TSUGI rail and wordmark, artwork-led Watch/Anime/Reader and exact OFFCUT HTML geometry, real fonts, transport glyphs and audio features. Shared command surfaces use existing theme tokens, readable density, visible keyboard focus, purposeful icon boxes and quiet separators. Service marks identify real services; navigation glyphs remain original TSUGI. Do not introduce new fonts, icon packages, remote logo lookup, invented metadata, generic gradient decoration or substitute for user-approved HTML. Apply Impeccable Operate/Experience modes and Unslop (Damir Sokolovsky / @heydamir, CC BY 4.0), with approved references taking precedence over generic style heuristics.

## Evidence and scope

Baseline: 09f9896606e6dcd73b932ffae8712aa189ea77d0 on research/s27-native-music-transport. Reviewed actual integrated browser screenshot sheets from artifact at 06b6bb1 (shell, Watch, Reader, Vault, settings, OFFCUT), plus earlier captures. Synthetic fixture artwork is not a real user's library. Initial audit is sampled, not exhaustive. Baseline corrected shared OFFCUT font checks independently; no polish source on baseline. New branch uses separate workflow concurrency, no release deployment.

| Stage | Surface | Evidence / acceptance | State |
| --- | --- | --- | --- |
| P1a | Shared shell, search, source sheets | 390px Watch overlay currently wraps close onto second row; reader search field has better definition. Source modal keyboard guard omitted ARIA dialogs. Verify one sticky row, 40/44px targets, clear focus, Escape/menu behavior, Tab wrapping and no Ctrl+K leak. Preserve current rail geometry. | Implemented, integrated verification pending |
| P1b | Provider identity | Actual bundled Refract/Nuvio marks already exist and decode. Consolidated pinned native music and Spotify marks, preserved actions; fixed-size failure artwork fallback. Verify rendered marks, fallback and theme contrast. | Implemented, integrated verification pending |
| P2 | Watch/Movies/TV/Anime | Compare approved selector HTML, actual formatter/badge grids, hero controls and trailer transition; inspect episode navigation and metadata; verify actual desktop and narrow screenshots and provider marks. | Pending |
| P3 | Music | Preserve accepted OFFCUT reference. Inspect Discover/LISTEN/INK/Library/Search/collection rows, title wrapping, consistent icons, keyboard actions, native controls and all player layouts. No cosmetic changes to accepted composition without evidence. | Pending |
| P4 | Reader, Vault, Settings, onboarding | Inspect source artwork, search/loading/empty/error states, chapter/settings navigation, compact utility alignment, accessibility and provider connection states. | Pending |
| P5 | Integrated acceptance | Review full before/after actual screenshots at 390/720/1440/2560 where supported, all themes and keyboard flows, lint/typecheck/unit/build/browser suite, then coordinate cumulative Windows evaluation. | Pending |

## Gates

Do not mark polish complete without integrated actual-render evidence. Full app checkout/build unavailable in current local sandbox (GitHub DNS/pnpm unavailable); CI must verify TSX and browser behavior. Independent baseline validation and packaging remain on the existing research branch until explicitly integrated. No changes to stable/main, release, installer or provider transport.

## P1b identity and provenance

Pinned actual paths: https://github.com/simple-icons/simple-icons/tree/b272c440b09ea0d2518bc5f3f27bfd028382dcde/icons (CC0; trademark rights remain with owners). The existing third-party notes cover the Simple Icons paths and existing Refract/Nuvio provenance. YouTube Music marks now share one component across Music sources and Vault; SoundCloud gets its authentic mark and the original Spotify track link has the Spotify mark without changing the accessible name or href. Existing bundled Nuvio/Refract and already-requested Eclipse store artwork use a fixed-size failure fallback; do not make a new lookup or request additional remote artwork. Added actual mark assertions to the Music source and imported-playlist browser flows. Failure-state and theme visual signoff remain pending.
