# Movies Home: isolated AIO comparison
This research branch changes only the direct Movies & TV Home experiment. It does not queue or replace a Windows installer, change saved appearance or account settings, or change the default Home on the installer branch. Use a disposable fixture or portable profile for comparisons. The full AIO-frame mode is the default only on this research branch.

| URL query | What runs |
| --- | --- |
| No query | Fully featured Watch Home inside the shared AIO pinned hero, backdrop, and nested scroll viewport. Compact windows get a single page scroller. |
| `?watchHomeControl=bare` | Plain AIO-style shelves: shared `useNear`, `MediaRow`, and `PosterCard`. TMDB Popular and up to six explicitly enabled addon rows, no Movies hero, ratings, custom posters, Continue Watching enrichment, launchers, or Movies poster styling. |
| `?watchHomeControl=aio-hero` | Same shelves and data, plus the same fixed hero frame, nested masked row scroller, backdrop, focus/rest debounce, and `ScrollRoot` used by AIO. No Movies carousel timer, title-detail fetch, or automatic trailer in the control. |
| `?watchHomeControl=current` | Existing Movies Home from the same commit, in the same standalone shell and using the same profile/account. |

All modes retain the existing Stremio import, profile-scoped catalogues, title routes, search, and playback adapter. This does not implement Stremio credentials in the AIO/Jellyfin session or replay a live account. The separate branch makes the scroll treatments comparable without changing AIO's data source.

## Feature parity gate
- Keep the single Watch catalogue and profile owner. AIO provides only the shared layout, backdrop/shade and scroll/admission behavior; it never becomes the Stremio or TMDB data owner.
- Preserve Continue Watching, exact Next Episodes, progress, card menus, favourites, queue, Search, Home controls, saved order/hide/pin actions, and the Cinematic Hero toggle. Keep manual featured selection and pause/rotation, dedicated logo and fallback artwork, and existing View title/Resume actions.
- Preserve both Popular shelves, Discover, Streaming Services and Genres, regional selection without a badge, provider panel pagination and close/focus return, and appearance options. Addon catalogue opt-in stays off by default; enabling it preserves source attribution, paging, retry, pause, Show more, source-aware title opens and existing playback.
- The underlying Win32 executable and Restore frame guard are unchanged. Test actual Windows input and visually compare scrolling away from the hero and Restore separately, with no five-minute wait. Do not equate browser verification with Windows performance.
- Keep the official installer lane and installed profile untouched. Any portable test copy is separately named, the .portable marker is retained, no personal data is bundled, and the experimental renderer and verified native carrier have separate provenance.

## Earlier stripped-down control
The last user-reported smooth v0.1.20 resolves to [21307e0](https://github.com/G1NYU/TSUGI/commit/21307e031e930c6a8caaa32d4892a375acc39a95). It already had the Movies cinematic hero and rotation, so the hero's mere existence is not the regression. The first useful comparison is bare vs. AIO hero vs. current using the same catalogs/settings and window; start with the wheel crossover from the hero and never compare different poster feeds. If the current-only slowdown reproduces, add just one of these to the AIO arm: configured artwork ([ce81607](https://github.com/G1NYU/TSUGI/commit/ce81607f7f76)), then rating wrappers ([a26221f](https://github.com/G1NYU/TSUGI/commit/a26221f1b79f)), then the illustrated launchers and other Home controls. Keep the Windows Restore/frame guard ([c3fbace](https://github.com/G1NYU/TSUGI/commit/c3fbace31bca)) on a different comparison; [earlier measurements](movies-home-performance-audit-2026-12-18.md) isolated a native wait there. No historical commit is a confirmed cause just because it falls in this range.

The controlled pre-fix Windows five-minute run did not reproduce sustained scroll lag. Use the same dataset and device for the three arms before claiming a winner; do not make separately packaged installers for each arm.
