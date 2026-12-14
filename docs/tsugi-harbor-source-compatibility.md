# Harbor source compatibility — approved scope (2026-12-14)

## Objective

Expose the existing compatible implementations of the maintainer's Harbor catalogue in TSUGI, using its pinned Suwayomi engine. Keep Harbor itself and its publishing pipeline unchanged. Do not execute Harbor JavaScript as Android extension code. Do not introduce an additional plugin runtime or custom ports in this cycle.

## Delivery order

| ID | Task | Status |
| --- | --- | --- |
| HR0 | BatCave and Read Comics Online: verify exact extension install, catalogue/search, covers, issue lists, page reading and progress on the existing Windows runtime | Priority; identity mapping verified, runtime open |
| HR1 | Exact source identity registry for supported Harbor allowlist entries, with domain/language review and no fuzzy automatic installs | Next after HR0 |
| HR2 | Recognize Harbor manga repository URLs and parse the distinct manifest without passing it to Suwayomi's store parser | Planned |
| HR3 | Show matched existing extensions, source provenance and supported/unavailable status; use the existing explicit trust/install flow | Planned |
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

## Acceptance

1. Use isolated Windows Reader data and the pinned production-equivalent Suwayomi runtime. Add the user-approved existing store through the current trust boundary; review exact package/version, verify installed source identity and record installation result. Do not automatically execute third-party bundles.
2. Check catalogue browsing, search, cover decode, issue ordering and page rendering with permitted material. Record whether failure occurs at extension loading, network/access control, parsing, image retrieval or reader rendering. Distinguish metadata-only verification from actual reading.
3. Exercise progress/resume, downloads and source health in the existing UI, including restart and the ordinary failed-source/empty state. Retain all existing security and release gates. Do not treat synthetic fixtures as live source acceptance.

## Catalogue scope and references

- [Harbor Main live manifest](https://g1nyu.github.io/harbor-plugins/manga/repo.json): 36 published entries at inspection.
- [Harbor publication allowlist](https://github.com/G1NYU/harbor-plugins/blob/2f756ad33dcc517196244f4b4f498d00c74e0c1b/scripts/prune-repo.ts): 41 intended IDs. The checked-in generated dist manifest is not authoritative for the live publication. Five intended entries were missing from the deployed manifest: Kayn Scans, TCB Scans, Scythe Scans, Manhwa Toon, Danke fürs Lesen.
- Earlier name/domain inventory found 34 potential Mihon counterparts across the allowlist. HR1 must establish exact source IDs, language and domain equivalence before reporting supported entries; this is not a verified working-source count.
- [TSUGI existing Reader runtime](tsugi-read-runtime.md): use its fixed broker, explicit extension review/consent, and native image delivery. No new dependencies, workflow changes, installer or release in this documentation checkpoint.
