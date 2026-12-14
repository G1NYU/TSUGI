# Harbor source compatibility — approved scope (2026-12-14)

## Objective

Expose the existing compatible implementations of the maintainer's Harbor catalogue in TSUGI, using its pinned Suwayomi engine. Keep Harbor itself and its publishing pipeline unchanged. Do not execute Harbor JavaScript as Android extension code. Do not introduce an additional plugin runtime or custom ports in this cycle.

## Delivery order

| ID | Task | Status |
| --- | --- | --- |
| HR0 | BatCave and Read Comics Online: verify exact extension install, catalogue/search, covers, issue lists, page reading and progress on the existing Windows runtime | Priority; identity mapping and HR0.2 controlled-runtime QA passed; live reading open |
| HR1 | Exact source identity registry for supported Harbor allowlist entries, with domain/language review and no fuzzy automatic installs | Implemented; 26 exact published identities, CI pending |
| HR2 | Recognize Harbor manga repository URLs and parse the distinct manifest without passing it to Suwayomi's store parser | Implemented for exact Main URL; CI pending |
| HR3 | Show matched existing extensions, source provenance and supported/unavailable status; use the existing explicit trust/install flow | Implemented on integration branch; CI and live acceptance pending |
| HR7 | Verify installed source browse, search, details, chapters, page rendering, downloads and progress; preserve library and existing Mihon store behavior | Planned |

HR4–HR6 (custom ports, unmatched-source development, LNori) are removed. HR8 (general Harbor compatibility runtime) is deferred outside this scope. Unmatched entries are reported as unsupported rather than being silently substituted or ported.

## HR0 exact identities

