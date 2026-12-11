# TSUGI 0.9 beta release checklist

| Channel | Version | Status |
| --- | --- | --- |
| Public stable | [v0.1.22](https://github.com/G1NYU/TSUGI/releases/tag/v0.1.22) | Existing download. |
| Previous test | [v0.1.24](https://github.com/G1NYU/TSUGI/actions/runs/48733750481/artifacts/16497272909) | Historical comparison, not the current installer. |
| Current Windows test | [v0.1.25, run 48757348338](https://github.com/G1NYU/TSUGI/actions/runs/48757348338) | Combined test candidate at `921f7241f7d0a653760e8e12c1edc8d06bc8429a`; follow Actions for status. |
| Planned public beta | `v0.9.0-beta.1` | After test approval; neither built nor published by this documentation change. |

## Hands-on test checklist

- **Install and upgrade:** match exact run and attempt, confirm clean install, upgrade and uninstall in both install scopes, retained user data, and the downloadable installer’s SHA-256. Extract the test ZIP before running setup.
- **Music:** fresh profile uses Inkline; saved preferences persist; Classic remains selectable. Preview all eleven themes, exercise playback and accent changes in bottom, expanded and floating players, and check compact spacing.
- **Reader:** try a reflowable EPUB and a Light Novel. Pocket should read at a natural pace and advance the visible passage without fighting manual navigation. Confirm manual override, resuming follow, extra voices and no Kokoro/system fallback. Fixed-layout EPUB/PDF remain outside narration support.
- **Home / Up Next / Vault:** check Books, Light Novels, Manga and Music with and without real art; artwork must never replace a real cover. Check the selected row, the four rail heights and genuinely empty versus filtered Vault states.
- **Appearance:** verify new accents, input indicators/focus, button hover/press, narrow windows and reduced motion.

Scope and renderer results: [December 11 candidate notes](tsugi-2026-12-11-installer-feedback.md), [transport themes](tsugi-transport-themes.md) and [offline Reader voices](reader-offline-voices.md). Browser fixtures alone do not prove native Windows installation, real-provider behavior or speech performance on a specific machine.

## Beta packaging and publication

1. Obtain hands-on sign-off on v0.1.25. Keep that test installer, existing stable download and public tag unchanged.
2. Build the approved source as a separate beta. The packaging script currently expects numeric Windows versions and derives installer metadata from that value. Explicitly support the semver prerelease label and exact Git tag while keeping the installer’s numeric version and existing AppId compatible with upgrades. Verify displayed identity, supported upgrades, metadata and checksum against the new payload; never rename the v0.1.25 test EXE as beta.
3. Run Windows packaging and compare the downloadable EXE hash with the tested EXE. Record the source commit, run, attempt, setup artifact and checksum.
4. Only after approval, publish `v0.9.0-beta.1` as a GitHub prerelease. Verify the assets and that the stable download does not silently switch channels. Announce the verified beta link on Discord only when authorized.
