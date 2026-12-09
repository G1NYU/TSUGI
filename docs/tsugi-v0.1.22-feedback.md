# TSUGI v0.1.22 candidate: acceptance feedback

This update applies the six annotated Music, App settings and Watch screenshots received after the initial combined Windows test installer. It keeps that candidate's earlier roadmap, playback and reader changes in the build. The original screenshots are not included in the repository.

| Surface | Acceptance criteria |
| --- | --- |
| Music sidebar | Three saved albums by default; show all, return to three or collapse the album list completely without hiding Saved tracks or personal playlists. Keyboard navigation and compact rail remain usable. |
| Music Search | Space between the heading, My Library and the search form. Search input and submit stay aligned at desktop and compact widths. A Saved label does not shift artwork in the results shelf. |
| App settings → Connections | Source Health starts closed each time App settings opens. The full report and workspace shortcuts remain available with a keyboard-accessible disclosure. Opening or closing it does not probe sources. |
| Watch → Favorites / My queue / Watch history | One heading per page using the active accent, a shared larger poster grid and labeled X buttons over the posters. Watch history opens with local progress automatically, retains removal confirmation and existing episode / tracking actions, and only uses already cached images (no new provider lookup by history). |

Browser coverage: `music-release-feedback-browser.mjs`, `watch-collections-browser.mjs`, `source-health-browser.mjs`, plus the existing Watch addons and support-summary flows in `reader-browser-smoke.mjs`. Fixtures exercise UI and navigation; they do not substitute for installed Windows acceptance of this revised candidate. Packaging alone does not publish to GitHub or Discord.
