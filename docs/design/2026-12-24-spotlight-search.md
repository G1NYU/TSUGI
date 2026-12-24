# Floating search — dark Spotlight

Source: the supplied Apple Spotlight React/CSS behavior reference, adapted directly to TSUGI's native floating search dialogs. This is the Operate visitor mode: the user knows what they are trying to find, so a clear input, immediate scannable results and reliable navigation take precedence over decorative effects.

## User-facing coverage

- Watch: existing search modal in Movies & TV, Discover, Anime Hub and calendar entries; all four scopes, saved-library handoff, best match, grouped title results, controller keyboard and nested card context menus.
- Shared local My Library: explicit saved-library action and the Ctrl/Meta+K palette for Music and Manga; exact saved Watch, Manga, Novel, Books, playlist and Vault targets, and existing provider handoff commands.
- Music's saved-library search: collections and tracks, Enter activation and Esc back to Library.
- AIO's provider search, Reader's global manga query, Music's provider catalogue search, Taste's terminal and Vault's download filter are in-page search surfaces rather than overlays; their behavior and design are deliberately unchanged.

## Four design/engineering passes

1. **Typography/surfaces (UI/UX Pro Max + Impeccable Operate):** inherit TSUGI's type family; use an enlarged search prompt, common concentric capsule radius, matte near-black shell with readable text regardless of theme, restrained icons and stable top-centre anchor. The first rendered draft revealed a legacy flat navigation rule flattening intended shortcut circles and a legacy Reader field width making the shared field occupy less than half the search row. The follow-up fixes the actual scoped rules, not unrelated flat icons elsewhere. The source reference's compact capsule is retained; the Watch idle panel floats without a surrounding card.
2. **Motion (Make Interfaces Feel Better):** bounded entry using transform/opacity, separate real shortcut pods that reclaim the input width on pointer exit and reveal on pointer re-entry or focus, sequential 30 ms pod entry, 160 ms placeholder shift when an empty field previews a shortcut, and a short results fade. No animation delays the search itself or replaces a typed query. No live SVG goo filter or full-window backdrop blur, no transform on the dialog containing the existing fixed-position context menus, no extra motion library. Native modal teardown remains immediate to preserve focus handoff. Reduced motion removes nonessential timelines and retains static selected/hover/focus cues.
3. **Keyboard/interaction:** preserve native modal accessibility, real labels, active media scope, existing debounce and search ownership. All local-library results now share directional keyboard navigation, including Home/End; Music Library uses the same boundary, scope remains local. Escape closes nested card menus before Watch search. Closing from the backdrop or Escape returns focus to the launcher. Mouse preview never starts a provider query; touch-only devices receive visible shortcut labels rather than hover-only affordances.
4. **Cohesion/performance:** one shared, locally-scoped dark Spotlight style and keyboard cue row; remove contradictory old blur/palette overrides and no longer mount the redundant search filter marker observer beneath already selected pills. No unrelated headers, sidebars, player controls, or provider algorithms altered. Existing tests are retained, with formerly theme-tinted blur expectations explicitly updated to the requested dark material and overlap-free round shortcut geometry added.

Reference exclusions: demo external links, fictitious Mac applications, replacing real typed text with a hovered result, and requiring hover to expose a keyboard/touch action are not product behaviors. The source uses composited filter blur over the whole panel; TSUGI intentionally uses bounded transform/opacity on the entry and an opaque matte near-black backdrop with the same visual hierarchy, to support the simultaneous performance request.

## Verification

The integrated production renderer compiled successfully. The actual rendered Playwright fixture tests passed:

- `verifyWatchSearchPalette`: all four Watch scopes, results and title groups; nested Escape, focus return, superseded-query rejection, 42-result overflow, dark shell across themes, forced colors/reduced motion, 56px round pods, and 10% playback sampling of entry and pod disclosure. Pointer exit recovers more than 200px of input width.
- `verifySharedPalette`: Music/Manga Ctrl/Meta+K, exact provider handoff, saved searches, geometry and focus restoration.
- `verifyLocalLibrarySearchBrowser`: stays local, rejects stale profile, directional/Home/End navigation, exact Manga/Novel/Playlist/Vault records.
- `verifyMusicLibraryLayoutBrowser`: wide/compact matte Music search, keyboard activation, artwork, layout at 1440/768/480, focus rings and keyboard creation. Previously separate rect reads during a responsive resize produced a false overflow failure; a single browser-frame snapshot after two rAFs preserves the same geometry assertions and passed on rerun.
- Targeted ESLint on the Watch component also passed after a typed structural identifier cleanup. The parent release gate runs the full checks separately.

Evidence is from the actual integrated renderer, not generated images. Screenshot filenames in the final evidence folder: `spotlight-idle-2560.png`, `spotlight-idle-390.png`, `spotlight-results-2560.png`, `search-results-390.png`, `anime-search-440.png`, `spotlight-motion-ten-percent.png`, `spotlight-pods-ten-percent.png`, `spotlight-music-idle-2560.png`, `spotlight-music-results-2560.png`, `spotlight-manga-results-390.png`, `spotlight-music-library-idle-2560.png`, `spotlight-music-library-results-390.png`. Full desktop and compact surfaces were visually inspected. Compact typed Music/My Library states preserve close clearance, keyboard cues and clean result hierarchy.

These are fixture-driven renderer checks, not physical Windows WebView2, controller hardware, or live-provider verification.