Pinned [Keiyoushi catalogue](https://github.com/keiyoushi/extensions/blob/f08ee4344192d76d33d2eeb48da35867db98bb82/index.json), inspected December 14. These are catalogue facts, not successful installation or live reading evidence. The index advertises JARs for both extensions, with extension library version 1.6.

| Harbor ID | Mihon package | Source ID (decimal string) | Version | Language |
| --- | --- | --- | --- | --- |
| batcave | eu.kanade.tachiyomi.extension.en.batcave | 7422099479605463706 | 1.6.14 | en |
| readcomicsonline-ru | eu.kanade.tachiyomi.extension.en.readcomicsonline | 7185601298150078890 | 1.6.5 | en |

Original domains match the Harbor manifest: BatCave uses batcave.biz and Read Comics Online uses readcomicsonline.ru. Do not substitute similarly named sites. Preserve source IDs as strings.

Source inspection: [BatCave Kotlin](https://github.com/keiyoushi/extensions-source/blob/b33ebd8cff0d5440163423af8fc7cec31258e18d/src/en/batcave/src/eu/kanade/tachiyomi/extension/en/batcave/BatCave.kt) uses the upstream KeiSource implementation and challenge/session-dependent HTTP handling. [Read Comics Online Kotlin](https://github.com/keiyoushi/extensions-source/blob/b33ebd8cff0d5440163423af8fc7cec31258e18d/src/en/readcomicsonline/src/eu/kanade/tachiyomi/extension/en/readcomicsonline/ReadComicsOnline.kt) uses MMRCMS and source-specific catalogue, search, issue and page parsing. Source at this revision is inspection evidence; do not assume every line is present in the indexed JAR versions.

Harbor's [historical progress](https://github.com/G1NYU/harbor-plugins/blob/2f756ad33dcc517196244f4b4f498d00c74e0c1b/PROGRESS.md) describes prior challenge failures. The live catalogue has since included both entries. Neither historical Harbor failures nor inclusion establishes current TSUGI compatibility. Use ordinary authorized requests and respect site access controls; no challenge bypass or credential transfer.

## HR0 — BatCave installed screenshot and partial refresh correction

The maintainer's December 14 screenshot shows BatCave catalogue cards and covers, a Limited source-health state and "Reading server rejected the operation." This is evidence of partial functionality in the installed app, not proof of a particular site/parser failure. The exact installed extension version and underlying GraphQL error are not available.

Pinned [Suwayomi MangaMutation](https://github.com/Suwayomi/Suwayomi-Server/blob/v2.4.2373/server/src/main/kotlin/suwayomi/tachidesk/graphql/mutations/MangaMutation.kt#L173-L229) returns persisted manga/chapters plus an error when refresh fails. TSUGI previously rejected the entire response. The proposed correction preserves only an identity-checked complete persisted payload for that operation, marks it stale and offers an explicit retry. Other source requests continue to fail closed, using fixed diagnostic messages rather than raw provider errors.

The [Paperback implementation used by Harbor](https://github.com/karrot0/KakarotExtension/blob/0.9/stable/src/Batcave/main.ts) tolerates optional issue titles and dates; the inspected Mihon DTO requires both. This is a plausible format-compatibility difference, not a confirmed cause. Do not patch source parsing or challenge handling without the actual error and authorized fixtures. Native and integrated browser regressions are added; Windows compilation and physical source acceptance remain outstanding.

## HR0.1 validation and Harbor v1.0.4-beta reference

The approved native/renderer correction was pushed as [ffe1b4a](https://github.com/G1NYU/TSUGI/commit/ffe1b4a1044a4fde1e10f980da94edb58cdcbfd3). [Harbor v1.0.4-beta](https://github.com/HarborCommunity/Harbor/releases/tag/v1.0.4-beta) (tag commit `c4f0242a65e9a0b57da4f877e0df8b8f360aab06`) documents manga image, cache and extension persistence improvements. Its [Suwayomi GraphQL adapter](https://github.com/HarborCommunity/Harbor/blob/c4f0242a65e9a0b57da4f877e0df8b8f360aab06/src/lib/manga/sources/suwayomi/graphql.ts) distinguishes read results and failed mutations. Its [image-cache tests](https://github.com/HarborCommunity/Harbor/blob/c4f0242a65e9a0b57da4f877e0df8b8f360aab06/tests/manga-chapter-image-cache.test.ts) exercise deduplication, bounded compressed bytes and retry after failures, including BatCave-like header identities. These are separate from TSUGI's native authenticated single-slot page broker; no Harbor code, verification-window behavior, or protected-resource retrieval logic was imported.

The active QA branch previously ran only the renderer and Movies timing replay using an older native executable. Enable the existing isolated Windows Reader smoke on this branch and add a focused Source Health browser job. An authored Java extension fixture now succeeds once, throws an issue-refresh error on the second request, and succeeds on the third. The native regression verifies the actual pinned server response retains the same saved issue list and identity with a warning, then clears the warning on retry. External-source reading and the user's installed BatCave version remain unverified. These tests are not installer or release gates by themselves.

## HR0.2 — Reader verification passed

[Dedicated Reader CI](https://github.com/G1NYU/TSUGI/actions/runs/49308577672) on `51e25a4268ec46b5e9d662ffd9fb89da1abaa3db` completed successfully: 80 native unit tests passed (1 ignored), 13 packaged-runtime tests passed, 42 bounded CBZ cases passed, and 5 source-health unit tests plus the focused browser scenarios passed. The native log explicitly confirms the pinned server returned persisted issues on extension error, TSUGI retained them with a warning and recovered on retry. Browser verification confirmed the saved issues remain readable, the source becomes Limited, and successful explicit retry clears the warning. These are authored fixture results, not external-source acceptance. The [browser screenshot artifact](https://github.com/G1NYU/TSUGI/actions/runs/49308577672/artifacts/16761578938) is not an executable.

HR0 remains open until both exact reviewed extensions can complete the acceptance steps below using a current-source Windows candidate. The timing QA reuses an older native executable and cannot demonstrate the new Reader behavior on an installed desktop. No installer or public release authorized in this checkpoint.

## Acceptance

1. Use isolated Windows Reader data and the pinned production-equivalent Suwayomi runtime. Add the user-approved existing store through the current trust boundary; review exact package/version, verify installed source identity and record installation result. Do not automatically execute third-party bundles.
2. Check catalogue browsing, search, cover decode, issue ordering and page rendering with permitted material. Record whether failure occurs at extension loading, network/access control, parsing, image retrieval or reader rendering. Distinguish metadata-only verification from actual reading.
3. Exercise progress/resume, downloads and source health in the existing UI, including restart and the ordinary failed-source/empty state. Retain all existing security and release gates. Do not treat synthetic fixtures as live source acceptance.

## Catalogue scope and references

- [Harbor Main live manifest](https://g1nyu.github.io/harbor-plugins/manga/repo.json): 36 published entries at inspection.
- [Harbor publication allowlist](https://github.com/G1NYU/harbor-plugins/blob/2f756ad33dcc517196244f4b4f498d00c74e0c1b/scripts/prune-repo.ts): 41 intended IDs. The checked-in generated dist manifest is not authoritative for the live publication. Five intended entries were missing from the deployed manifest: Kayn Scans, TCB Scans, Scythe Scans, Manhwa Toon, Danke fürs Lesen.
- Earlier name/domain inventory found 34 potential Mihon counterparts across the allowlist. HR1 must establish exact source IDs, language and domain equivalence before reporting supported entries; this is not a verified working-source count.
- [TSUGI existing Reader runtime](tsugi-read-runtime.md): use its fixed broker, explicit extension review/consent, and native image delivery. No new dependencies, workflow changes, installer or release in this documentation checkpoint.

## Beta 2 integration checkpoint

- Maintainer approved a combined Windows test candidate, not a public release. To avoid concurrent changes on Eve's active Beta 2 branches, this isolated integration starts at `70e6f33039a6895e1bfa5ae35a66e232ca71d9f0` (the last successfully packaged Beta 2 source). Port only Reader recovery changes `ffe1b4a1044a4fde1e10f980da94edb58cdcbfd3` and `51e25a4268ec46b5e9d662ffd9fb89da1abaa3db` from the separate QA line. Preserve Beta 2's multiline 404 classification and Reader layout; do not copy unrelated QA-branch changes.
- The original [dedicated Reader CI](https://github.com/G1NYU/TSUGI/actions/runs/49308577672) passed; this combined tree must pass its own targeted native and browser QA. The existing Beta 2 candidate workflow remains unchanged. Eve's separate source WebView/auth probes must be reviewed before a final combined build. No new executable from this checkpoint.
- The Harbor manifest is **not** a Mihon index. HR1 exact identity registry and HR2/HR3 manifest recognition/curated catalogue are still required before adding the Harbor URL can succeed. Do not send Harbor JavaScript to Suwayomi or silently substitute another repository. HR0 live source acceptance remains open. See [Harbor source compatibility](docs/tsugi-harbor-source-compatibility.md).


## December 14 — HR1–HR3 Harbor catalogue integration

The combined [Reader CI](https://github.com/G1NYU/TSUGI/actions/runs/49322191148) at `9f2363f8` passed both native and browser jobs. The exact [published Harbor Main URL](https://g1nyu.github.io/harbor-plugins/manga/repo.json) currently returns 36 entries; 26 match the pinned [Keiyoushi index](https://github.com/keiyoushi/extensions/blob/f08ee4344192d76d33d2eeb48da35867db98bb82/index.json) by reviewed domain, language and decimal-string source ID, and all 26 still match the [current provider snapshot](https://github.com/keiyoushi/extensions/blob/f8f285eff8fd238436aaa6e16f273e1354888284/index.json). Ten published entries lack an exact reviewed match: `latestcomics-en`, `toocomic-fr`, `projectsuki`, `nhentai`, `mangaworld`, `mangaworldadult`, `lnori`, `samuraiscan`, `mangaberri`, `manhwanex`. Five allowlisted but unpublished entries are not imported. The checked-in unpruned catalogue is not the authoritative publication.

Native `packages/desktop/core/src/read_harbor.rs` validates bounded metadata fetched only from the fixed reviewed origin. No Harbor plugin bundle is retrieved or executed. The pinned Suwayomi [source loader](https://github.com/Suwayomi/Suwayomi-Server/blob/v2.4.2373/server/src/main/kotlin/suwayomi/tachidesk/graphql/dataLoaders/SourceDataLoader.kt) may return an empty source connection for uninstalled extensions. Available packages therefore require a current official provider metadata match (package, source ID, language, domain, exact version code/name and JAR URL) in addition to the registered store identity; installed packages require the actual runtime source ID. The larger provider JSON allowance is a native-only fixed route through the existing guarded broker. The native executable confirmation, refresh/review and post-install identity checks remain mandatory.

In Manga Settings, adding the exact Harbor URL saves a separate curated catalogue preference. Extensions shows matches and unavailable/unsupported rows, a local search/status filter, and an explicit provider-store registration action when needed. Removing Harbor does not remove a registered provider or installed extensions. No automatic installs, no custom ports, no new dependencies. Unslop by @heydamir, CC BY 4.0: retain the approved compact Reader controls and unboxed source rows, quiet text/status hierarchy and existing accent; no unrelated redesign.

The native, renderer, bridge, browser and exact published manifest fixture are implemented on `research/tsugi-beta2-harbor-reader-qa`. Targeted Windows native, app compilation and browser tests are required on the combined tree. Eve's additional Reader follow-up branch is not yet merged. Live site catalogue, issue/page reading and persistence are unverified. No new EXE or public release yet.

