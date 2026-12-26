# Cross-workspace visual QA — 26 December 2026

Source baseline: [683df73](https://github.com/G1NYU/TSUGI/commit/683df7321b19089687b728770d0f39e09cfc6f68), a normal descendant of released v1.1.2 with the Music visual repairs. No release, installer, account/profile or playback change.

## Findings and repairs

| Actual rendered finding | Root cause / repair | Regression evidence |
| --- | --- | --- |
| Bright film art washes out Minimise, Maximise, Close and the workspace settings shortcut. | The original 48%-to-transparent titlebar scrim ended within the caption hit area. Use a deeper, feathered narrow frost on the existing shared titlebar; compact AIO detail routes without that titlebar reuse its scrim on the artwork. No new opaque titlebar, caption buttons or layout. | Existing bright artwork fixture now samples rendered pixels beneath the actual icon bounds. Desktop native icons improved from ~1.07:1 to 8.24:1; workspace settings reaches 3.69:1. Compact native icons reach at least 10.80:1. All exceed the 3:1 non-text target; synopsis still passes 4.5:1. |
| Music Discover and Anime Music scrolling foreground text/artwork remained sharp behind native caption shortcuts, including at 440px. | Apply a small shared titlebar backdrop blur and fade outside the native control footprint; reduced-transparency and forced-color alternatives remove the blur. | Inspected actual wide and compact scrolled Music captures. Existing Discover and dock frost verifier checks the new titlebar blur/fade, reduced-transparency fallback, no separator, unchanged artwork framing, interactive hit geometry and real playback continuity. |
| AIO playlist detail back and icon action controls were 32px, Play 40px, Close 44px, and the back control began 4px left of the action gutter. | Reuse the drawer's existing 44px control token, align header/action edges, and permit wrapping when long labels need space. | Detail checks now measure equal 44px height, square icon/back controls, shared centerlines and matching leading/trailing edges at 2048 and 440 pixels. Existing creation, keyboard order, Escape, close, and focus evidence retained. |

The first and third new regression assertions failed on the exact baseline before implementation. The focused final assertions pass on the rebuilt renderer. The bright artwork witness uses the actual compositor and a synthetic image, not a favorable dark screenshot. No change was made to intentional focus outlines, shared rail baselines, catalogue composition, or media transport.

## Audit coverage

Baseline: 149 captured screenshots from 11 passing real-renderer verifier scenarios, including retained Music, Manga/Read, Books, Light Novels, Vault, Home dock, AIO detail, page filters/Activity/Favourites, playlist drawer, server handoff, Music Discover/Anime/Library/settings and Books carousel/Reader hero. Reviewed representative wide, compact and interaction captures; did not claim every route, theme, provider or installed Windows state was audited.

After changes: 82 screenshots and five successful focused scenarios (detail readability, playlist drawer, Music Discover, retained hubs, Vault glass/search). Actual shared rail baseline, portrait and landscape fit, reduced transparency, hover, keyboard interactions, and 320–2560px Discover cases are retained. The final source-only renderer was built successfully with the existing standalone flags. No new dependencies or workflows.

Reproduce using the existing [visual QA loop](../tsugi-visual-qa-loop.md):

```sh
node tools/visual-qa/run.mjs verifyKaiDetailReadability verifyKaiPlaylistDrawerBrowser verifyMusicDiscoverEntryBrowser verifyKaiRetainedHubs verifyKaiVaultGlassSearch
```

The next release needs the normal exact-source CI and native WebView2/Windows physical validation. Other screen/state combinations remain open for subsequent targeted review; do not make cosmetic changes without a reproducible defect.
