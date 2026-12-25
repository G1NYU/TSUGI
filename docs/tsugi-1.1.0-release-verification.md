# TSUGI 1.1.0 — verification and release record

**Status:** Current official [v1.1.0](https://github.com/G1NYU/TSUGI/releases/tag/v1.1.0) · 25 December 2026.

This ledger distinguishes actual live user results, controlled browser/provider fixtures, real native Windows CI and publication checks. Do not copy previous candidate hashes into the final release.

## Exact official release

| Item | Result |
| --- | --- |
| Canonical repo | [G1NYU/TSUGI](https://github.com/G1NYU/TSUGI) |
| Exact application source | [`0e0252165b8927c0e17d8d8ed48bc1161c103db4`](https://github.com/G1NYU/TSUGI/commit/0e0252165b8927c0e17d8d8ed48bc1161c103db4) |
| Source tree | `7cd57e86d4e3bdf804e6a26a955d724e800a6b91` |
| Final Windows CI | [Windows migration CI 51849832716](https://github.com/G1NYU/TSUGI/actions/runs/51849832716) |
| Promotion | [Exact-artifact promotion 51853353343](https://github.com/G1NYU/TSUGI/actions/runs/51853353343) |
| Windows CI package artifact | [CI artifact 17874717391](https://github.com/G1NYU/TSUGI/actions/runs/51849832716/artifacts/17874717391) |
| CI artifact outer SHA-256 | `df49cc025f170b9b3065331c434078a73a9197909fbdc7b035c024770ab097c0` |
| Actual native visual evidence | [CI artifact 17875015406](https://github.com/G1NYU/TSUGI/actions/runs/51849832716/artifacts/17875015406) — Actual installer 538 × 399 at 96 dpi; mid-stage capture at 33% |
| Setup executable | `Tsugi-windows-x64-setup.exe` — 180,369,991 bytes |
| Setup SHA-256 | `0c2261aca9a78a254ecc5e5b9246b864b8609f6b2cacfe7666d18f86b9a52f73` |
| Portable package | `Tsugi-windows-x64.zip` — 218,230,953 bytes |
| Portable SHA-256 | `ce77ea465e849c9519160bd2b3cc939fbe85005733c3c2083ce03f8058393c23` |
| Public distribution | [v1.1.0](https://github.com/G1NYU/TSUGI/releases/tag/v1.1.0) — Latest, non-draft, non-prerelease; published 2026-12-25 21:53:12 UTC |

The final verified artifact was promoted without recompilation; the lightweight tag must resolve directly to the tested source commit.

## Evidence available before final packaging

- Published independent [Kai v1.0.2](https://github.com/G1NYU/TSUGI-KAI/releases/tag/v1.0.2), exact source `ec92f0f399c9309097881ab61a7794a21b3e6396` and Windows [run 51818270725](https://github.com/G1NYU/TSUGI-KAI/actions/runs/51818270725). It remains a separate distribution.
- Original migration baseline [run 51825969529](https://github.com/G1NYU/TSUGI/actions/runs/51825969529) passed package/native upgrade paths; it was superseded by Refract correction, not promoted.
- Corrected Refract-inclusive original migration [run 51832270005](https://github.com/G1NYU/TSUGI/actions/runs/51832270005), source `341440de8e6d5c7c904cb6ea5b5fe8bb0f39ae02`, passed all six CI jobs, real Windows 1.0.8 updater reopened in 11.709 s after the helper received permit and validated package, 1.0.8 current-user/all-users and 1.0.6 current-user upgrades preserved a profile sentinel, visible native portable launch 626 ms. Actual installer capture 538×399 at 96 dpi. **This pre-polish candidate is not the final release artifact.**
- Separate live acceptance on the corrected Refract candidate: the maintainer played an intended previously unrecorded episode on the actual installed AIO player; a target-only API read confirmed its canonical status changed from unwatched to one recorded episode. No invented playback, write or unrelated history access was required. Real movie writes, every provider/anime mapping, other profiles and physical device paths are not implied.
- The exact final source passed 1,246 local Vitest tests, 9 dedicated Node runtime tests, whole web TypeScript and ESLint, production renderer build and actual Impeccable Design acceptance before packaging. The final source integrates the subsequent optional pause synopsis, reference content advisory, annotated music defaults and three QoL improvements. Actual renderer checks at desktop and compact widths verified pause gating and pointer/keyboard resume, missing metadata fallback, advisory timing/geometry/reduced motion, same-title filter recovery after native fixture failure plus profile/title isolation, explicit diagnostics copying with all synthetic secret sentinels excluded, and one-time migration notice. Controlled bridge data is not actual provider media or physical clipboard output.
- Final AIO Main Home and Up Next acceptance: actual native fixture at 2560×1440 and 440×840 reported pause at 42/120 seconds (35%); the same exact episode appeared in Home and Up Next, and both opened the existing version picker with Resume from 0:42. Selecting a source used the exact 42000 ms start. Alternate and locked account fixtures verified isolation and no additional locked-account history reads. The Home desk retained Music and Reader; adjacent imported state, Refract, account handoff and six Home Dock widths passed. The two corrected Music browser verifiers passed, with all original layout/seek/audio continuity assertions and added Matte/Graphite coverage. A naturally completed 120-second synthetic test track was observed at native ended 120/120 before autoplay; the test-only original tone was lengthened to 900 seconds to avoid false failures during long layout checks. Production playback code did not change for that test correction.

## Final package acceptance

| Gate | Final result |
| --- | --- |
| Exact-source ancestry from official 1.0.6/1.0.7/1.0.8 | Passed exact original ancestry gate on final Windows CI |
| Windows installer compilation and handoff contract | Passed installer compilation/handoff contract on final Windows CI |
| Renderer lint, TypeScript, unit/runtime, production build and actual browser checks | Passed final Windows CI (exact renderer lint/types, unit/runtime, production and browser) (1246 Vitest tests) |
| Pinned media/Reader components and native Windows tests | Passed final native Windows and pinned media/Reader jobs |
| Package integrity/CRC, real installer, native launch, prior-scope upgrades | All six exact Windows CI jobs passed; independent artifact outer/inner CRC, setup/portable SHA-256, source/run manifests and native visual evidence verified. Real v1.0.6 current-user and v1.0.8 current-user/all-users upgrades preserved profile sentinel; native launch and helper auto-reopen verified. Exact artifact promoted and public checksum asset matched verified bytes. |
| Actual original 1.0.8 helper auto-reopen | 11316 ms from installer handoff, not download time |
| Fresh native portable launch | 649 ms observed in disposable CI profile |
| Public site / README | Canonical main README/changelog at e7a83107ed3dde3c0c389d14c9793824d0c2ef08 and gh-pages at 44840a3b918653b50bb0c33de63dcfccb818563e; Pages deployment run 51853669475 passed. Public CDN index/download and all six optimized real screenshot assets matched committed bytes; raw README matched. Actual public browser at 1440/390 passed decoded images, dialog/Escape, Upgrade guide, no horizontal overflow; Latest CTA redirected to v1.1.0, checksum verified. |
| Discord release announcement | Standard official sender passed in promotion run 51853353343 on 25 December at 21:53:29 UTC; not a user-activity webhook. |

## Public screenshots and reference material

- [Canonical README gallery](https://github.com/G1NYU/TSUGI/blob/e7a83107ed3dde3c0c389d14c9793824d0c2ef08/README.md): actual owner-provided installed v1.1.0 **test-build** captures with their approved appearance and existing privacy mosaic. These are representative installed screenshots, not proof of the exact final artifact geometry; separate final actual-renderer and native verification is recorded above.
- Public gallery images: [Home](https://github.com/G1NYU/TSUGI/blob/e7a83107ed3dde3c0c389d14c9793824d0c2ef08/branding/readme/screenshots/home-v110.webp), [AIO Movies](https://github.com/G1NYU/TSUGI/blob/e7a83107ed3dde3c0c389d14c9793824d0c2ef08/branding/readme/screenshots/movies-aio-v110.webp), [Music](https://github.com/G1NYU/TSUGI/blob/e7a83107ed3dde3c0c389d14c9793824d0c2ef08/branding/readme/screenshots/music-discover-v110.webp), [Reader](https://github.com/G1NYU/TSUGI/blob/e7a83107ed3dde3c0c389d14c9793824d0c2ef08/branding/readme/screenshots/reader-library-v110.webp), [Anime](https://github.com/G1NYU/TSUGI/blob/e7a83107ed3dde3c0c389d14c9793824d0c2ef08/branding/readme/screenshots/anime-hub-v110.webp), [Calendar](https://github.com/G1NYU/TSUGI/blob/e7a83107ed3dde3c0c389d14c9793824d0c2ef08/branding/readme/screenshots/release-calendar-v110.webp). The Markdown archive intentionally does not duplicate image assets.

## Still distinct from these gates

- Physical Windows GPU and monitor latency/scrolling, live subtitle/provider data and native actual-device audio/controller/clipboard, broad extension/repository compatibility, provider account/authorization and additional real tracking cases.
- Actual old installed client's live OTA discovery and download from public Latest are not proved by the real controlled helper/installer/reopen test. Verify against the public endpoint independently before making a full OTA claim.
- A test or successful queue acknowledgment is not itself a live remote write. Use exact canonical result verification where authorized, and never fabricate viewing history.
- Published asset SHA-256 and exact source linkage verify integrity and matching tested bytes, not an independent publisher signature.

See [maintenance guide](../MAINTAINER-GUIDE.md), [release notes](releases/v1.1.0.md), [progress ledger](../PROGRESS.md) and [Windows development](windows-development.md).
