# December 11 test-installer feedback

Baseline: [TSUGI v0.1.24 Windows test installer](https://github.com/G1NYU/TSUGI/actions/runs/48733750481/artifacts/16497272909). The [v0.1.25 Windows test run](https://github.com/G1NYU/TSUGI/actions/runs/48757348338) contains the accepted follow-up. Neither build is a public release.

| Area | Acceptance |
| --- | --- |
| Home / Up Next | No purple edge strip. Preserve the selected checkmark, accessible row state, four media rail baselines, and glide in unrelated tab/filter groups. |
| Up Next artwork | Full-bleed Page Turn, fantasy, manga, and Last Train scenes when there is no title cover. Keep actual covers, posters, or album art when available. Scope the redesign to Home and Up Next; Reader shelf and Music library empty-state illustrations are unchanged. Vault uses File Room in its genuinely empty downloads panel, not in filtered or populated states. |
| Reader narration | Follow spoken text is on by default for Light Novels and reflowable EPUBs. Follow an actual Pocket clip; page in paginated EPUB, scroll in scrolling layouts. Wheel, paging, and selection pause following without stopping the voice. Resume following from the footer. The Audio setting persists the opt-out. PDF and fixed-layout EPUB retain their current capabilities. |
| Dropdowns | A 6 px filled marker with a 13 px end inset on native single selects, corresponding dot on custom choices, and reserved space for text. RTL mirrors the indicator; Windows forced colors can retain the native indicator. Keep disclosure/navigation arrows. |
| Appearance | Crimson Red and Graphite Charcoal follow the app accent setting and retain legible foregrounds and focus. |
| Music | Rocker plus Clutch, Float, Prism and Inkline; six original choices stay. Inkline is the default for an unset preference. Preserve approved control geometry, app accent, explicit saved choices, seeker, track source, and detached player. |
| Button motion | Add short, reversible hover/press states to shared high-value actions across the four workspaces, Home, and settings. Avoid shifting clickable areas or adding page transitions; respect reduced motion. |

Build gate: run exact source typecheck, lint, focused/full browser checks, and the normal Windows candidate gates before delivering an installer. Browser fixtures are not a physical Windows installation or a test of live providers. No publication or Discord announcement was started.

## Local verification

- The standalone web build includes the four byte-identical optimized scene assets. Home, modal Up Next, exact offline novel resume, and existing decor fixtures were exercised in Chromium. Real artwork takes precedence; reading progress and provider ownership are preserved.
- Rocker was exercised in the live test player, preview, compact mini-player, and detached player, with accent changes preserving the audio request and existing seek theme.
- Reader narration follow was exercised in Chromium with deterministic Pocket audio and the actual reader UI for paged EPUB, scrolled EPUB, and an offline Light Novel. Tests include reduced motion, manual override, resuming follow, and the persisted opt-out.
- Shared dropdown and accent settings were verified at desktop and compact widths, including RTL, keyboard operations, forced colors, and all 168 built-in palette/accent pairs. Representative motion checks exercised Home and all four workspaces; they do not imply a visual audit of every button or a physical Windows test.

## Approved Music and Vault artwork

Last Train is used for missing Music art in Home and Up Next; the empty Music playlist keeps the original cassette. File Room keeps the approved shelf composition and adds subdued green shadows to balance the warm lamp. It is used only when Vault has no downloads. Focused Chromium checks verified Home, Up Next, Vault at desktop/compact sizes, and the original Music library decor. The standalone bundle contains the exact images. Windows archive assertions check the active fallback assets and exclude retired runtime and probe files regardless of the next test label. See the linked v0.1.25 test run for Windows packaging status.

The selected Books fallback is Page Turn, with the original red book and window light, a man’s hand, a burgundy cuff, and blue jeans. Only the missing-cover thumbnail changes.

## Additional transport themes

Clutch and Float are included as requested. Prism implements the three luminous glass lenses from the supplied image. Sidecar and Facet remain unimplemented; Rocker and all six earlier options stay. With the three new themes, the ten-theme set passed web typecheck, focused lint, the 19 Music reactivity tests, chromium playback-bar clearance at four widths, expanded and compact transport geometry, and the detached player fixture. This was the earlier ten-theme checkpoint. The final candidate below includes the fourth reference.

## Locked v0.1.25 test candidate

The fourth reference is implemented as Inkline: unboxed, matched outline playback glyphs. The four newly approved styles are Clutch, Float, Prism, and Inkline, alongside Rocker and all six earlier options. Increased the bottom-player block padding and the transport/seek gap without changing playback or the shared workspace boundary. All eleven options passed the four-width clearance test (1,638×899, 1,024×640, 390×590, 320×520), with at least 15 CSS pixels vertically from the bar edges, 10 pixels horizontally, and 5 pixels between transport and seek controls. Typecheck, focused lint, 109 targeted tests, the production web build, and the expanded and detached Chromium playback suites passed. Windows packaging remains the separate installer gate in [run 48757348338](https://github.com/G1NYU/TSUGI/actions/runs/48757348338); see the [0.9 beta checklist](tsugi-0.9-beta.md) for what follows acceptance.

Inkline is the fallback for an unset transport preference. Saved choices, including an explicit Classic choice, remain selectable and are carried to the floating player. No cue, artwork, provider, or seek-bar preference is changed.
