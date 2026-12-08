# TSUGI: anime music, Asian drama, AMVs and light novels

Maintainer scope, 2026-12-08. This is the next release roadmap, not a feature announcement. TSUGI remains four workspaces: Watch, Listen, Read and Vault. Give the new collections a home within those workspaces instead of adding four more global destinations.

## What EverythingMoe covers and where TSUGI fits

The [EverythingMoe directory](https://everythingmoe.com/) groups media, apps, discovery and community services. Our primary fit is **Apps**; it is not necessary to imitate the entire directory or claim a listing.

| Directory areas | TSUGI scope |
| --- | --- |
| Anime, Manga, Manhwa | Keep existing Watch and Reader flows. Recheck search, linked sources, lists and continuity. No replacement providers. |
| Donghua, Schedule, Database | Check current discovery/catalogue and schedule coverage using exact title IDs. Keep differences visible; do not claim a standalone donghua catalogue until verified. |
| Music | Add the **Anime Music** area in Listen, led by theme songs, not a general popularity chart. |
| Drama | Add **Asian Drama** within Watch, with source-aware episode discovery and tracking. |
| AMV | Add a dedicated collection in Watch, connected to Anime Music by anime title where verified. |
| Novel | Add a **Light Novels** shelf in Read for saving, tracking and attaching local editions. |
| Download, Western, Tools | Keep Vault, local media and existing Reader tools. Do not reopen paused downloader expansion or widen content access with this release. |
| Games, Gacha, Quiz, Trends, Guides, Imageboards, VTuber, Cosplay, Forums, adult listings | Not new TSUGI product areas. Write only the setup guides users actually need. |

## Ordered delivery

| ID | User-facing outcome | Acceptance gate |
| --- | --- | --- |
| OT0 | Carry forward Artist header spacing, the Vault folder picker, and the current Reader exact-ID work. Remove the bottom ListenBrainz chart and its Discover-triggered fetch; keep provider shelves, recommendations, Now Playing and intentional metadata searches. | Exact source and CI recorded. Vault folder clearly described as shared by new local Vault and Watch downloads, never TorBox or old jobs. Test folder with spaces, cancel, queue, Open in Explorer, and persistence after relaunch. No invisible network call to the removed weekly chart. |
| OT1 / P2.4/B5/G2 | Reader auto-tracking: one app-owned provider sign-in, choose a default, update completed whole chapters on existing account entries. Continue independent work while registration or live test approval is pending. | [Existing tracker safety and acceptance contract](reader-tracker-delivery.md#sign-in-once--current-acceptance-plan); no past-progress upload, no title-only guess, no silent remote additions. Re-read same verified account, exact title and progress. Source switch does not retarget an old queued update; require a new verified local completion on the new source. |
| OT2 | **Anime Music:** replace the chart's discovery role with a discoverable area for anime opening, ending and insert themes, with series → season → theme → track/artist. Filter by season or theme type and save themes to a local list. | Inspect [AnimeThemes docs/source](https://github.com/AnimeThemes/animethemes-api-docs) as a metadata candidate; validate the fields and rights separately from media playback. Match the exact recording through a configured music source, preserve source/queue and mark unverified versions as search-only. Test duplicate titles, OP/ED versions, unavailable tracks, compact window, reload and existing playback. No automatic theme fetch outside the area. |
| OT3 | **Asian Drama:** add a Watch collection for dramas from South Korea, China, Japan, Thailand and India, with Taiwan and Hong Kong retained in Explore; distinction between production region, original language and translated titles matters. Search, watchlist, episode progress and the existing stream selector work as elsewhere. | Verify [TMDB Discover TV](https://developer.themoviedb.org/reference/discover-tv) region/language filters and existing sourced IDs before selecting a backend. Cover localized aliases, title collisions, animated/live-action separation, individual seasons, unavailable stream fallback and correct progress. No bundle of streams or subscription promises. |
| OT4 | **AMVs:** browse curated or user-saved videos by anime; preserve creator, source, title and original link. Use provider-approved embed when allowed, otherwise open the original video. Start with a small reviewed catalogue; keep AMVs distinct from official openings/endings. | Verify [YouTube embed and developer policies](https://developers.google.com/youtube/iframe_api_reference). Preserve credit, player controls and unavailable/age/embedding decisions; no scraping around access restrictions, unofficial downloads or forced autoplay. Test safe URL admission, duplicate saves, deletion and unavailable embeds. |
| OT5 | **Light Novels:** dedicated shelf with status, series, editions, volume or chapter progress, history, search and optional local EPUB/PDF linking. Catalogue saving works without an ebook file; continue reading works with a linked local edition. | Evaluate the [MangaBaka API](https://mangabaka.org/developers) and [AniList MediaFormat](https://docs.anilist.co/reference/enum/mediaformat) for discovery; availability, permitted use, rate limits and coverage are not yet acceptance. Current manga import explicitly excludes novels; keep that behavior unless the user chooses the novel import path. Separate manga adaptation from novel and translations, preserve local bookmarks and user progress, and no new remote progress sync until edition mapping and consent are verified. No hosted ebook content. |
| OT6 | Integrated Windows release candidate and reviewer handoff. | Reconcile [MN1–MN11/RN1–RN6](../ROADMAP.md) and [recent acceptance evidence](tsugi-navigation-next-checks.md); preserve already-shipped art, player settings, covers and duplicate-card fixes. Run unit, typecheck, lint, browser, native and packaging checks on the exact candidate. Verify installed Windows (upgrade, local state, focus, layout; use permitted live providers); check installer checksum. Prepare accurate release notes and a short EverythingMoe reviewer walkthrough with disclosure. Public GitHub release, Discord announcement and EverythingMoe submission are separate actions; do not post without authorization. |

OT0, OT2 and OT5 can progress independently of MAL registration; OT3 and OT4 must not invent playable coverage when a provider or rights gate is still open. Prefer real, small end-to-end slices over placeholder launch cards. Preview the new collection layouts in the existing TSUGI visual system before replacing any approved composition.

## Current evidence

- The Windows Vault queue and integrated browser checks passed on the folder-picker change. The installed picker check is still open. The follow-row Artist fix was verified in browser CI.
- Local Chromium covers chart removal and absence of ListenBrainz requests while Discover recommendations, artist/discography routes and active audio still work. It also covers the Vault chooser path, cancellation, narrow layout and audio imports. The native queue behavior is unchanged by the clarification copy.
- AnimeThemes API documentation is public; the small direct development-environment request returned HTTP 403. Use documented metadata fixtures while checking supported access from the intended client. Do not retry by disguising the client. No live song availability or coverage is claimed.

## First working section slices

- **OT2 • Listen → Anime Music:** explicit title search, season/year labels for distinct productions, OP/ED filters, saved themes and an intentional search handoff to the current music source. The documented metadata API covers openings and endings; insert themes and exact playable recording proof remain separate. Catalogue lookup does not run until a user searches and never plays video or audio directly. A blocked request preserves the saved list.
- **OT3 • Watch → Explore → Asian Drama:** the direct Watch hub uses the existing profile’s TMDB connection for South Korea, China, Japan, Thailand, India, Taiwan and Hong Kong. Original language and original title are shown independently of chosen production region. Cards feed exact series identity into the normal detail and episode/stream flow. Server-backed hubs and live TMDB/addon acceptance are separate.
- **OT4 • Watch → Explore → AMVs:** the direct Watch hub has local per-profile saves with honest title, creator and optional anime labels; search/filter, duplicate protection and deletion are in place. The first slice opens the original YouTube page without contacting YouTube during browsing. Curated discovery and provider-approved embeds are still open.
- **OT5 • Read → Books → Light Novels:** device-local shelf, status and separate volume/chapter progress, distinct editions, search/filter, and optional explicit links to existing EPUB/PDF files. No regular Book is silently reclassified. Online catalogue discovery, separate novel imports and remote progress sync are outside this first implementation.

Keep **OT1** open: the exact-ID Reader groundwork is not the sign-in-once workflow. Keep **OT6** open: native and full CI, live provider access, installed checks and an approved release remain separate from fixture success.


## Collection design refinement — 2026-12-08

The supplied one-page Anime Music and AMV HTML files govern the in-workspace content. Keep the existing Music transport and Watch sidebar; do not reproduce the prototype's sample browser chrome or simulated playback. In-app content should use live, attributed metadata or real saves, never prototype charts, artwork, engagement counts or videos.

| Area | Design contract and validation |
| --- | --- |
| Anime Music | Openings, Endings, Popular and series search are visible entry points before browsing detail. Show the real Japan iTunes Anime chart in provider order, labelled with its market. Track actions search the configured Music source or open the iTunes listing; they do not choose a recording or interrupt playback. AnimeThemes live request acceptance remains separate from browser fixtures. |
| AMVs | One continuous Watch page with a featured reel, rotation, filterable browse, anime/editor/soundtrack groupings, and the saved collection. Use the user's actual saved links; decorative frames are not video thumbnails. Open the original YouTube page without contacting YouTube while browsing the archive. |
| Light Novels | Keep the local shelf and separate volumes/chapters. Find titles through explicit [MangaBaka catalogue search](https://mangabaka.org/developers/guides/first-request), save exact novel records without a file, and optionally attach a local EPUB/PDF later. No account or progress writes. Match only by the provider ID; do not silently merge manual editions. MangaBaka is credited under its [non-commercial data terms](https://mangabaka.org/about/data-license). |
| Watch navigation | Match the supplied ramen bowl as a shared outline glyph in the Watch rail and Streaming Hubs. Keep focus, selection, spacing, and hit targets unchanged. |

Reference SHA-256: Anime Music HTML `0b895d3c19a4345af2fc9704e3d5ed76900da8474ed6d0b0b2b0a48b897b770a`; AMV HTML `869495fb7950752b08a436b42e0c420a67bbe5cd9e2cc741dae57832297d8971`; ramen image `906a73ee979d4e31866167cccbfa6c22abc5edf3504862d3501200241f04d6e6`. The client design check uses corresponding states at 390, 768, 1024 and 1440 pixels; fixture and live evidence stay distinct.

## Asian Drama design refinement — 2026-12-08

The supplied one-page Asian Drama HTML (SHA-256 `182fd70201ddeb553d63a3948576bdd0a00494f94d3186647866b5966e6b71c2`) governs the content inside Watch. Port the feature/program split, the Continue Watching strip, five alternating country chapters, the genre tiles and Explore filters, and My Drama List. Keep the existing Watch rail, settings, title details, source selector, and keyboard/focus restoration.

- **Real catalogue:** featured titles and art come from [TMDB Discover TV](https://developer.themoviedb.org/reference/discover-tv); the comp's illustrations and sample titles are not shipped. The bounded country feeds check production country, live-action drama and exact TMDB identity. India is not restricted to Hindi. Taiwan and Hong Kong remain in Explore. Filters apply to loaded titles and next pages can be requested; there is no invented synopsis, episode count, cross-market ranking or stream.
- **Real history and saves:** bookmark toggles the existing profile's Watch queue. The page shows queue entries and episode history that exactly match its loaded catalogue, with links to the full Watch queue and history. Completed means an episode, not a series. Opening a title or resuming uses the standard Watch flow; the comp's time simulation, local fake saves and demo dialog are not shipped.
- **Validation:** compare the in-app composition against the supplied HTML at 390, 768, 1024 and 1440 px, using sample metadata and artwork for controlled coverage. The browser test exercises the app's Watch entry, independent country/language, India, genre/year/original-title filters, paging deduplication, delayed replies, real queue/history controls, exact episode identity and source-selector handoff. Live TMDB/addons and an installed Windows review remain separate.

## Persistence and review before release

- **Portable Backup scope:** Saved anime themes, AMV bookmarks, and Light Novel shelf entries (including volume, chapter, status, and ebook links) stay on this device and are not included in portable backups. Regular Books backup covers reading position for matching local ebooks, not the novel shelf. Verify that the new collections survive relaunch and an in-place Windows upgrade; a clean backup restore is a separate check. Carry this limitation into the release notes.
- Start any EverythingMoe reviewer walkthrough with an offline Light Novels example: add a title, record volume and chapter, then open a linked local ebook. Use a live Anime Music example only after that search works in the installed app. Label the handoff as source search, not exact playback. Describe AMVs as bookmarks that open the original, not a curated streaming catalogue.

## Collection layout redline pass — 2026-12-08

**Product:** TSUGI's Watch, Music and Read collections help people find, save and return to what they care about. **Character:** editorial, precise, warm. **World:** a screening programme, record sleeves and a reading shelf. **Moments:** the real drama backdrop and the record sleeve when chart data is present. **Signature:** numbered screening rooms and sleeve/film indices; controls retain the established TSUGI appearance.

- **Spacing, colour and icons:** contain toolbars and local headings within the content rail instead of letting them overrun it; do not make narrow windows hunt through an offscreen jump strip. Keep the content artwork dominant, use the normal focus ring, and mirror directional controls in right-to-left layouts. No new palette or chrome.
- **Copy, type and layout:** keep full titles available in accessible labels and native title tooltips while bounding display-only hero and results headings. Set Light Novel actions into a consistent results column, then below titles at compact content widths. Lay out novel form fields by actual content width rather than window width, and keep the progress fields together. AMV browsing becomes a single column when a second column would squeeze metadata. Drama's shortcuts fit two complete rows at tablet/compact widths and focus destinations clear the measured sticky navigation.
- **Details, visuals and motion:** avoid height reserved for empty artwork or absent controls; prefer the drama's own verified poster when its backdrop fails, and only retain the Anime Music record stage in the compact layout when it has a chart entry. Preserve TSUGI's shared artwork and focus interactions; no novelty motion or sample data in production.

Reviewed using Impeccable Design (Operate / Experience), the Taste design workflow, and [Unslop](https://heydamir.design/unslop) by Damir Sokolovsky (CC BY 4.0). Compare the actual application at 390, 768, 1024 and 1440 px, stress long titles, missing providers, empty lists and keyboard jumps, and check adjacent shared controls. Fixture evidence does not establish installed WebView2 or live provider acceptance.

## LNReader source directory

**Read → Light Novels → Sources** can load the exact [LNReader v3 repository index](https://raw.githubusercontent.com/LNReader/lnreader-plugins/plugins/v3.0.0/.dist/plugins.min.json). Browse by source name/domain and language, then explicitly open a valid public HTTPS website. The request starts only on Load directory or Refresh. The directory is separate from MangaBaka title search, local shelf progress and linked ebooks.

The published manifest describes plugins, not titles or chapters. The [upstream plugin contract](https://github.com/LNReader/lnreader-plugins/blob/master/docs/docs.md#repository-manifest--install-metadata) points at executable JavaScript and optional extra assets. TSUGI reads only its label and website fields as bounded data, with no automatic site requests, bundle execution, cookies, icons or styles. This is source-directory support, not runtime compatibility. Direct search and chapter reading need a separate restricted plugin engine (the [upstream desktop CLI](https://github.com/LNReader/cli) is a reference for compatibility, not yet a TSUGI dependency). Local EPUB/PDF linking remains available.
