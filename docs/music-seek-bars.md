# Music seek-bar themes

In **Player settings → Seek bar → Seek bar theme**, the existing five themes are joined by Ferric, Glass, and Splice. Wave remains the default; saved choices are not reset.

| Theme | Approved design |
| --- | --- |
| Ferric | Copper tape slats, amber fill, and a narrow metal playhead |
| Glass | Mint-lit tube with a frosted lens |
| Splice | Raised coral fill and elapsed time on the moving handle |

The approved Study 03 mockup defines the seek-bar treatments only. The app keeps its existing player layouts, playback, native range and keyboard controls. Where a timeline already labels both ends, Splice shows start and total duration, with elapsed time on the handle. Reduced motion and the reactive seek-bar toggle suppress the new audio-driven glow without changing seeking.

## 2026-12-07 development checkpoint

Compared the browser-rendered OFFCUT and compact bars with Study 03. An original local audio fixture verified settings selection, pointer and keyboard seeking, a live Splice timestamp, compact rendering and persistence after reload. Switching themes retained the same playback request. TypeScript, targeted lint and the 356-test Music workflow unit set passed locally. Integrated GitHub CI and physical Windows acceptance are separate. No installer or public release was requested.

## Regular theme: December 13 follow-up

The [approved correction for Regular](design/2026-12-13-installed-feedback.md) uses a 12 px theme-colored playhead and a 3 px line. Custom seek colors still apply. Keep it separate from Wave, Wave Line, Pixel and the other presets, and preserve native range controls.
