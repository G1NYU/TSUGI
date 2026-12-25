<p align="center">
  <img src="branding/readme/hero.svg" width="100%" alt="TSUGI — What comes next. Your media, your sources, one workspace.">
</p>

# TSUGI — AIOStreams desktop media client, manga & light novel reader, music player and download manager

**One home. Many worlds.** TSUGI is an open-source media app for Windows x64. Watch through your configured AIOStreams-compatible media server, listen to music, read manga and light novels or open local books, and manage downloads without switching apps.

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
      <a href="branding/readme/screenshots/home-v110.webp?raw=true"><img src="branding/readme/screenshots/home-v110.webp" width="100%" alt="TSUGI Main Home with Continue listening, Up next, hub dock and Vault downloads"></a><br>
      <sub><strong>Main Home</strong></sub>
    </td>
    <td width="50%" valign="top">
      <a href="branding/readme/screenshots/movies-aio-v110.webp?raw=true"><img src="branding/readme/screenshots/movies-aio-v110.webp" width="100%" alt="TSUGI AIOStreams workspace with featured series, Continue watching and catalogue shelves"></a><br>
      <sub><strong>Movies &amp; TV (AIOStreams)</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="branding/readme/screenshots/music-discover-v110.webp?raw=true"><img src="branding/readme/screenshots/music-discover-v110.webp" width="100%" alt="TSUGI Music Discover with featured collections and floating music playback controls"></a><br>
      <sub><strong>Music Discover</strong></sub>
    </td>
    <td width="50%" valign="top">
      <a href="branding/readme/screenshots/reader-library-v110.webp?raw=true"><img src="branding/readme/screenshots/reader-library-v110.webp" width="100%" alt="TSUGI Manga Library with featured title, reading progress and collection"></a><br>
      <sub><strong>Manga Library</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="branding/readme/screenshots/anime-hub-v110.webp?raw=true"><img src="branding/readme/screenshots/anime-hub-v110.webp" width="100%" alt="TSUGI Anime Hub with featured title, airing schedule and Continue watching"></a><br>
      <sub><strong>Anime Hub</strong></sub>
    </td>
    <td width="50%" valign="top">
      <a href="branding/readme/screenshots/release-calendar-v110.webp?raw=true"><img src="branding/readme/screenshots/release-calendar-v110.webp" width="100%" alt="TSUGI release calendar with upcoming saved series and country-based television schedules"></a><br>
      <sub><strong>Release Calendar</strong></sub>
    </td>
  </tr>
</table>
<p><sub>Actual screenshots from an installed v1.1.0 test build (including the owner’s custom appearance and existing privacy mosaic). Some final adjustments appear in the release. Click any image to view it full size.</sub></p>

