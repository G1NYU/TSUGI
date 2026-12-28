# AIOStreams desktop catch-up (2026-12-28)

Compared TSUGI v1.1.6 candidate `fac06cb226da61d1de7c729963e5e4bd8030742f` to the upstream desktop release history. TSUGI's desktop workspace version is 0.28.0 (upstream release `cc8327792`, November 21), upstream 0.33.0 was published December 25 (`d38ecf2c1`), and the inspected main tip is `01af16ba7dc52029561c7d6e10f69e97a8ca1417`. The rolling `desktop` release tag predates these builds, so it is not a suitable source revision. Source: https://github.com/Viren070/AIOStreams/commits/main/

## Priority

- Restore the existing native AIO server catalogues from Kai Discover. The actual `/discover` route, `BoxSet` type, server collections and landscape renderer already exist. The desktop rail suppressed that route and substituted the editorial series discovery. Keep both; use the configured server `/UserViews` and `/Items` rather than hard-coded studios. The catalog picker now includes every server-provided catalogue across types and distinguishes identical names by kind.
- Port desktop playback recovery (rejected/stalled versions, player clock, native window and subtitle fixes); preserve exact version selection, tracker receipts, local source authorization, and TSUGI's custom player controls.
- Review upstream player preference and download flows, including chapter thumbnails, grouped subtitle tracks, custom fonts, episode range, link playback, and engine integration. Do not copy upstream installer branding or update feed. Platform-only Android/iOS/TV/Linux changes are not Windows parity requirements; TV-style controller navigation on Windows is relevant.
- Review home/catalogue, profile, menu, keyboard and performance changes against actual TSUGI equivalents, keeping the existing cohesive design and accessibility. Exclude translation-only churn; extract translations from imported UI.
- Ensure tests exercise each imported behavior with synthetic/local or authorized data rather than live protected media. Re-run all existing Windows candidate gates after integrating the audited batches.

## First catch-up batch (web and native CI passed)

