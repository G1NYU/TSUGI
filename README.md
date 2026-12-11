<p align="center">
  <img src="branding/readme/hero.svg" width="100%" alt="TSUGI — What comes next. Your media, your sources, one workspace.">
</p>

# TSUGI — Stremio desktop client, manga & light novel reader, music player and download manager

**One home. Many worlds.** TSUGI is an open-source media app for Windows x64. Watch with your own Stremio-compatible addons, listen to music, read manga and light novels or open local books, and manage downloads without switching apps.

<p align="center">
  <a href="https://github.com/G1NYU/TSUGI/releases/latest"><strong>Download for Windows</strong></a> &nbsp;·&nbsp;
  <a href="https://g1nyu.github.io/TSUGI/">Website</a> &nbsp;·&nbsp;
  <a href="https://g1nyu.github.io/TSUGI/manga-reader/">Manga reader guide</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/sWntVrG">Discord</a> &nbsp;·&nbsp;
  <a href="https://github.com/G1NYU/TSUGI/issues">Report a bug</a> &nbsp;·&nbsp;
  <a href="LICENSE">AGPL-3.0</a>
</p>

<table width="100%" aria-label="TSUGI screenshots">
  <tr>
    <td width="50%" valign="top">
      <a href="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/anime-hub.jpg?raw=true"><img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/anime-hub.jpg" width="100%" alt="TSUGI Anime Hub with a featured title, airing schedule and continue watching"></a><br>
      <sub><strong>Anime Hub</strong></sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/music-discover.jpg?raw=true"><img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/music-discover.jpg" width="100%" alt="TSUGI Music Discover with now playing, album artwork, track radio and the playback dock"></a><br>
      <sub><strong>Music Discover</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/manga-library.jpg?raw=true"><img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/manga-library.jpg" width="100%" alt="TSUGI Manga Library with continue reading, categories and a grid of saved manga covers"></a><br>
      <sub><strong>Manga Library</strong></sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/light-novel-reader.png?raw=true"><img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/screenshots/light-novel-reader.png" width="100%" alt="TSUGI Light Novel Reader with chapter navigation, reading progress and typography settings"></a><br>
      <sub><strong>Light Novel Reader</strong></sub>
    </td>
  </tr>
</table>
<p><sub>Windows app screenshots. Click any image to view it full size.</sub></p>

