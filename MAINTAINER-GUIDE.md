# TSUGI — maintain and continue the project

**Version:** 1.1.0 · **Documentation snapshot:** 25 December 2026 (Europe/Brussels)

**Published:** [v1.1.0](https://github.com/G1NYU/TSUGI/releases/tag/v1.1.0). Exact release source: [`0e0252165b8927c0e17d8d8ed48bc1161c103db4`](https://github.com/G1NYU/TSUGI/commit/0e0252165b8927c0e17d8d8ed48bc1161c103db4). See [Windows migration CI 51849832716](https://github.com/G1NYU/TSUGI/actions/runs/51849832716) and the [verification record](docs/tsugi-1.1.0-release-verification.md).

This is the current starting point for the original TSUGI repository and its maintained Windows desktop distribution. The older `HANDOFF.md`, `PROGRESS.md`, `ROADMAP.md`, design reviews and previous release notes remain valuable dated evidence. Do not treat their old "candidate", "current" or "pending" statements as instructions to revive retired functionality. Read the current [release notes](docs/releases/v1.1.0.md) and [verification record](docs/tsugi-1.1.0-release-verification.md) before changing any release code.

## 1. Keep these identities straight

| Item | Current contract |
| --- | --- |
| Official project | [G1NYU/TSUGI](https://github.com/G1NYU/TSUGI), Windows x64, AGPL-3.0 |
| Download site | [TSUGI website](https://g1nyu.github.io/TSUGI/) and [GitHub Releases](https://github.com/G1NYU/TSUGI/releases/latest) |
| Exact application source | [`0e0252165b8927c0e17d8d8ed48bc1161c103db4`](https://github.com/G1NYU/TSUGI/commit/0e0252165b8927c0e17d8d8ed48bc1161c103db4) |
| Official installation | `Tsugi-windows-x64-setup.exe`, `Tsugi.exe`, AppId `G1NYU.TSUGI.Windows`, `.tsugi-installed` marker |
| Runtime edition vs distribution | `TSUGI_EDITION=kai`, `TSUGI_DISTRIBUTION=tsugi`; the renderer is Kai-derived, the installer and update identity are original TSUGI |
| Native renderer origin | `http://aiostreams.localhost/` on Windows; the existing `%LOCALAPPDATA%/TSUGI/WebView2` browser profile stays with the original installation |
| Separate Kai | [TSUGI-KAI](https://github.com/G1NYU/TSUGI-KAI/releases/tag/v1.0.2) is an independent distribution with separate identity, profile location and updates; it is not automatically merged into TSUGI |
| Repository branches | `main` is the project-facing README/changelog, `gh-pages` is the live site; the tested application source is pinned by the release tag. Keep source development on a normal descendant of the tested commit, not a recreated or force-pushed history. |

The original v1.0.6, v1.0.7 and v1.0.8 commits are ancestors of the official migration source. Preserve that ancestry: older updaters inspect the base and merge-base of GitHub Compare and reject an unrelated history. Retain the source tag itself forever after publishing; documentation fixes belong in a new docs-only descendant, not in a replacement tag or binary.

## 2. What the current app actually does

- **Video** is the AIOStreams/Jellyfin-compatible server workspace with native mpv playback. It is not a second direct Stremio client. Configure your own authorized sources on the connected server. Existing AIOStreams users may keep their server; a compatible Jellyfin server is also supported where its API exposes the relevant functions. AIO catalogues, stream sorting/formatting and service configuration are server-owned. Local editorial Anime, Discover, Asian Drama and release-calendar features remain integrated in the TSUGI shell. Live TV and provider-dependent features require server support.
- **Music** retains native and Eclipse-compatible listening, local files, playlists, queue, AutoMix, artwork and optional lyrics. Frosted floating controls use compact measured geometry. Fresh unset layout is Tape Deck, palette Matte black and accent Graphite (`#28292E`); explicitly saved choices are not overwritten by these defaults. The separately authorized Frosted appearance migration remains one-time.
- **Reader** retains manga/manhwa and light-novel workspaces, Mihon-compatible repository workflow and supported native Suwayomi/other reader engines, plus regular Books/PDF/EPUB. Source/extension compatibility varies; no unsupported extension, sync, account login or TTS provider is guaranteed. Books now defaults to the interactive spine/cover carousel with grid alternative; source search remains explicit and files/progress are preserved.
- **Vault** retains managed, user-authorized transfers and local jobs. AIO Downloads and Vault use compact folder cards bound to actual jobs, and a complete list remains available. A playable source alone does not grant offline access or redistribution rights.
- **Your Taste** uses the approved monitor interface and server-supplied history/library state. Provider-dependent AI features require valid user-managed configuration; the avatar and motion are decorative, not a promise of AI service availability.
- **Tracking** uses explicit connections, not silent account linking. Refract accepts genuine completed movies/episodes or a user-selected earlier threshold, with exact canonical IDs, bounded transient retries and duplicate-safe remote receipts. The server may not expose history capability; the UI explains that instead of tracking incorrectly. An actual maintainer episode playback was independently confirmed in Refract on the pre-polish corrected migration installer; the later changes retained the regression gate. Other account, provider, anime mapping and physical-device paths still need real acceptance.

### Final quality-of-life work

**Post-migration maintenance:** See [v1.1.1 Home row preferences](docs/releases/v1.1.1.md) and [v1.1.2 Up Next priority](docs/releases/v1.1.2.md) for narrowly scoped follow-up candidates. Their source branches deliberately retain the published baseline; confirm public status and tested assets in [GitHub Releases](https://github.com/G1NYU/TSUGI/releases/latest) before distributing them.

- **Pause synopsis:** App Settings → Player → Controls → **Show synopsis while paused** is optional and defaults OFF. When enabled, idle paused playback displays the genuine selected movie/episode synopsis against black only if metadata is nonblank and playback is ready; moving the pointer or using playback keyboard controls returns to playback. Missing data, buffering or reconnect preserves the picture and controls.
- **Content advisory:** a transparent top-left rating, narrow divider and stacked acronym tiles/text enter with restrained staggered slide and overshoot, stay briefly and dismiss. Only actual supplied rating/descriptors appear. Existing configured editorial TMDB plus the saved region and exact media ID may supply warnings; otherwise the AIO server rating alone is shown, or nothing if unavailable. The asynchronous lookup is bounded and cannot delay playback or replace an already visible fallback. Reduced motion is supported.
- **Main Home and Up Next:** current unlocked, authenticated AIO server/account partial movies and episodes appear alongside local Music and Reader. Latest partial AIO viewing takes precedence over unrelated next episodes; genuine next episodes remain distinct. The actual existing AIO version picker offers the saved server resume position and never guesses by title. No account data is merged or exposed after lock/sign-out; server history is authoritative. After leaving playback the shared query refreshes, with a bounded additional recheck for buffered pause progress.
- **Retry stream filters:** the same title's text, quick and resolution filters are recalled in Other versions or a subsequent selection after failure, in memory for the active authenticated session only. A different title or account starts clean; provider order is unchanged. No disk or network change.
- **Playback troubleshooting:** **Copy playback diagnostics** is explicit and only copies allowlisted technical context; no title, private stream URL, account, token, headers or raw error/log text. Use the existing App Settings → Diagnostics summary for app-wide reports.
- **What's new:** returning users receive one nonmodal notice on an eligible Home landing after updating the native original distribution. It opens the existing Updates view with a local migration overview; it does not interrupt playback or reading. Fresh installs follow normal onboarding.

See the [complete cumulative release notes](docs/releases/v1.1.0.md) for all changes, including Home/rail, hero, search, visual effects, calendar, profile picker, Books, Live TV, progress meters, fonts and installer.

## 3. Upgrade or back up safely

The final public release was verified; use its official integrity record.

1. Download the original TSUGI installation from [Latest](https://github.com/G1NYU/TSUGI/releases/latest). Verify `SHA256SUMS.txt` against your EXE using `Get-FileHash .\Tsugi-windows-x64-setup.exe -Algorithm SHA256` in PowerShell. A checksum confirms integrity and matching tested bytes, not a separate publisher signature. Windows may show a SmartScreen warning for an unsigned executable.
2. Export a reviewed App Settings → Portable backup where appropriate and keep a separate, local copy of important library files and settings. Before copying a native app profile, close TSUGI and its native helpers normally, and use the owning Windows account. Never publish or share profile databases, WebView2 data, private backup files, native keys, tokens or full configured source URLs. Protected keys may be tied to the original Windows account and are not ordinary portable exports.
3. For an installed TSUGI copy use the same Windows account, folder and installation scope (Current user or All users); do not uninstall or delete the data directory first. If setup is going to a different folder or scope, stop. The in-app supported updater uses **App Settings → Updates**; follow its check/download/install controls. It verifies source ancestry and package integrity, then coordinates shutdown, setup and relaunch. Manual setup remains the fallback if an older updater cannot discover the release. The upstream AIOStreams desktop uses Velopack staging and apply/restart. TSUGI keeps its existing Inno Setup identity and equivalent one-click lifecycle: once the installer has passed SHA-256, Windows denies changes to that open file until the helper acquires the same volume/file ID before READY and keeps it pinned through Setup. Do not rehash the installer during handoff or after closing the app; the lock scan, release proof and profile guard still apply.
4. Open the original TSUGI and choose your AIOStreams/compatible server for video. Existing Music, Reader and Vault data and supported local preferences remain; old Direct Watch records are retained, not used as a new AIO library. For eligible watch history, use the [official Watch Import project](https://github.com/Viren070/watch-import) through the server's own explicit import flow. TSUGI does not automatically transfer credentials or directly rewrite AIO history. Do not assume the separate TSUGI-KAI install is migrated.
5. A portable binary ZIP is not source code. Extract it into a new directory and keep it separate from installed and prior portable copies. Do not overlay a working install or move files from another profile blindly.

## 4. Download the complete source for offline keeping

GitHub's green **Code → Download ZIP** on `main` only captures that selected branch and contains no Git history. For the complete project including historical refs, use Git; for a small exact release snapshot use the release source ZIP instead.

In PowerShell (with Git installed), while internet access is available:

```powershell
# Archive every accessible branch/tag/history object of the repository.
git clone --mirror https://github.com/G1NYU/TSUGI.git TSUGI.git
git -C TSUGI.git bundle create ..\TSUGI-all-history.bundle --all
git -C TSUGI.git bundle verify ..\TSUGI-all-history.bundle

# A normal development checkout from the official tested release.
git clone https://github.com/G1NYU/TSUGI.git TSUGI
Set-Location TSUGI
git fetch --tags
git switch -c work/next-tsugi v1.1.0
git rev-parse HEAD
```

Use the exact published tag; never substitute a later documentation-only branch.

Compare the printed HEAD to the [verification record](docs/tsugi-1.1.0-release-verification.md). From a saved bundle, `git clone .\TSUGI-all-history.bundle TSUGI-restored` recovers the bundled Git objects; use `git tag --list` and checkout the exact tag or a docs/source branch. Also save the independent TSUGI-KAI repo if you want its history. Save the actual released setup/portable assets and `SHA256SUMS.txt` independently; Git mirrors/bundles do not contain GitHub release assets, Issues, Actions logs/artifacts, repository secrets or external dependencies. Artifacts expire. A source ZIP does not include Node/Cargo dependency caches, upstream native runtime downloads, or all separately licensed media tools. A complete offline rebuild requires preparing those pinned dependencies and tools while connected; an offline runnable release is simpler than an offline development toolchain.

For GitHub backup, optionally generate a repo settings/issues/release inventory using trusted GitHub tools. Keep repository secrets in their authorized secret store; do not export raw values. This Markdown handoff is a documentation archive, not a binary, source archive or user-data backup.

## 5. Build and test the exact Windows source

Current toolchain is recorded by the root `package.json` and workflow. Windows x64 packaging requires Git, PowerShell 7, Node.js 24+, pnpm 11.0.8 (use the pinned lockfile/manifest), Rust stable MSVC, Visual Studio C++ tools + Windows SDK, WebView2 runtime, pinned native dependencies, JDK 21, Python 3.12 and the workflow's pinned Inno Setup preparation. Do not change toolchain/deps merely to get a green build. See [Windows development](docs/windows-development.md), the [exact migration CI workflow](.github/workflows/tsugi-1.1.0-migration-test.yml) and [third-party notices](packages/desktop/THIRD-PARTY.md).

From the release checkout, use dedicated disposable test data. PowerShell:

```powershell
corepack enable
pnpm install --frozen-lockfile
pnpm -F @aiostreams/core build
pnpm -F @aiostreams/web lint
pnpm -F @aiostreams/web typecheck
pnpm exec vitest run packages/web/tests --exclude '**/lnreader-worker-runtime.test.mjs' --exclude '**/watch-standard-resize-benchmark.test.mjs' --maxWorkers=4
$env:TSUGI_EDITION = 'kai'
$env:TSUGI_DISTRIBUTION = 'tsugi'
pnpm -F @aiostreams/web build:standalone
node --test packages/web/tests/watch-standard-resize-benchmark.test.mjs packages/web/tests/lnreader-worker-runtime.test.mjs
./packages/desktop/scripts/fetch-libs.ps1 -Arch x86_64
Push-Location packages/desktop
try {
    cargo check --locked --workspace
    cargo test --locked -p aiostreams-desktop-core --lib
    cargo test --locked -p aiostreams-desktop --bin aiostreams-desktop
} finally { Pop-Location }
```

The complete CI builds a production renderer with Lingui extraction and pinned reader assets, verifies actual browser journeys via `packages/web/tests/reader-browser-smoke.mjs`, compiles the desktop and pinned bundled media/Reader components, creates the portable package and actual Windows Setup, and independently tests current-user/all-users installation, older-release in-place upgrade, updater handoff/reopen, native launch and checksums. Follow exact scripts rather than constructing an unverified ZIP. Browser fixtures use controlled native/server bridges; not proof of actual Windows GPU, user accounts or playback.

For a new feature, implement and validate narrowly on a normal descendant branch, inspect actual source contracts first, use pinned references as behavior guidance, and keep a reproducible test for every defect. Use one combined installer after the source passes lint/types/unit/browser and design acceptance. Preserve normal test coverage; don't paper over actual failures with a forced click or timeout. When a test races under CPU contention, diagnose it, isolate and retry; record that rather than pretending first run passed.

## 6. Release procedure for future maintainers

The v1.1.0 migration workflow is **version-specific**, checks that v1.0.8 is still publicly latest, and deliberately refuses another candidate once v1.1.0 exists. Do not rerun it as a new version publisher. The promotion workflow is also pinned to exact tested run, commit and asset digests. Both are examples of the correct boundary, not reusable no-edit release buttons.

- Create a new version-specific branch/workflow descending from the tested published source; never force-push or retag published releases. Keep original install ID, data path, name, GitHub owner/repo, setup asset name and update-channel behavior stable; preserve code history from supported versions.
- Stage reviewed source and notes, distinct from the version-specific zero-file-change packaging marker. Confirm actual source/tree and marker ancestry. CI should test early installer compilation and handoff contract before expensive work; then run renderer, native, bundled tools and package jobs. Keep cancellation, backups, native launch and restore/reopen checks.
- Require fresh/current-user/all-users and supported real prior installer migration tests. Compare exact source commit, package archive CRC/inventory, executable and portable SHA-256, manifests and native visual evidence. Verify live installer interaction and physical performance separately when available.
- **Public release assets:** upload only `Tsugi-windows-x64-setup.exe`, `Tsugi-windows-x64.zip` and `SHA256SUMS.txt`. Installer/native-launch JSON records, screenshots, traces, and other QA evidence belong in the Actions artifacts, never the public release. GitHub generates source archives automatically.
- Promote the **exact same verified bytes** without recompilation: create a draft at the exact lightweight tested-source commit, upload canonical assets/checksum, compare GitHub release `digest` against downloaded verified bytes, publish as Latest. No placeholder release or stale candidate. Verify public tag/latest and downloads, preserve old releases, confirm old updater discovery against actual Latest, and report any untested area honestly.
- After the public release is verified, update project `main` README/CHANGELOG and `gh-pages` site with factual copy; do not replace the source tree with the website's tree. Standard Discord announcement via the existing GitHub Actions reusable workflow and secret `TSUGI_DISCORD_RELEASE_WEBHOOK` only. Never copy a webhook URL into a doc or app. Verify delivery once; do not blindly retry uncertain external sends.
- Update this guide and the documentation ledger after release. Docs-only descendant commits never change the release tag or binary. Keep public notes and deterministic vs physical/live evidence distinct.

## 7. Repository map and working standards

| Location | Role |
| --- | --- |
| `packages/web/src/app` | Routes and hubs; Home, AIO, Music, Reader, Vault, settings, profile, calendar, Your Taste |
| `packages/web/src/features` and `lib` | Shared components, playback, tracking, scope-specific behavior and state |
| `packages/ui` | Shared UI primitives and styling contracts |
| `packages/web/tests` | Vitest and actual Playwright fixture journeys |
| `packages/desktop/app` | Rust desktop shell, WebView2, native mpv, updater and presentation bridge |
| `packages/desktop/core` | Native provider/queue/Reader/tracker/profile/installer validation contracts |
| `packages/desktop/scripts`, `installer`, `tools` | Pinned dependencies, Windows stage/installer, verification harnesses |
| `packages/server`, `frontend`, `core`, `docs` | Inherited AIOStreams implementation/components; preserve upstream boundaries and license obligations |
| `.github/workflows` | CI and version-specific packaging/promotion; historical workflows intentionally retained |
| `docs/` | Current guide, detailed feature contracts, historic acceptance, release notes, design records |

Before UI edits, compare the user's approved reference, adjacent actual rendered screen, shared controls and tokens. Use UI/UX Pro Max and Impeccable Design principles; if the exact skill is unavailable, state that and apply the documented checks. Preserve the approved media-led visual identity: continuous full-bleed heroes, clean flat icons, shared rail widths, premium subtle motion, uncluttered controls, ample cover size, established typography (Outfit and Onest with multilingual fallbacks), consistent geometry/radius/material, theme-local colors. Do not retrofit glass bubbles onto originally flat player controls, or place a dropdown inside a recessed frame. Use a single shared path for equivalent search, settings, tabs, switches and navigation. Check the actual full-screen renderer at the reported and compact widths, including pointer/keyboard/reduced-motion/loading/error states, title/search spacing and close-button clearance. A mockup or green compilation alone is not visual evidence.

For code, inspect real contracts before editing, minimize scope (Ponytail full), use deliberate typed changes and proof (Poteto style), and perform strict maintainability review of the diff (Thermo-Nuclear principles): no speculative abstractions, sprawling conditionals, empty fallback claims or unsafe retries. Keep privacy, security, accessibility, data-loss checks and license notices even for a cosmetic fix. Use [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) and [visual standard](docs/tsugi-visual-standard.md). Recommended first check after a defect fix is the exact user workflow, then adjacent and broad test suites.

## 8. What remains to verify or improve

The migration is not a broad claim about every source or every Windows machine. See [current roadmap](ROADMAP.md) and [verification record](docs/tsugi-1.1.0-release-verification.md). Retain low-risk priorities:

- Real Windows physical GPU/1440p window restore, Anime/episode scrolling, memory profile and cold/warm provider artwork latency after the AIO migration. Use representative hardware and active network traces; do not compare synthetic browser timings to native frames.
- Public old-client OTA discovery/download against the published release endpoint, distinct from real helper/installer/reopen rehearsals. Validate additional historical versions only when actually tested.
- More live AIO/Refract edge cases (movies, normal episodes, split cour/anime provider mapping, account/profile changes, missing metadata, unsupported playback capability and duplicate state). Never create fake history to prove delivery.
- Live streaming/subtitle/advisory metadata and physical controller/audio output, physical Windows clipboard, DLNA/WebDAV, actual Discord rich presence/animated client assets where not independently observed.
- Reader repository-by-repository compatibility, optional tracked progress sync, TTS voices and latency, safe offline library data portability, current local and provider source validation. Do not label every planned integration shipped.
- Update dependencies/metadata services periodically without reviving old direct Watch client, introducing new speculative dependencies, or breaking established source boundaries.

Start with reproducible bugs instead of another broad redesign. Report precise evidence and what remains unverified. Keep AIO server setup documented, preserve user data, and thank contributors. The full historic ledger is included, not silently discarded.