- Original server Discover and Collections, accessible from TSUGI editorial Discover; shared glass filter rails, full cross-type picker, no additional sidebar icon.
- Direct upstream patches `0e2b871b1` (Tiny subtitle size, adapted for TSUGI's subtitle presets), `d71f3280c` (clock fallback), `f9c8a9a0b` (native refused load event), `6bfb669c5` (HDR image subtitle brightness), `8743180ce` (release web video on close), `188a4582d` (hide controls on mouse leave), `a02a74d56` (embedded subtitle read gap), `cff4626a5` (Space on seek bar), `e7094481f` (chapter thumbnail priority), `bbfa715a1` (download ETA), and `ba812554a` (Khmer). All copied from pinned upstream source under repository license; not an update to the upstream version or feed.

## Second catch-up batch: same-title playback recovery

Adapt upstream `d6fb74c70`, `3cac11bae` and `6fed39f04` to desktop TSUGI. Normal AIO movie/episode playback retries a previously playing version once, then selects the next server-provided version; a failed-to-start version goes straight to the next. Bound a silent load to 25s, mid-play buffering to 15s, catalogue lookup to 10s and the viewing to eight failed versions. The failed set is scoped to the current account and viewing, and late responses cannot navigate after the original playback changes. Keep exact resume, local/native grants, external players, party playback and independent live recovery unchanged. Never count a short placeholder clip as a watched title; don't automatically advance it. The user can disable failover or retry manually. Renderer fixture covers refusal, same-position reload, next-version continuation, clip handling, opt-out and exact resume. Additional stall/cancellation fixtures added. Native unchanged in this batch. Batch 2 hosted native passed; expanded web caught that fallover would disregard the manually selected version filters. Batch 3 retains the playback-scoped filter snapshot and restricts subsequent versions by the same typed query, quick filter, and resolution. A removed quick filter is not silently treated as an unrestricted choice. The prior same-item filter/browser assertion is upgraded to require exactly the two matching failed versions (never the six excluded rows), then test reopening the same filtered picker and isolation across profile/item/purpose.

Upstream `265534527` races link versions using a new host stream probe and engine-owned sessions. TSUGI does not expose that host API or `playback/start.ts`; review alongside engine integration, not as an unsafe copy. Sequential timeout recovery covers the previously indefinite load without starting redundant real media sessions.

## Third catch-up batch: subtitle choices and named downloads

Adapt `eb492f5fd` and `fa29d12c2` so the subtitle preference is applied consistently across the engines. Default mode respects default/forced flags (including after ranking same-language tracks), Only forced and Smart do not select an unforced full track when the audio is already in the chosen language, and Off clears an engine-selected subtitle. Existing user track picks and manual timing correction stay intact. Adapt `68c4f9b5a` in TSUGI's existing Subtitle Studio rather than replacing it with upstream menus: Language (grouped) sort has preferred, selected, unknown and then remaining languages, source headings Added/Embedded/External, and exact release-name ranking. Best match, name and provider ranking remain available and timing checks still work. Legacy TV menu remains for later controller parity. `25c725d8d` now resolves the selected download source by name with its own subtitles and checks canceled records before native queue handoff; batch lists skip subtitle lookups. Local unit tests cover both native/default preference cases and exact release grouping; browser fixture checks Studio grouping and actual download request/cancellation. Local four subtitle/unit cases and actual renderer group/download selection+cancellation passed, with regression failover and Refract checks. Expanded web and native CI passed run 52352652471.

## Fourth catch-up batch: subtitle sizes, Live TV guide and optional extras

Port picture subtitle scaling `02b62e0b9` into existing mpv scale observer and page PGS canvas. Small/custom sizes shrink the bitmap around its centre, keeping height lift; large sizes never enlarge; text keeps the TSUGI slider/preset scale. A mocked decoded bitmap exercises the actual page canvas draw geometry at 50%, 150% and 75%, without fetching media. Native scale observer test covers switching from picture to text. Existing Subtitle Studio grouping header combines the language and origin in one transparent line; rendered at 1440, 2048 and 440 pixels. TSUGI already provides managed hashed local font uploads for Windows mpv; existing native imported-font render and browser validation/preview tests are more directly relevant than replacing the store. Upstream explicitly leaves HDR brightness control out of desktop mpv. Browser-engine override/font work remains separately auditable.

Adapt guide `88288d773` and `3b69592bf` around TSUGI's existing virtualized directory and StationLogo: display the exact current time over its guide line, split gaps into hourly slots, do not misidentify the next programme as current, scroll whole rows with key navigation, and return to the playing channel on changing guide/list without replacing the current playback. Retain explicit channel-number navigation and keyboard selection when no channel is playing. Reuse the directory's glass controls in Guide to prevent dark unreadable selected tabs. Native optional download extras `9a96729c8` receive only two retries (2s, 5s), even after partial reads or expired redirection; normal video and Vault handling stay unchanged. Local HTTP fixture proves both extras exhaust retries while video still completes. Native and expanded web CI passed run 52355943911, including the loopback extras test.

## Fifth catch-up batch: exact episode range downloads

Adapt `cf9497704` through TSUGI's existing More → Download menu and shared modal rather than replacing series detail/episode layouts. Select the explicit first and last available episodes with season headings, retain server order and preview the count and chronological endpoints even if selected backwards. Fetch paginated actual series episodes only after opening (250/page, cap 5,000; reject incomplete/changed total, repeated items, mismatched series, and stale profile/navigation); unaired/missing episodes are not offered. Confirm hands exact selected objects to existing batch version picker and named-download resolver; no downloads before confirmation. Parent Header owns chooser so the More popover closing cannot unmount it. Same themed dense glass, reduced-transparency fallback and >=44px controls; accessible labels and native menu scroll. Unit tests check pagination, reverse range, incomplete/foreign IDs; actual renderer at 1440/440 confirms a cross-season reversed range, skips unaired episode, resolves only three exact selected native jobs. Expanded web/native CI passed run 52359552720.

## Sixth catch-up batch: desktop window sizing and keyboard/navigation polish

Adapt `7cde90513` on native main window only: maximize client rect to actual monitor work area, mark the maximized window non-fullscreen for taskbar reachability, clear on restore, leave separate PiP/aspect-resize subclass intact. An interactive Windows test uses the real undecorated tao window and verifies native maximized work area/client dimensions, restores prior size and clears the property; no modification to system taskbar settings. Physical auto-hidden taskbar acceptance remains separate.

Import inspected `3cb8a0304`, `be0ab7ddc`, `9d3b07042`, `67998cb63`, `6ff23ede5`, `de1d389f4`, `6435afc1c`, `51cb1cb37`, `7af1ada56`, `31767c3eb`, `df83cb3fd`, and `d3058ca03`. Title mutation completion waits for its own detail rather than unrelated list refresh (actual fixture intentionally holds other series queries until favourite button re-enables); side cells preload to support open-card previews. External player URL optional query separators fixed (unit tests with synthetic addresses). Keyboard navigation considers in-line tabs, scrolled positions, RTL and missing return-focus targets, ends glide at natural boundary, notices can receive focus, remembers last player control and does not wake controls just for a hidden segment skip, moves between seek bar and next card. Adapt `ff252d194` to active native/Radix dialog scope and Windows controller input without allowing scrolling underlying page. Preserve explicitly approved controller defaults and user-editable bindings; upstream default Menu assignment would conflict with TSUGI controller search, which already works, and existing shortcuts already expose chapter actions. No change to saved bindings. Expanded actual renderer tests and native CI pending.

## Seventh catch-up batch: remember movie picks and ignore unmapped controllers

Extend existing per-account/per-title track preference mapping to movies; series and channel preference keys remain intact. Calculate the default audio selection using the same language/default/type ranking as playback, and do not remember a pick if it matches the normal default. The opt-outs still apply, and existing saved preferences are untouched. Restrict browser gamepad interpretation to standard mappings; retain native bridge, blur/disconnect safeguards, and the approved TSUGI shortcuts. Keep the existing Kai explicit version list behavior, which already opens even for a single source. The upstream engine repository is AGPL-3.0 (same as TSUGI); v1.2.12 tag is b0dbbcfd042c028ff6d059e88fd93d0676f1527c. Its host supports lazy torrent and usenet streams, scoped loopback sessions, stats, cache, network/probe APIs; integration must remain opt-in, not assume largest file is the selected episode, and preserve explicit file identity and local-player trust boundaries. Engine integration remains separate from this batch.

## Eighth catch-up batch: direct HTTP(S) playback

An explicitly entered direct video URL in the existing desktop Spotlight opens the native player, not a second browser or catalogue search. URL credentials and unsupported schemes/NZB are rejected; private signed URL is never included in search/suggestions, history, router or profile storage. The existing playback session owns an opaque ephemeral identifier, so minimize, PiP and expansion keep the same native playback, closing or reloading never restarts it. No fake catalogue title or watch/tracker report is made. Native mpv already recognizes media formats without a guessed container. Existing browser fixture tests exact native load, 1440/440, no credential/catalogue requests, PiP/mini/close, expired route; pure parser tests pass. A local file picker and optional torrent/usenet engine are separate work; do not broaden native filesystem authority or quietly send local paths to catalogue servers.

## Ninth catch-up batch: explicitly selected local video files

Windows local video paths (including file URLs or paths copied with quotes) in Spotlight are private chooser hints, not server searches. The operating system's file chooser must be confirmed, with a video extension filter, then the native shell holds one exact canonical local-file grant for at most two minutes. Consume it once, verify the selected path still resolves to the same local video, and only then open the existing native player. No UNC, device paths, alternate streams, arbitrary local authority or general `player-load` exemption. Cancelled or stale choices do not play anything; the renderer never receives the selected filesystem path, only basename/opaque grant; the playback session and mini/PiP behavior stay unchanged. Local parser unit test and actual browser cancellation/approved one-use load and no leaked path passed at 1440/440. Native test checks exact grant, expiration, file disappearance and non-video refusal; native CI pending. Actual human confirmation in physical Windows file picker remains separate acceptance.

## Tenth catch-up batch: native stream engine and parallel HTTP link preflight

Pin upstream AGPL-3.0 engine v1.2.12 (b0dbbcfd) and resolve Cargo lock to compatible upstream ureq 3.5.2. Device-local torrent/Usenet playback switches default OFF, native network sharing upload OFF, no inbound port mapping. Transparent local player settings, bounded cache and explicit cache check/clear actions, TLS-only news servers, no use of provider credentials in app logs or persisted download/version details. The engine is lazy and native streams are bounded by scoped identifiers. Never guess a filename: the selected metadata must name the file and ready loopback URL must match its basename, with no silent largest-file fallback. The host cannot independently disambiguate hypothetical duplicate identical basenames, and files lacking names are not advertised as resolved. Player retains the same native mini/PiP and reporting pathways for actual media. Stats have a distinct player page without redrawing the main player. Do not pass server headers to the engine loopback or use a direct engine source in the native prequeued URL path. No claims of physical provider test: local actual Rust host fixture proves default-off, invalid/filename validation, HTTP first-byte range probe; actual browser bridge fixtures prove disabled, torrent and encrypted Usenet metadata, ambiguous file refusal, correct loopback load and close. A normal title's still-silent direct link can probe two eligible later links after eight seconds, reject undersized clips, give earlier result two seconds' grace, never take over playback after recovery, preserve selection/profile/exact-resume constraints and existing fallback. Actual renderer fixtures probe and late-probe pass. Native full Windows CI pending. Engine downloads, explicit magnet/NZB link picker, VPN routing and parallel P2P startup still require separate implementation; no ordinary download request advertises engine support before that.

## Eleventh catch-up batch: playback continuation and stop reports

Only a confirmed successful empty playlist response can be skipped, at most eight entries in the existing order. Network failures, notices, changed/ambiguous playlist scope and explicit item selection are not skipped. A valid started full-length title reports completion on a committed next transition after the prompt; pending offline stops retain their original snapshot. Catch-up EOF moves to the exact channel only when the programme is still on air, preserving stop-after and party guards. Actual five-mode renderer fixture proved the paths.

## Twelfth catch-up batch: opt-in engine network routes and direct video links

Adapter binding uses the native host's exact connected network and fails closed if unavailable. WireGuard configuration is user-supplied, bounded, and session-only; the mode is remembered but the secret is not persisted, so a restart without configuration cannot send engine traffic via the system route. Changing network routes closes existing engine streams. Direct preflight is disabled while a private engine route is configured. About displays the pinned engine version. Explicit YouTube video addresses use the existing resolver, with an ephemeral private session and no catalogue or tracker activity; playlist/channel URLs are not treated as playable media. Synthetic fixture video URL only, no protected media. Engine downloads and explicit direct torrent links remain separate work.

## Thirteenth catch-up batch: engine-backed video downloads

Advertise native torrent/Usenet downloads only on explicitly enabled Windows engines, with the exact selected filename and version. The native queue seals the transient engine reference in user-scope DPAPI before saving it; the browser's persisted job contains no stream credentials and cannot reconstruct a missing native job. No direct URL substitution. Verified engine hold, loopback-only HTTP with redirects/proxies disabled, validated file lengths/ranges, isolated job staging and no-overwrite publication. Pause or remove releases the native hold; restarting the app pauses engine-owned queued/running jobs until explicitly resumed. Network route changes revoke active holds and wait for their blocking open to unwind before applying the new route. Existing download extras, range selections and Vault are retained. Actual three-download renderer fixture verified exact named requests and no credential in IndexedDB; ordinary range and named downloads still pass. Windows DPAPI and native range tests added, hosted verification pending. No real provider file was requested.

## Fourteenth catch-up batch: direct torrent file selection and parallel preparation

Direct magnet links (hex/base32 BTIH) or standalone infohashes remain ephemeral, require explicit Search action, and only open with torrent support enabled. Only user-supplied valid HTTP(S)/UDP trackers, no raw links in catalogue or history. Separate native direct request lists player-compatible files and accepts only selectors from that listing; automatically supplied sole video requires further user confirmation. Native ready URL must be loopback and exact selected filename, catalogue versions remain strict named-file-only. Browser fixture checks selected second file, single-file confirmation, closure, no catalogue or persisted address at 1440/440. Parallel startup opens at most two later bounded candidates (exact torrent references or safe HTTP preflight), retains earlier candidate grace, transfers the winning native session to the replacement scoped playback without reopening; losing and late candidates closed. Usenet remains sequential because the host restarts its shared engine for different server sets. Real synthetic renderer checks ten native modes including prepared winner adoption and recovered original protection; no network media fetched. Local TS and Linux cargo check (known baseline only), Windows verification pending.

## Fifteenth catch-up batch: browsing and details reliability

Next Up episode menus explicitly offer Drop show only for servers advertising dropped support, exact series ID and current account. The existing preference can merge Continue Watching/Next Up, while retaining the approved separate default and prior saved settings. Trailers wait for full details if a stale card has an empty list and use the same local/server playback prefs as every player. Title body waits for real metadata and yields to header paint, restores scroll; link dividers depend on visible links. Repeated previously drawn artwork skips fade, quick-filter row scrolls with the chosen filter in view, catalogue typing settles for one second while explicit selection remains immediate and private links remain private. Synthetic Home 2560/440, filter memory 2048/440 and details menu 2048/440 verified, unit parser/preflight 8/8, TS and lint pass. Batch 14's hosted native checks passed, web lint flagged an internal protocol label; fixed this batch with translated user-visible label, pure parser protocol only. Recheck exact combined web CI.

## Mechanical inventory (initial patch status plus dispositions)

Scope: web renderer source, native desktop `app`/`core`, relevant shared language definitions. Ignore translations. Reverse-applicable patch means an exact matching change exists; clean forward candidate means it applies mechanically; divergence must be inspected for equivalent TSUGI features or adapted manually. Initial statuses alone do not prove a feature is missing or working. Later dispositions are recorded only for inspected or imported changes.

| Upstream | Subject | Initial patch status / disposition |
| --- | --- | --- |
| `e1ea26878` | perf(web): draw only the cards near the screen in long lists | manual-port-or-equivalent-review; equivalent existing NearCell, compact Studios fixture proved offscreen mount/reveal |
| `5453b56b6` | perf(desktop): create mpv's render context on Linux when a file loads | exact-match-present; Windows-not-applicable (other platform) |
| `f72ea32a2` | fix(web): look up Live TV's controls within its own page | equivalent current root-scoped find/channelsBox; existing full Live TV verifier |
| `33648df18` | fix(web): move Down from the Live TV group picker into the channels | exact equivalent current nav.down and focusChannels |
| `f8e66ae12` | fix(web): fade the overview banner's art with a mask | exact-match-present |
| `28ad8f74c` | fix(web): move Left from the Live TV group picker to the own groups | exact-match-present |
| `57427ed6d` | feat(http): add a vlc preset (#1861) | exact-match-present |
| `d6fb74c70` | feat(web): fail over to the next version when one fails or stalls | manual-port-or-equivalent-review; adapted in batches 2–3, expanded CI passed |
| `f5abe6ad9` | feat(web): stream torrent versions with the apps' engine | batches 10 and 13: opt-in native host playback/downloads, upload/cache settings, exact filename and stats; explicit magnet/infohash picker adapted batch 14 |
| `0d99cf069` | feat(web): stream usenet versions with the apps' engine | batches 10, 12 and 13: opt-in native TLS-only Usenet playback/downloads; adapter/WireGuard routing fail closed, protected native references |
| `265534527` | feat(web): start the versions after a slow link beside it | adapted batch 10: after eight seconds two eligible direct links preflight, two-second earlier-source grace, short clip rejection; scoped and no late override. Batch 14 adds bounded parallel exact torrent stream preparation, adopts ready winner without rebuilding; cancels losing/late starts. Usenet remains sequential because changing server sets would stop native transfers |
| `0aeb93799` | feat(web): add a player page for links typed into search | batches 8, 9 and 12: HTTP(S), native file chooser and explicit YouTube video links via existing Spotlight; batch 14 adds opt-in direct magnet/infohash links with explicit file selection or confirmation; bare NZB requires configured news servers |
| `0e2b871b1` | feat(web): add a tiny subtitle size | clean-patch-candidate; ported, batch 1 CI passed |
| `02b62e0b9` | feat(web): shrink picture subtitles with the sizes below normal | adapted in batch 4; actual page PGS drawing unit passed; native and expanded web CI passed |
| `b18000b0f` | feat(web): add usenet rows to the stream engine stats page | adapted batch 10 shared stream engine stats (rate, connected sources, buffered duration) |
| `8f85d0e7c` | feat(web): default the artwork background to every page | manual-port-or-equivalent-review; equivalent Kai default artBackground=1, intentional editorial route exclusions |
| `f88e97a0b` | fix(usenet): update the engine to v1.2.1 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `d71f3280c` | fix(web): read the video clock when frame callbacks stall (#2003) | clean-patch-candidate; ported, batch 1 CI passed |
| `ee39ec2a6` | build(web): update @aiostreams/jassub to 0.1.3 | exact-match-present |
| `f01d6794f` | fix(web): show the app's picture-in-picture view on the link page | adapted batch 8 native PiP state / return, actual renderer fixture verified |
| `efc7d795c` | feat(web): play links in the playback session | adapted batch 8 using ephemeral direct link in existing playback session, same mini-player path, no URL in router/storage |
| `b284aa192` | perf(web): mount the settings panels once and memoise the tabs | existing memoized SectionPanel only mounts selected settings section, avoiding eager provider work; retain this desktop policy |
| `f9c8a9a0b` | fix(desktop): send player-ended for a load the app refuses | clean-patch-candidate; ported, batch 1 CI passed |
| `1d1de5c21` | feat(web): play file paths typed into search | adapted batch 9: Windows OS chooser prefilled with validated local video hint, single-use grant and existing native player; native CI pending |
| `bbc094cd1` | build: update aiostreams-engine to v1.2.2 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `a550afb6b` | fix(web): pass the playback prefs to trailer previews | adapted batch 15; every player caller now requires prefs, standalone reader retains local prefs |
| `99b58e11d` | feat(android): add an entry for videos other apps open | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `3cb8a0304` | fix(web): show the floating window buttons only under modals and drawers | ported batch 6; expanded CI pending |
| `3bc4e87a7` | feat(web): add an account menu to the top bar | existing TSUGI profile/account actions and responsive account menu; no duplicate top-bar menu |
| `c7bf56419` | build: update aiostreams-engine to v1.2.3 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `7a4f0e416` | build: update aiostreams-engine to v1.2.4 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `8582a326d` | build: update aiostreams-engine to v1.2.5 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `e4b3a3b67` | build: update aiostreams-engine to v1.2.6 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `1f3f7aee0` | feat(web): add CSS from the community site or an address | not ported: externally hosted CSS can alter the entire trusted native surface; TSUGI keeps its approved controlled appearance |
| `4ce38e8eb` | feat(web): link quick filter packs and add packs from the community site | existing reviewed JSON/URL quick-filter import and linked badge packs retained; automatic linked quick-filter refresh/community browser not imported |
| `370feb9f8` | feat(web): add Drop show to the menu of next up's episodes | adapted batch 15; exact series/current account on next-up menus, native synthetic route recorded |
| `d5becebe9` | feat(web): merge continue watching and next up by default | existing merge toggle and merged main Home queue equivalent; preserve separate Next Up default on AIO Home, user can enable merge (existing approved layout and preference fallback preserved) |
| `bf7ba734a` | build: update aiostreams-engine to v1.2.7 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `bac31be00` | fix(desktop): keep the mouse's back and forward buttons from the page on Linux (#2033) | clean-patch-candidate; Windows-not-applicable (other platform) |
| `ddaa61f7b` | feat(web): add a custom subtitle font file | equivalent for Windows mpv: existing SubtitleFontPicker, managed hashed native fonts, actual native render fixture and browser upload/preview/reopen/remove verification; preserve |
| `dc4723db5` | fix(web): sign in as the primary after the hand-off PIN prompt | Windows standalone not applicable: configure-site cookie/PIN handoff branch gated !__STANDALONE__ |
| `6bfb669c5` | fix(desktop): default image-subs-hdr-peak to sdr on Windows | clean-patch-candidate; ported, batch 1 CI passed |
| `5fc76276f` | feat(web): add a subtitle brightness setting for HDR video | upstream explicitly excludes desktop mpv; TV/native renderer setting not Windows-applicable, web fallback to review with engine integration |
| `5c2b2ac10` | perf: update aiostreams-engine to v1.2.8 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `a9bd084e0` | fix(android): keep the swiped brightness until the playback closes | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `f94722593` | fix(web): report the stop at the end when moving on past the prompt | adapted batch 11; completion is recorded only after a real next move past the prompt; offline stop retains the original snapshot; Refract remains separately governed |
| `3c17e08fb` | perf: update aiostreams-engine to v1.2.9 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `287464058` | fix(web): use the season pills' carousel for the quick filter row | adapted batch 15; horizontally scrollable quick-filter carousel with selected pill visible and compact badge layout |
| `5a6803a96` | chore: update aiostreams-engine to v1.2.10 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `86c0f38bd` | fix(web): leave the WebGPU engine out on TVs | Windows desktop not applicable as current host is not TV; reconsider with optional TV-layout setting |
| `f1c83e993` | fix(web): wait a second before searching for what is typed | adapted batch 15; full query waits one second, explicit choice immediate, suggestions remain responsive; private addresses never sent |
| `8743180ce` | fix(web): unload the page's video when its player closes with the page | clean-patch-candidate; ported, batch 1 CI passed |
| `e7eb59adf` | fix(web): read only gamepads in the standard mapping | adapted batch 7; retain defensive API policy guard, blur/drop and synthetic pad fix |
| `377537e77` | fix(web): turn off the player buttons' tooltips on TVs | Windows desktop not applicable as current host is not TV; reconsider with optional TV-layout setting |
| `4389d68d6` | chore: update aiostreams-engine to v1.2.11 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `188a4582d` | feat(web): hide player controls on mouse leave (#2134) | clean-patch-candidate; ported, batch 1 CI passed |
| `be0ab7ddc` | fix(web): wait only for the title's own refetch after an edit | ported batch 6; expanded CI pending |
| `5b7f1bc35` | feat(android): draw the page on TVs with the app's own renderer | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `4a6e324c1` | refactor(web): split media-row into a folder | upstream structural refactor only; retain TSUGI media-row implementation and approved motion |
| `9d3b07042` | fix(web): draw grid cells just past the sides of the view | ported batch 6; expanded CI pending |
| `7a022237f` | perf(web): draw the artwork wash in pieces where no worker can | manual-port-or-equivalent-review |
| `4dac3d182` | perf(web): draw fewer cards in rows on TVs | adapted batch 16; smaller row windows on opt-in TV layout |
| `48d3bab49` | fix(web): let focus stop at a row still loading | manual-port-or-equivalent-review |
| `a32287b99` | fix(web): scroll the settings tabs and content in their own panes | existing desktop settings separate scrollable navigation and active content layout |
| `3a94dcb77` | perf(web): render what is under a title's header after it | adapted batch 15; header paints first, lower part deferred while restoring scroll |
| `a572eaf49` | fix(web): default the offline cache to 50 MB on TVs | Windows desktop not applicable as current host is not TV; reconsider with optional TV-layout setting |
| `ff022d407` | feat(web): add tizen and webos hosts for the TV apps | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `896e3dd57` | feat(web): hold the splash until the first page's skeletons and pictures are done | manual-port-or-equivalent-review |
| `eb492f5fd` | fix(web): pick subtitles by their default and forced flags where the page picks tracks | clean-patch-candidate; adapted in batch 3, expanded CI passed |
| `0913d2a23` | fix(web): keep the versions list while its dialog closes | manual-port-or-equivalent-review |
| `979b48df3` | fix(web): blur from the navigation only when it opens a page | manual-port-or-equivalent-review |
| `3b633aa1c` | perf(web): hold the player's seek position and flash in live values | manual-port-or-equivalent-review |
| `b9032124f` | fix(web): take a link's container from its address | adapted batch 14; URL or selected local filename supplies a container |
| `83cb5cf5c` | fix(web): go from a tab to its panel's first control | manual-port-or-equivalent-review |
| `a7adbea2b` | fix(web): centre the icons in the TV rail | manual-port-or-equivalent-review |
| `2986710dd` | feat(smart-tv): add a notice that points to the new TV apps | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `6ff23ede5` | fix(web): move up or down out of a tab list only to what's in line | ported batch 6; expanded CI pending |
| `9eae922d0` | perf(web): pick settings tabs with pickOnFocus | manual-port-or-equivalent-review |
| `18a15d7df` | fix(web): leave out the title page's link divider when no links show | adapted batch 15; same visible link filter governs link dividers and menu groups |
| `fa9a54ec5` | fix(web): skip the artwork fade for images a card showed before | adapted batch 15; bounded seen-image keys skip recurring fades, preserving native fixed quality path |
| `fa29d12c2` | fix(web): pick subtitles from the user's settings on every engine | manual-port-or-equivalent-review; adapted in batch 3, expanded CI passed |
| `0bed5705f` | fix(web): show the crash dialog before signing in | adapted batch 17; pre-sign-in report can be viewed or saved, send remains signed-in only |
| `de1d389f4` | fix(web): start a focus move from a scrolled-out item at its scroller's edge | ported batch 6; expanded CI pending |
| `202608cb1` | refactor(web): build the apps' bridge into bridge.js | other-host bridge build restructuring, retain current native bridge protocol and packaging |
| `d00ab69f7` | refactor(desktop): use the web app's bridge.js | upstream bridge build restructuring; retain versioned TSUGI native bridge with custom workspace IPC |
| `26a8e36a7` | refactor(web): add host.app in place of appKind() | upstream cross-platform host abstraction restructure, not a new Windows feature |
| `64bc21f92` | feat(web): add a TV layout setting | adapted batch 16; optional Windows TV-friendly layout, default off and retains TSUGI workspace capabilities |
| `05ffda55a` | fix(web): show the player settings each app declares | manual-port-or-equivalent-review |
| `7c8be3be0` | refactor(desktop): add the player's features and settings to the bridge facts | upstream host capability restructuring; TSUGI explicit native feature checks retained |
| `afed00bab` | refactor(web): add host members for the apps' updates, reports, Discord and window | upstream host capability restructuring, TSUGI already provides custom updater/report/Discord/window bridge |
| `e8736916b` | refactor(web): read the apps' bridge only in lib/hosts | upstream host architecture restructure; do not replace TSUGI native IPC boundary |
| `9d0a4216d` | refactor(web): replace the remaining host-name checks with host members | upstream cross-platform abstraction restructure; preserve platform-specific native authority |
| `48d75c698` | fix(web): read whether our renderer draws the page from the apps' bridge | manual-port-or-equivalent-review |
| `df88fa668` | fix(web): give focus back from a calendar day's list, and close it on a pick | adapted batch 16; calendar day modal releases focus and closes on selection |
| `f07d3e001` | feat(web): pick a page's catalog or group from its title, with its controls in one bar | equivalent restored native Discover cross-type catalogue selection; keep editorial discovery and existing rail |
| `b7be2355b` | feat(web): draw the docked player's video beneath the page | existing native docked video surface and Live TV mini preview instead of replacing TSUGI shell |
| `88288d773` | feat(web): show the current time on the guide's now line | adapted in batch 4; time label, gaps, full-row key scrolling with existing artwork and theme |
| `a0477ebf9` | feat(web): move Back to the page's header before the navigation | TSUGI established breadcrumb/back and rail design retained |
| `3b69592bf` | fix(web): open a Live TV view on the playing channel | adapted in batch 4; keep explicit number entry and no-playback keyboard selection |
| `46323e808` | perf(web): match the window controls' :has() rules by class | manual-port-or-equivalent-review |
| `663093588` | perf(web): measure a docked preview only on scrolls around it | manual-port-or-equivalent-review |
| `67998cb63` | fix(web): start a player link's query at its first remaining parameter | ported batch 6; expanded CI pending |
| `dccce42e9` | fix(web): wait for a title's details when its row copy lists no trailers | adapted batch 15; await actual item details when cached listing trailer array is empty |
| `50db73986` | fix(web): share the session's server info with the theme styles | manual-port-or-equivalent-review |
| `ddb6fab3d` | fix(web): save paged lists a page at a time, each read as the list asks for it | deferred internal cache migration; TSUGI currently has scoped per-query offline cache and changing persistence requires separate migration/large library verification |
| `f7a8f39d4` | fix(web): play a programme's channel live when its catch-up ends while still on air | adapted batch 11; genuine catch-up EOF returns to its channel only while the programme is still on air; respects Stop after episode and party scope |
| `998b45ae9` | fix(web): put back the lines of a WireGuard file typed on one line | adapted batch 12; restores known configuration boundaries without splitting key contents, unit proof |
| `1bba69bcb` | fix(web): remember track picks per movie | adapted batch 7 using existing account/local preference key and actual audio default algorithm, unit fixtures passed |
| `7ff1bda87` | fix(web): open an app link to the page shown in its place | manual-port-or-equivalent-review |
| `6fed39f04` | fix(web): open a version that never loaded as it first would on the next engine | clean-patch-candidate; adapted in batches 2–3, expanded CI passed |
| `a67cb5ebf` | fix(web): ask for a GPU adapter before playing with WebGPU | WebGPU browser renderer adapter guard not applicable to native Windows mpv default; existing optional web renderer contract retained |
| `a734950d7` | feat(web): add Hidden page names to the TV rail | real TV host rail feature; opt-in desktop layout retains all TSUGI workspaces |
| `7a53e1c12` | perf(web): match the art wash's rules by class | manual-port-or-equivalent-review |
| `25c725d8d` | fix(web): ask for a download's version by name | clean-patch-candidate; adapted in batch 3, expanded CI passed |
| `cf9497704` | feat(web): pick a range of a show's episodes to download | adapted batch 5; expanded CI passed |
| `d7f973256` | fix(web): translate placeholder episode and season names, series status and time left | adapted batch 17; localized exact numbering placeholders and series status, preserved true title and numbering ranges |
| `65a025fc0` | fix(android): send an external player's played length back to the page | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `a29cc048c` | feat(android): add Vimu to the external players | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `3cac11bae` | fix(web): fail over from a version far shorter than its title | manual-port-or-equivalent-review; adapted in batches 2–3, expanded CI passed |
| `7af1ada56` | fix(web): end a keyed glide where the page ends once its layers are home | ported batch 6; expanded CI pending |
| `79629036d` | fix(web): bring the player's controls up with Up and Down in the TV layout | adapted batch 16; optional TV-friendly layout routes arrows to controls without changing ordinary desktop volume controls |
| `1d303468c` | fix(web): keep up and down inside a tab's panel while it has anything that way | manual-port-or-equivalent-review |
| `48b55b25d` | fix(web): add regainFocus in place of useRestoreFocus | manual-port-or-equivalent-review |
| `c8d090680` | fix(web): mark where the keys start on pages and screens without a start | manual-port-or-equivalent-review |
| `dbe72104c` | fix(web): let a long option list fill its menu | manual-port-or-equivalent-review |
| `420cc97dd` | fix(web): make Activity's tiles one stop on a TV | manual-port-or-equivalent-review |
| `6435afc1c` | fix(web): wrap a grid's lines onward by its own direction | ported batch 6; expanded CI pending |
| `410b7f116` | fix(web): mark the navigation entry a linked page came from | manual-port-or-equivalent-review |
| `36d551881` | fix(web): make the statistics button a toggle when there's one page | manual-port-or-equivalent-review |
| `31767c3eb` | fix(web): focus the player control used last when the controls come back | ported batch 6; expanded CI pending |
| `d3058ca03` | fix(web): move between the seek bar and the next-episode card with Up and Down | ported batch 6; expanded CI pending |
| `df83cb3fd` | fix(web): leave the player's controls hidden when a key skips a segment | ported batch 6; expanded CI pending |
| `5087c2fd9` | fix(web): return Back from the TV rail to where Left came from | manual-port-or-equivalent-review |
| `51cb1cb37` | fix(web): fall back to a page's start when its remembered place has gone | ported batch 6; expanded CI pending |
| `e564eece4` | fix(web): count keys as in use before any input in the TV layout | manual-port-or-equivalent-review |
| `1665bdc74` | fix(web): hold a title page's lower part until its full copy arrives | adapted batch 15; lower part waits for full details, stale error still recoverable |
| `1275a25c8` | fix(web): make the settings tab list vertical, without wrapping | manual-port-or-equivalent-review |
| `14188c827` | fix(web): keep an opened card open under its menu, and open it once whole | manual-port-or-equivalent-review |
| `a02a74d56` | fix(web): keep the read gap for embedded subtitles while the clock is stopped | clean-patch-candidate; ported, batch 1 CI passed |
| `e2f0931c6` | fix(web): list a single version too when Play lists versions | exact behavioral equivalent in shipping Kai: deliberate list immediately via showList irrespective of count; verified via existing AIO picker flow |
| `39365203d` | fix(web): press one arrow per stick push, along its larger axis | adapted batch 16; one dominant stick axis with hysteresis and per-controller neutral/disconnect safeguards |
| `cff4626a5` | fix(web): toggle play on Space on the seek bar | clean-patch-candidate; ported, batch 1 CI passed |
| `9b3b8e72f` | fix(web): put woken player controls away first on Back, except a keyboard's Escape | adapted batch 16; TV-style Back hides visible controls, keyboard Escape still exits |
| `7ec2eb826` | feat(web): bind a gamepad's View, Menu and triggers to Search, play or pause and chapters | equivalent configurable actions in TSUGI shortcuts; keep approved Menu→controller search, X→play/pause and previously unassigned triggers; no forced remap |
| `e7094481f` | fix(web): hold chapter pictures back only while the scrub strip is missing some | clean-patch-candidate; ported, batch 1 CI passed |
| `68c4f9b5a` | feat(web): group the player's subtitles by language | manual-port-or-equivalent-review; adapted in batch 3, expanded CI passed |
| `410002829` | fix(web): play on past a playlist title with nothing to play | adapted batch 11; bounded eight-item continuation through confirmed empty playlist entries, preserves order and stops on network errors or provider notices; actual renderer verification passed |
| `1b4f5d276` | chore: update aiostreams-engine to v1.2.12 | superseded by batch 10 pinned upstream v1.2.12 dependency and resolved exact lock |
| `7cde90513` | fix(desktop): fill the screen when maximized over an auto-hidden taskbar | adapted batch 6; native main-window maximize/restore witness pending, physical auto-hide taskbar separate |
| `bbfa715a1` | fix(web): leave out a download's time left under a minute | clean-patch-candidate; ported, batch 1 CI passed |
| `7960d4ca6` | feat(web): add the iOS and Apple TV hosts | manual-port-or-equivalent-review; Windows-not-applicable (other platform) |
| `961bd420d` | feat(web): add SenPlayer and VidHub to the link players | iOS/macOS link-player presets; Windows non-applicable |
| `9a96729c8` | fix(desktop): retry a download's subtitles and artwork only twice | adapted in batch 4, extra retry budget bounded even for short reads/expired redirects; native synthetic HTTP test passed |
| `6506f3ca2` | fix(web): send the TV home screen's list only while signed in | TV home-screen feed only; not Windows native |
| `e0f7a17f3` | fix(web): send the subtitle font to the renderer's libass canvas | new non-mpv renderer architecture; existing Windows mpv font path verified; review only if corresponding page libass override is integrated |
| `30fdd6b5d` | fix(web): mark the settings columns with data-nav-pane | manual-port-or-equivalent-review |
| `29233ca6d` | fix(web): let left and right leave a field from its text's ends in the TV layout | manual-port-or-equivalent-review |
| `ff252d194` | fix(web): scroll the open dialog on up and down when focus is outside it | adapted batch 6; focused or open-dialog-only scroll for Windows controllers; optional TV layout separate |
| `6e82c42d9` | fix(web): clear data-nav-out from cards whose content is dropped | manual-port-or-equivalent-review |
| `ab1a30b74` | fix(web): show a link's address and QR code on TVs without a browser | TV without browser only; Windows has browser and validated links |
| `3da6b35c3` | fix(web): leave out the file pickers on TVs without one | TV without file picker only; Windows retains native file picker |
| `4560905e3` | fix(desktop): zoom the TV layout to fit 1280x720 | adapted batch 16; native DPI-aware fit to a 1280×720 canvas on large screens, no shrink on compact windows or PiP |
| `f2155806e` | fix(web): wrap the filter bar and give its tabs their own row on phones | equivalent custom TSUGI Discover and Favourites filter rows already separate and wrap responsively |
| `d3393357b` | fix(web): grow option menus past their anchor and across a phone's width | equivalent TSUGI adaptive option menus; retain approved shared surfaces |
| `ba812554a` | feat(web): add Khmer to the audio and subtitle languages (#2259) | clean-patch-candidate; ported, batch 1 CI passed |
| `57eadd3e6` | fix(web): only look for desktop players when the app can launch them (#2272) | adapted batch 17; discover external players only where desktop can launch them, controlled selection remains current |

## Sixteenth catch-up batch: opt-in TV-friendly desktop input

Windows users can opt into a larger controller-friendly canvas in Interface settings, applied on reopening. Native WebView2 zoom is DPI-aware, does not shrink compact windows, and resets during PiP; video frame measurements follow zoom. Desktop platform authority, profiles, native player and existing workspaces remain available, and default desktop arrow/volume behavior remains unchanged. One dominant analogue stick axis with hysteresis prevents duplicate diagonal movement; focused calendar day details close and restore focus. The standalone renderer verifies all eleven engine protocol fixtures including opt-in and default layout IPC; six narrow unit tests passed. Windows-native CI remains the gate for actual native zoom API and geometry. Physical television/controller hardware is not established by these fixtures.

## Seventeenth catch-up batch: localized detail labels and native settings

Adapt upstream exact English episode/season placeholders, while preserving all real titles and season/episode numbering. A pre-login native crash report is local-only (copy/save/dismiss); sending requires the established signed-in report flow. Do not query installed external players in non-desktop hosts or in standalone Watch settings. Existing quick-filter JSON/URL import and badge-pack links remain available; do not silently enable community-hosted CSS or live packs that can alter approved UI behavior. The upstream cross-platform host/renderer refactors are not transferred wholesale into the customized TSUGI Windows shell. Cache-schema migration and changing unverified non-native rendering remain separate so this release preserves existing profiles and media behavior.