| [01 / Movies & TV](#01--movies--tv) | [02 / Music](#02--music) | [03 / Read](#03--read) | [04 / Vault](#04--vault) |
| :--- | :--- | :--- | :--- |
| Movies, series, anime, Asian dramas and optional AMVs | YouTube Music, SoundCloud, Eclipse, local audio and anime themes | Mihon-compatible manga, LNReader sources, EPUB, PDF and CBZ | Direct HTTPS files, YouTube audio and optional TorBox |

> **Public release: [v0.1.22](https://github.com/G1NYU/TSUGI/releases/tag/v0.1.22).** See [what’s new](#whats-new-in-v0122) or [download the Windows x64 installer](https://github.com/G1NYU/TSUGI/releases/latest).

## In testing: v0.1.25

The [Windows x64 test build](https://github.com/G1NYU/TSUGI/actions/runs/48757348338) includes Inkline as the default transport theme, eleven transport styles, Pocket narration that follows text in Light Novels and reflowable EPUBs, and new fallback artwork in Up Next. This is not a public release. The next planned public prerelease is **v0.9.0-beta.1**, after testing. See the [beta checklist](docs/tsugi-0.9-beta.md).

## Download & first launch

1. Download `Tsugi-windows-x64-setup.exe` and `SHA256SUMS.txt` from the same [GitHub release](https://github.com/G1NYU/TSUGI/releases/latest).
2. In PowerShell, run `Get-FileHash .\Tsugi-windows-x64-setup.exe -Algorithm SHA256` in the download folder and compare it with the installer entry in `SHA256SUMS.txt`. Back up your TSUGI data before upgrading.
3. Choose a workspace. Start with **Manga & Books** if you only want to read; it doesn't require a TMDB key or streaming account. Add your own trusted sources and account connections when you need them.

See the [Windows installation guide](https://g1nyu.github.io/TSUGI/download/) for help. **Updates** checks for stable releases and links to the official download; it does not install updates for you.

## 01 / Movies & TV

<img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/icons/video.svg" width="23" height="23" alt=""> **Movies, TV series and anime through sources you configure.**

- **Direct Stremio-compatible addons:** add a manifest URL or import configured compatible addons from Stremio or Nuvio. Enable, reorder or remove them by profile. Direct mode doesn't need an AIOStreams server; the optional **AIOStreams / Jellyfin** server route still works separately. Native Nuvio plugins are not supported.
- **Discovery:** browse movies, series and the seasonal Anime Hub, with TVmaze schedules and TMDB details where configured. **Asian Drama** has its own discovery section. The **AMV** hub is disabled by default; enable it in App Settings to browse and save fan edits separately from official anime themes.
- **Playback:** progressive streams, native mpv, in-player version changes, subtitle track and timing controls, and local `.ttf` / `.otf` subtitle fonts. The in-player episode picker can browse seasons, search and filter watched episodes without stopping playback. **Next Episode** opens the stream selector by default; opt into staying in the player when there is a clear stream match.
- **Your Watch profile:** favorites, queue, history, resume, and supported Stremio Continue Watching imports. Optional MDBList lists and ratings and Refract watchlists/tracking use your own connections.

## 02 / Music

<img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/icons/music.svg" width="23" height="23" alt=""> **A dedicated player for streaming and local listening.**

- **Sources:** search supported YouTube Music and SoundCloud catalogues, connect compatible Eclipse addons, or add your own folders and supported audio from Vault. Keep liked tracks, saved albums, playlists, a queue and listening history. Public SoundCloud support does not imply access to private or premium tracks.
- **Catalogue navigation:** open artists, albums and track details without interrupting playback or replacing the track's provider. Optional MusicBrainz enrichment adds metadata without taking ownership of playback.
- **Player:** expanded listening layouts and a floating mini-player, custom colors on all eight seekbar themes (Wave is the default), and visualizers with preset, artwork-derived, solid and gradient color modes. Preview seekbar changes without interrupting playback.
- **Lyrics:** optional timed or plain lyrics, manual timing offset, and an optional Unison fallback after [LRCLIB](https://lrclib.net/). Timed scrolling requires a timed result for the recording.
- **Anime Music:** browse openings, endings and popular songs, search by series and save themes without a catalogue API key. The catalogue identifies themes and credits; playback depends on a match in a configured music source.

## 03 / Read

<img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/icons/book.svg" width="23" height="23" alt=""> **Three separate shelves: Manga, Light Novels, and local Books.**

| Shelf | What you can do |
| :--- | :--- |
| **Manga** | Add a trusted Mihon/Tachiyomi-compatible repository such as [Keiyoushi](https://github.com/keiyoushi/extensions). Install extensions through the managed [Suwayomi](https://github.com/Suwayomi/Suwayomi-Server) runtime, browse and search sources, organize categories, download supported chapters and read in single-page, two- or three-page spread, or vertical-scroll modes. TSUGI prepares the pinned runtime when needed; no separate reader server is required. |
| **Light Novels** | Open the dedicated sidebar tab, add a compatible [LNReader plugin repository](https://github.com/LNReader/lnreader-plugins), install sources and open supported chapters inside TSUGI. Save MangaBaka catalogue entries without owning an ebook, track progress, or link a local EPUB/PDF edition. |
| **Books & local comics** | Import your own EPUB, PDF and CBZ files or send compatible Vault downloads to Read. Use the supported formats' own reading controls and resume positions. EPUB and PDF rendering use Readest's Foliate fork and PDF.js. |

- **Import and migrate:** bring supported Mihon/Tachiyomi and Komikku backups, MyAnimeList XML, public AniList lists, Fern CSV and MangaBaka file data. Review source matches before linking. Linking an imported entry keeps its existing progress and cover, avoids a duplicate card, and does not merge unrelated editions with the same title. Custom local covers are supported.
- **Reading controls:** jump to the current chapter, configure chapter keys, and resume the exact scanlation and page. Existing Reader tracker connections support explicit actions; the sign-in-once automatic tracking flow is not a shipped feature.
- **Extension compatibility:** Mihon and LNReader use different runtimes. Mangayomi extensions and Tsundoku/NovelSourcery packages are not playable through these runtimes. Extensions are third-party code and are not preinstalled; use trusted repositories. A working repository listing does not guarantee every source or chapter will load.

## 04 / Vault

<img src="https://raw.githubusercontent.com/G1NYU/TSUGI/a6ccdd4e08d3d8a1c3fadf57a541aaca606470c7/branding/readme/icons/vault.svg" width="23" height="23" alt=""> **A local transfer queue for files you have permission to download.**

- Download supported direct HTTPS files such as PDF, EPUB, CBZ and audio. Eligible transfers can recover from interruptions when the server confirms the file hasn't changed.
- Choose the Windows folder for **new** local downloads in **Vault → New download**. Existing jobs and files stay where they are. Pause, resume, retry and manage transfers, then send completed supported files to Music or Read.
- Export supported individual YouTube audio tracks as M4A or load a supported playlist and choose the tracks to queue. TSUGI uses managed Aria2 Next, yt-dlp and FFmpeg tools for supported tasks; it is not a general-purpose video downloader. Provider access controls still apply.
- Optional **TorBox** transfers use your own account and API key. TorBox is separate from the local queue and folder.

## One workspace

- **Home & Up Next:** get back to what you were watching, listening to or reading without reconstructing the session. Pick a base palette and accent independently, set motion preferences, and add up to four local Music mascots alongside the built-in cat.
- **Discord Rich Presence:** choose which activity to show or use Private mode. Supported Watch and Music activity can display public catalogue artwork and the **Get TSUGI** / **Join the TSUGI Discord** buttons. Local or private artwork is not shared.
- **Share to Discord** is separate from Rich Presence. Configure your own destination, preview and confirm each post. Webhook credentials are excluded from backups; shares do not attach local files, playback URLs or history.
- **Stories:** opt into long-form YouTube stories, browse by theme, save videos, and resume where you stopped.
- **Portable Backup:** review export and restore sections for supported settings, music, book positions and manga data. Backups have format-specific limits and don't copy downloaded media or secrets.

## What’s new in v0.1.22

[Release notes and download](https://github.com/G1NYU/TSUGI/releases/tag/v0.1.22) · [Windows build checks](https://github.com/G1NYU/TSUGI/actions/runs/48551245008) · build `756d1ac9`

The public installer is the same one that passed browser, Windows compilation, packaging, and installer checks. Here’s what changed since v0.1.21:

| Area | What's new |
| :--- | :--- |
| **Home & navigation** | Redesigned Home and Streaming Hubs with shared ocean artwork, frosted panels and theme support. Exact Up Next resume shortcuts, a redesigned resume menu and a cross-workspace My Library. |
| **Watch & discovery** | Rotating Anime Hub spotlight, Followed anime and My Airing, local movie and series following, corrected Watch History layout, and Series Links to related works and anime themes. Anime Music has matching OP/ED shelves, improved artwork, and a Tenrai metadata fallback when AnimeThemes is unavailable. Legacy public Jikan lookups in the affected discovery and artwork flows were replaced. |
| **Music** | Smart Playlists, refined search, and improved timed-lyric matching and scrolling for Eclipse tracks when a suitable timed result is available. |
| **Reader** | Updated Books and Light Novel workspaces, broader LNReader compatibility, offline chapters, passage bookmarks, highlights and notes, richer EPUB and PDF controls, two- and three-page manga layouts, and batch chapter downloads. |
| **Offline narration** | Eight English Kokoro voices (six US, two UK) for reflowable EPUBs and text light novels. Download the optional **97 MB** pack from **Reading settings → Audio**. Narration stays on-device after setup and does not fall back to Windows voices. Voice playback was checked offline in Chromium; installed Windows voice playback has not yet been verified. |
| **Vault** | Playlist previews with selectable YouTube audio tracks, paste and batch-download controls, reviewed retries, waiting-job priority, and a collapsible completed archive. |
| **Sources, backups & Stories** | Labelled Source Health results distinguish a working catalogue from a source with chapter or stream errors; optional backups for Light Novel shelves, saved anime themes and AMV bookmarks; AI Slop Stories supports up to 14-hour videos with Parts navigation when supported segments are available. |

See the [candidate scope](https://github.com/G1NYU/TSUGI/blob/756d1ac9b1d9b5ecb7dd1c4b8bb91e388b5ceb46/docs/tsugi-roadmap-test-candidate.md), [follow-up fixes](https://github.com/G1NYU/TSUGI/blob/756d1ac9b1d9b5ecb7dd1c4b8bb91e388b5ceb46/docs/tsugi-2026-12-10-installer-feedback.md) and [offline voice guide](https://github.com/G1NYU/TSUGI/blob/756d1ac9b1d9b5ecb7dd1c4b8bb91e388b5ceb46/docs/reader-offline-voices.md). Provider availability varies; automated install checks do not verify every external source.

## Source, support & credits

**Tsugi** (次 / つぎ) means *next*. The alternate spelling 継ぎ evokes joining and continuation: the next film, song or chapter. TSUGI began as a fork of [AIOStreams](https://github.com/Viren070/AIOStreams) and is maintained independently by [giinyu](https://github.com/G1NYU).

- **Source and development:** [public release source](https://github.com/G1NYU/TSUGI/tree/v0.1.22) · [active Reader development](https://github.com/G1NYU/TSUGI/tree/research/reader-compatibility) · [Windows development guide](https://github.com/G1NYU/TSUGI/blob/v0.1.21/docs/windows-development.md) · [feature roadmap](https://github.com/G1NYU/TSUGI/blob/756d1ac9b1d9b5ecb7dd1c4b8bb91e388b5ceb46/docs/tsugi-next-feature-roadmap.md).
- **Architecture:** Rust and WebView2 for the Windows shell; React and TypeScript for the interface; mpv for native video; managed source, reading and transfer engines. See [all release notes](https://github.com/G1NYU/TSUGI/releases) for version-by-version changes and validation.
- **Found a cicada?** Use **App Settings → Report bugs** or [open an issue](https://github.com/G1NYU/TSUGI/issues). Include your build number and reproduction steps. Keep API keys, credentials, private links and sensitive logs out of the report.
- **License:** [GNU AGPL-3.0](LICENSE). Separately packaged components retain their own licenses; see the [third-party notices and corresponding source references](https://github.com/G1NYU/TSUGI/blob/v0.1.21/packages/desktop/THIRD-PARTY.md). TVmaze data is attributed under [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/).

Credits include the Stremio, Nuvio, Jellyfin, mpv, FFmpeg, yt-dlp, Deno, Eclipse, Suwayomi, Mihon, LNReader, Readest, Foliate, PDF.js and Aria2 Next projects. See the project website for artwork and screenshots.

TSUGI does not host media or bundle subscriptions, credentials or preconfigured third-party addons. It is not an official client of the listed services. Artwork and service marks remain the property of their respective owners.

<p align="center"><strong>TSUGI / 次</strong><br><sub>WATCH · LISTEN · READ · COLLECT &nbsp; / &nbsp; GIINYU</sub></p>