| [01 / Movies & TV](#01--movies--tv) | [02 / Music](#02--music) | [03 / Read](#03--read) | [04 / Vault](#04--vault) |
| :--- | :--- | :--- | :--- |
| Movies, series, anime, Asian dramas and Live TV | YouTube Music, SoundCloud, Eclipse, local audio and anime themes | Mihon-compatible and Kotatsu manga sources, light novels, EPUB, PDF and CBZ | Direct HTTPS files, YouTube audio and optional TorBox |

## Download & first launch

Open the [latest release](https://github.com/G1NYU/TSUGI/releases/latest), download `Tsugi-windows-x64-setup.exe` under **Assets**, and run it. The setup EXE is all you need. The same page has the release notes and an optional SHA-256 checksum.

Choose a workspace when TSUGI opens. Open **Read** if you only want to read; it doesn't require a TMDB key or streaming account. Add your own trusted sources and account connections when you need them.

### Upgrading from TSUGI v1.0.x

**v1.1.0 replaces the old direct video workspace with AIOStreams.** The original TSUGI Windows installer, executable, data location and update channel remain the same. Keep your existing installation scope; your Music, Reader, Vault and supported preference records remain in their original locations. The former direct Watch data is retained, not automatically converted to server history. Use the [official Watch Import tracker](https://github.com/Viren070/watch-import) if you need to bring supported video history into your configured AIOStreams server. Private credentials are not transferred automatically.

Returning users see a one-time migration notice on an eligible Home landing, with a summary in Updates. Clean installs continue through their usual setup. Separate TSUGI-KAI installations remain independent.

See the [Windows installation guide](https://g1nyu.github.io/TSUGI/download/) for help and [release notes](https://github.com/G1NYU/TSUGI/releases) for changes and build-specific requirements.

## 01 / Movies & TV

<img src="branding/readme/icons/video.svg" width="23" height="23" alt=""> **Movies, TV series and anime through the AIOStreams workspace.**

- **AIOStreams / Jellyfin-compatible server:** configure your own catalogue, metadata, stream and subtitle sources in [AIOStreams](https://aiostreams.org/configuration/setup/), then connect to your compatible media-server endpoint in TSUGI. AIOStreams can aggregate Stremio-compatible addons server-side. TSUGI no longer installs Stremio or Nuvio addons directly; the previous standalone video workspace has been replaced.
- **Discovery:** browse movies, series and the seasonal Anime Hub, with TVmaze schedules and TMDB details where configured. **Asian Drama** has its own discovery section. Live TV and the release calendar are accessible from the AIOStreams workspace.
- **Playback:** progressive streams, native mpv, in-player version changes, subtitle track and timing controls, and local `.ttf` / `.otf` subtitle fonts. The in-player episode picker can browse seasons, search and filter watched episodes without stopping playback. In-player episode and version selection depend on the connected server’s available media. Text, resolution and quick filters are remembered for the same title when retrying playback in the same authenticated session; they are not saved to disk or applied to other titles or profiles. Optional paused synopsis and the startup content advisory use available movie/episode metadata; absent advisories are not invented.
- **Your Watch profile:** favorites, playlists, activity and resume through the connected server. Personalize poster presentation and connect supported optional tracking services using your own account details. Connect Refract explicitly from Account & tracking for supported watch completion; the integration uses canonical identities and duplicate-safe retry.

## 02 / Music

<img src="branding/readme/icons/music.svg" width="23" height="23" alt=""> **A dedicated player for streaming and local listening.**

- **Sources:** search supported YouTube Music and SoundCloud catalogues, connect compatible Eclipse addons, or add your own folders and supported audio from Vault. Keep liked tracks, saved albums, playlists, a queue and listening history. Public SoundCloud support does not imply access to private or premium tracks.
- **Catalogue navigation:** open artists, albums and track details without interrupting playback or replacing the track's provider. Optional MusicBrainz enrichment adds metadata without taking ownership of playback.
- **Discover and play:** browse Track Radio, moods, genres and mixes. Move between the floating Now Playing controls and expanded player layouts. Customize seek bars, transport controls and visualizer colors without interrupting playback. Fresh unset preferences use Tape Deck, Matte black and Graphite. Previously saved choices remain unchanged.
- **Lyrics:** optional timed or plain lyrics, manual timing offset, and an optional Unison fallback after [LRCLIB](https://lrclib.net/). Timed scrolling requires a timed result for the recording.
- **Anime Music and Theme Videos:** browse openings and endings by series, song or artist. Play an available TV cut or look for the full song in Music. Availability depends on the source.

## 03 / Read

<img src="branding/readme/icons/book.svg" width="23" height="23" alt=""> **Three separate shelves: Manga, Light Novels, and local Books.**

| Shelf | What you can do |
| :--- | :--- |
| **Manga** | Add trusted Mihon-compatible or Kotatsu repositories, browse their sources, and see which repository each listing comes from. TSUGI manages [Suwayomi](https://github.com/Suwayomi/Suwayomi-Server) for compatible Mihon extensions. Organize your library, download supported chapters, and read in single-page, spread, or vertical-scroll layouts. |
| **Light Novels** | Open the dedicated sidebar tab, add a compatible [LNReader plugin repository](https://github.com/LNReader/lnreader-plugins), install sources and open supported chapters inside TSUGI. Save MangaBaka catalogue entries without owning an ebook, track progress, or link a local EPUB/PDF edition. |
| **Books & local comics** | Import your own EPUB, PDF and CBZ files or send compatible Vault downloads to Read. Use the supported formats' own reading controls and resume positions. EPUB and PDF rendering use Readest's Foliate fork and PDF.js. |

- **Import and migrate:** bring supported Mihon/Tachiyomi and Komikku backups, MyAnimeList XML, public AniList lists, Fern CSV and MangaBaka file data. Review source matches before linking. Linking an imported entry keeps its existing progress and cover, avoids a duplicate card, and does not merge unrelated editions with the same title. Custom local covers are supported.
- **Reading controls:** resume your chapter and page, customize navigation and typography, and use bookmarks or annotations where supported. Optional Pocket voices read supported text Light Novels and reflowable EPUBs offline after setup, with pause/resume and narration volume.
- **Source management:** add or remove repositories, check for extension updates, and open supported sources in WebView when they need browser interaction. Extensions are third-party code; use trusted repositories. A working repository listing does not guarantee every chapter or image will load.

## 04 / Vault

<img src="branding/readme/icons/vault.svg" width="23" height="23" alt=""> **A local transfer queue for files you have permission to download.**

- Download supported direct HTTPS files such as PDF, EPUB, CBZ and audio. Eligible transfers can recover from interruptions when the server confirms the file hasn't changed.
- Choose the Windows folder for **new** local downloads in **Vault → New download**. Existing jobs and files stay where they are. Pause, resume, retry and manage transfers, then send completed supported files to Music or Read.
- Export supported individual YouTube audio tracks as M4A or load a supported playlist and choose the tracks to queue. TSUGI uses managed Aria2 Next, yt-dlp and FFmpeg tools for supported tasks; it is not a general-purpose video downloader. Provider access controls still apply.
- Optional **TorBox** transfers use your own account and API key. TorBox is separate from the local queue and folder.

## One workspace

- **Home & Up Next:** get back to what you were watching, listening to or reading without reconstructing the session. Pick a base palette and accent independently, set motion preferences, and add up to four local Music mascots alongside the built-in cat.
- **Discord Rich Presence:** choose which watching, listening or reading activity to show, or use Private mode. Supported activity can display public catalogue artwork; local or private artwork is not shared.
- **Share to Discord** is separate from Rich Presence. Configure your own destination, preview and confirm each post. Webhook credentials are excluded from backups; shares do not attach local files, playback URLs or history.
- **Stories:** opt into long-form YouTube stories, browse by theme, save videos, and resume where you stopped.
- **Windows tray:** reopen TSUGI, access playback controls when available, or quit from the notification area.
- **Portable Backup:** review export and restore sections for supported settings, music, book positions and manga data. Backups have format-specific limits and don't copy downloaded media or secrets.

## Source, support & credits

**Tsugi** (次 / つぎ) means *next*. The alternate spelling 継ぎ evokes joining and continuation: the next film, song or chapter. TSUGI began as a fork of [AIOStreams](https://github.com/Viren070/AIOStreams) and is maintained independently by [giinyu](https://github.com/G1NYU).

- **Source and development:** Find the matching source under [GitHub Releases](https://github.com/G1NYU/TSUGI/releases). See the [Windows development guide](https://github.com/G1NYU/TSUGI/blob/v0.9.0-beta.2/docs/windows-development.md) for tooling and build requirements.
- **Architecture:** Rust and WebView2 for the Windows shell; React and TypeScript for the interface; mpv for native video; managed source, reading and transfer engines. See [all release notes](https://github.com/G1NYU/TSUGI/releases) for version-by-version changes and validation.
- **Found a cicada?** Use **App Settings → Report bugs** or [open an issue](https://github.com/G1NYU/TSUGI/issues). Include your build number and reproduction steps. The player error screen can copy a privacy-safe diagnostic summary that excludes media titles, stream links and account credentials. Keep API keys, credentials, private links and sensitive logs out of the report.
- **License:** [GNU AGPL-3.0](LICENSE). Separately packaged components retain their own licenses; see the [third-party notices and corresponding source references](https://github.com/G1NYU/TSUGI/blob/v0.1.21/packages/desktop/THIRD-PARTY.md). TVmaze data is attributed under [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/).

Credits include the Stremio, Nuvio, Jellyfin, mpv, FFmpeg, yt-dlp, Deno, Eclipse, Suwayomi, Mihon, LNReader, Readest, Foliate, PDF.js and Aria2 Next projects. See the project website for artwork and screenshots.

TSUGI does not host media or bundle subscriptions, credentials or preconfigured third-party addons. It is not an official client of the listed services. Artwork and service marks remain the property of their respective owners.

<p align="center"><strong>TSUGI / 次</strong><br><sub>WATCH · LISTEN · READ · COLLECT &nbsp; / &nbsp; GIINYU</sub></p>
