# TSUGI Reader engines — three-phase roadmap

Owner decision: 2026-12-14. Prioritize maintained community ecosystems and stop further Harbor-specific catalogue work. The active development scope is RE1–RE3 only. RE4–RE5 are a later phase; RE6–RE9 are deferred to a distant future phase. Today's target is a verified Windows candidate through RE3, not a promise of completion or authorization to skip checks.

## Baseline and preservation

- Keep the existing Suwayomi/Mihon reader, extension stores, library, preferences, downloads, trackers, local imports and reading progress working. Do not remove any installed source or migrate a user's database on account of this pivot.
- Start the new QA line at [3214d2e](https://github.com/G1NYU/TSUGI/commit/3214d2e774a293dba82cbdfd3eefb921049ad465), whose [detached Reader window and local session replay](https://github.com/G1NYU/TSUGI/actions/runs/49343794774) passed. This is Eve's verified native-window baseline, not a new installer or proof of the new engines.
- Preserve the earlier [Reader refresh/retry recovery](https://github.com/G1NYU/TSUGI/commit/9f2363f843a0353fa60de38c1d71973b1af436cd) and its [passing verification](https://github.com/G1NYU/TSUGI/actions/runs/49322191148). It is on a different descendant of the packaged Beta 2 base; reconcile just the recovery change and its tests against the selected baseline before declaring combined acceptance.
- Freeze [the Harbor line and its research](https://github.com/G1NYU/TSUGI/tree/f6980b8eb850feff5b817d5079c12606d288aad7) at its existing state. Do not introduce the Harbor-specific catalogue/bridge into the new candidate. Prior HR research is retained; HR acceptance is no longer a release gate for the new engine roadmap. Do not delete the archive or existing installations.
- Leave Eve's active branches, the published release and packaging branch untouched. No public release authorized.

## Phase 1 — active: RE1–RE3

| ID | Deliverable | Acceptance |
| --- | --- | --- |
| RE1 | Shared engine interface and routing; Suwayomi is the first adapter | Typed, backend-scoped source/title/chapter identities; existing numeric Suwayomi IDs stay lossless; preserve old library/history and progress; route queries and page operations to the owning backend; capability and error reporting; no cross-engine ID collisions, wrong-source writes or credentials in the renderer; existing native/browser regression tests pass. |
| RE2 | Kotatsu Redo desktop adapter | Use reviewed pinned Kotlin/JVM upstream, compile it for desktop with its dependencies and attribution; isolated lazy worker with restricted app-data ownership, bounded IPC and shutdown; source enumeration and explicit selection; search/browse, pagination, metadata, chapter list, authorized page rendering and resume with synthetic/authorized test content; support only verified host capabilities; report unavailable/unsupported sources clearly. |
| RE3 | Kaisoku adapter using the same normalized contract | Separately pinned upstream and isolated JVM worker/classpath; independent repository/source provenance and settings; no conflating the two forks or using Android binaries as JVM JARs; exercise the same contract tests and user flow; confirm one backend failure does not break other engines. Build a cumulative Windows test artifact and verify its integrity before sharing. |

The initial implementation supports per-engine browsing and searching through the existing Reader flow. Full cross-engine federated search, library migration and automatic tracker changes remain RE7–RE8, but basic engine-local persistence and safe restoration are prerequisites in RE1–RE3. Source/edition identity must not be inferred from display names. BatCave/Read Comics Online remain the maintainer's priority examples only where an authorized test is available; no assumption that alternate implementations provide more results or access. Compare equivalent page/result counts without fetching unauthorized copyrighted content or changing access controls.

### Technical approach and evidence

- TSUGI's existing [embedded Reader runtime](tsugi-read-runtime.md) is pinned Suwayomi v2.4.2373 plus Zulu JRE 25. Preserve that implementation; the new library workers use the existing managed Java distribution when verified compatible.
- Native routing currently lives in `packages/desktop/app/src/reading.rs`; the typed wire contract in `packages/desktop/core/src/bridge.rs` and `packages/web/src/lib/hosts/shell/reading.ts` currently mixes string source IDs with numeric manga/chapter database IDs. RE1 starts with a backend-qualified identity contract, capability representation and exhaustive routing tests. Do not change the renderer's existing numeric Suwayomi actions or persist a second identity format in the existing database until compatibility is proven.
- [Kotatsu Redo build](https://github.com/Kotatsu-Redo/kotatsu-parsers-redo/blob/d036a84e907d3a01751ba5cfd1606d65b163d703/build.gradle.kts), [parser contract](https://github.com/Kotatsu-Redo/kotatsu-parsers-redo/blob/d036a84e907d3a01751ba5cfd1606d65b163d703/src/contract/kotlin/org/koitharu/kotatsu/parsers/MangaParser.kt) and [host contract](https://github.com/Kotatsu-Redo/kotatsu-parsers-redo/blob/d036a84e907d3a01751ba5cfd1606d65b163d703/src/contract/kotlin/org/koitharu/kotatsu/parsers/MangaLoaderContext.kt) confirm a Java 17 JVM library with search/list/details/pages/configuration host services.
- [Redo bundle format](https://github.com/Kotatsu-Redo/kotatsu-parsers-redo/blob/d036a84e907d3a01751ba5cfd1606d65b163d703/docs/BUNDLE.md) is signed Android DEX, not a desktop JVM extension format. The supplied website JSON is a source inventory, not an executable desktop repository. Compile a pinned JVM library during CI instead. Do not present source discovery as independently installable updates until an actual compatible artifact pipeline exists.
- [Kaisoku build](https://github.com/glitch-228/kaisoku-parsers/blob/d4f6610519c7b93e96dc630da945d696ff3f1491/build.gradle.kts) and [host contract](https://github.com/glitch-228/kaisoku-parsers/blob/d4f6610519c7b93e96dc630da945d696ff3f1491/src/main/kotlin/org/koitharu/kotatsu/parsers/MangaLoaderContext.kt) also target Java 17. Both forks use overlapping Kotlin package names and different host contracts; do not load both versions on one classpath. Kaisoku's current module release and acceptance are Android-focused. Use the compatible JVM source library instead of assuming module ZIPs can be installed directly.
- [Desktop CLI example](https://github.com/KotatsuApp/kotatsu-dl) demonstrates a JVM host but is archived and uses obsolete interfaces, including a Nashorn assumption. Use as historical reference only. Reimplement only the host capabilities required for reviewed sources; reject unsupported operations. No browser credential extraction, challenge automation, arbitrary filesystem authority or automatic access-control workarounds.
- Review GPL-3.0 source and redistribution obligations for both libraries alongside TSUGI's AGPL-3.0 license; preserve notices and corresponding source/build references. Keep runtime updates pinned, reproducible and reviewed. No unreviewed dynamic code loading from source-list URLs.
- Design: maintain existing compact Reader UI, typography, artwork, quiet source status and theme controls. Show engine provenance with existing control patterns; no broad redesign. Unslop by @heydamir, CC BY 4.0, used as design guidance.

### Source language badges — catalogue UI acceptance (maintainer request, December 14)

The maintainer's Kotatsu Redo screenshot shows compact catalogue tiles with source marks, right-aligned language flags and separate multilingual/content indicators. Preserve that clarity using TSUGI's existing Reader row/control styling rather than redesigning Reader.

- Carry declared language metadata in each engine's source inventory and normalized source contract; preserve the original code and do not infer language from a name, country, domain or app locale.
- When the catalogue UI is implemented in RE2–RE3, show a compact right-aligned language badge on every source/extension row (including non-English, regional variants and multilingual). Use existing assets where available, short language codes with accessible full-language labels, and a globe/multilingual label for declared multi-language sources. Flags may supplement the code, but must not be the only indication. Unknown stays Unknown, not English.
- Reuse the existing `source-metadata.ts` language/filter logic and `languageLabel` presentation where applicable; extend rather than duplicate for backend-specific codes. Offer All languages, individual language choices and multilingual/unknown choices; keep content flags and engine provenance separate. Preserve regional distinctions such as pt-BR and es-419. Check keyboard focus, readable labels, narrow layouts and representative EN/FR/ES/TR/ID/multilingual/unknown fixtures.
- This is a later catalogue UI requirement, not a prerequisite to the current native RE1 routing slice. No source-list UI or language badge implementation is claimed by this documentation change.

## Phase 2 — later, not active

| ID | Deliverable |
| --- | --- |
| RE4 | Production Aidoku WASM host: evaluate the existing [Wasmer-based Aidoku runner](https://github.com/Aidoku/aidoku-rs/tree/main/crates/test-runner), complete required safe host functions, resource isolation, cancellation and compatibility tests. |
| RE5 | Aidoku Community and Amqx index/package installation and reviewed update handling; validate AIX ABI and source identities, trust, permissions, rollback and supported capabilities. |

## Phase 3 — distant future, not active

| ID | Deliverable |
| --- | --- |
| RE6 | Seanime manga-provider host feasibility and implementation, isolated and explicitly reviewed. |
| RE7 | Unified cross-engine search with pagination, cancellation, provenance and distinct-edition handling. |
| RE8 | Explicit cross-engine migration, library and tracking reconciliation preserving progress and backups. |
| RE9 | Seanime video-provider feasibility; separate media, permissions and licensing review. |

## Current checkpoint

RE1a source draft: port of previously verified refresh recovery, additive Rust/TypeScript engine-qualified routing, explicit ID and capability validation, and six native regression tests. Existing renderer calls and database/session IDs are retained. The detached source window is preserved. Kotatsu Redo and Kaisoku are not implemented yet; they cannot fall through to Suwayomi. Native compilation, packaged runtime and browser QA remain pending. No new dependency, runtime, EXE or public release. The normalized response/storage contract and actual adapters remain open. Language badges remain RE2–RE3 acceptance.

## December 14 — RE2a Redo JVM inventory QA (unverified)

RE1b `b249465` is the parent of the separate `research/tsugi-reader-redo-jvm-qa` line; the original `research/tsugi-reader-engines-qa` ref was left untouched while its [RE1a native packaged smoke](https://github.com/G1NYU/TSUGI/actions/runs/49356737449) was running. The RE2a probe compiles [Kotatsu Redo `d036a84`](https://github.com/Kotatsu-Redo/kotatsu-parsers-redo/tree/d036a84e907d3a01751ba5cfd1606d65b163d703) for Java 17, stages a separate JVM classpath, and runs an original bounded read-only source inventory launcher. It preserves canonical upstream source names, declared language codes, content type and upstream broken flags, without claiming source availability or instantiating source parsers. The QA artifact is metadata only; no upstream binaries are distributed. Gradle/runtime, real inventory and Windows execution must pass before integration. Local preflight: YAML/Python syntax and Java 17 syntax/unsupported command using signature stubs passed; the actual upstream dependency build cannot run locally because network and Gradle are unavailable. No native routing, catalogue browse, chapter or page access, app packaging, or UI badge implementation is claimed by this slice. Harbor and Eve's branches are untouched. Next: verify RE1a, integrate RE1b, verify the Redo build, then implement the isolated worker and synthetic catalogue/detail/page tests. RE3 remains open.


## December 14 — RE1a green; RE1b integrated; Redo JVM task discovery repair

[RE1a native and browser CI](https://github.com/G1NYU/TSUGI/actions/runs/49356737449) concluded successfully, including packaged server regression tests. The original `research/tsugi-reader-engines-qa` branch has been fast-forwarded to `b249465` without cancelling that run; [RE1b smoke](https://github.com/G1NYU/TSUGI/actions/runs/49360246439) is in progress. [RE2a's first isolated Redo run](https://github.com/G1NYU/TSUGI/actions/runs/49358963684) failed before library compilation: Gradle 9 reported task `tsugiRedoJvmRuntime` not found while configuration on demand was enabled. Register the task during root-project configuration via the Java library plugin, disable configuration-on-demand/cache for this invocation, and use the explicit root task path. Stage external runtime artifacts only if they are JVM JARs; the upstream JAR already includes the contract. The repair preserves the exact upstream pin. It remains unverified until the new Windows run passes. No Redo backend capability or packaging is enabled; Harbor, Eve and public releases remain untouched.


## December 14 — RE2b native inventory boundary (implementation, QA pending)

On the Redo QA branch, add the strict Rust projection of the JVM inventory envelope (pinned revision/API version, complete count, 10,000 rows, 8 MiB plus newline, exact upstream source ID grammar, no foreign-engine IDs, no unknown fields). Preserve language, content type and upstream broken flags. The normalized contract now uses nullable latest support; existing Suwayomi boolean values and existing serialized fields are unchanged. Redo capabilities remain unavailable until the native process adapter, actual JVM inventory, source operations and packaging are verified. Three new original regression tests exercise metadata, a larger catalogue and malformed/cross-engine payload rejection. The independent native/web QA workflow does not cancel the separate Redo JVM build. No new dependencies, runtime distribution, public release, or UI redesign. Next: verify both QA lines, then implement the native-owned gated process transport with bounded stdout and lifetime controls.


## December 14 — RE2b native QA workflow syntax correction

The first native-contract run [49360813637](https://github.com/G1NYU/TSUGI/actions/runs/49360813637) failed during workflow parsing (no jobs). Reproduced locally with PyYAML: the unquoted command ending in Rust module separator `read_engines::` was not valid YAML. Quote the exact command, verify the corrected YAML parses and its branch, permissions and command are unchanged, and retry. This is a workflow-only correction; no production logic changed. Actual Rust compilation and TypeScript checks remain pending.


## December 14 — RE2a verified; RE2b native gated inventory transport

[Redo JVM inventory QA](https://github.com/G1NYU/TSUGI/actions/runs/49360451838) passed: pinned JVM library compiled on Windows, 1,383 canonical source identities and 45 declared language codes, repeated inventory equality and unsupported-command rejection. [Metadata-only artifact](https://github.com/G1NYU/TSUGI/actions/runs/49360451838/artifacts/16794398294). [Native contract and web typecheck](https://github.com/G1NYU/TSUGI/actions/runs/49360973759) both concluded successfully. The new Windows-native transport uses a fixed one-shot Java bootstrap, exclusive private storage, explicit isolated classpath, Job Object assignment before releasing the gate, bounded stdout, a 60-second timeout, cancellation and process cleanup. This is lifetime containment, not a security sandbox. Java 17 local preflight with the original fixture passed startup-byte/EOF rejection, successful JSON output and nonzero exit propagation. The Windows QA job now stages and exercises the actual pinned Redo JVM and original offline failure fixtures via Rust, including cancellation, timeout, malformed/oversize responses, exclusive storage and retry. Rust/Windows integration remains pending CI; no production renderer route, network/source browsing, runtime distribution, or installer is enabled. Packaging provenance and an app-owned Redo data root are still required before enabling the route. Next: verify this native transport, then integrate the qualified inventory route and parser host operations with synthetic content. RE3 remains open; Harbor and Eve remain untouched.


## December 14 — RE1 verified; RE2b native transport QA started

[RE1b full native/browser smoke](https://github.com/G1NYU/TSUGI/actions/runs/49360246439) concluded successfully on `b249465`, including packaged Suwayomi tests. [Redo native contract QA](https://github.com/G1NYU/TSUGI/actions/runs/49360973759) also passed all 11 routing/inventory tests, desktop compilation and web typecheck. The new native gated transport is pushed at [914bce1](https://github.com/G1NYU/TSUGI/commit/914bce12fd92c65876549893ee75519abc40c0e9); [combined JVM/native transport QA](https://github.com/G1NYU/TSUGI/actions/runs/49362105517) is in progress. RE1 is verified; RE2a is verified; RE2b remains open until the actual JVM transport and failure/lifetime fixtures pass on Windows. The next acceptance slice is native-owned asset provenance, the inventory route, and the parser host for authorized synthetic browse/detail/chapter/page fixtures. No public release or installer.


## December 14 — RE2b native transport verified; qualified packaged inventory route

[Combined JVM/native QA](https://github.com/G1NYU/TSUGI/actions/runs/49362105517) concluded successfully: all three Rust transport tests passed and the real pinned Redo JVM returned 1,383 identities across 45 language codes through native transport, including timeout/cancellation/relaunch and malformed/oversize/failure recovery. The new slice connects qualified Redo inventory requests to the desktop Reader worker only when a reviewed package manifest is embedded at compile time. Normal builds with no manifest keep Redo unavailable. Parser JARs come only from the executable's reader-redo directory, with exact SHA-256/size/entry-set verification, denied-write/delete handles, a separate reading-redo data root, and the existing native-prepared Java runtime. Inventory capability is now distinct from browse/read/library; all three remain false for Redo, and Kaisoku remains unavailable. CI stages the pinned shared Zulu Java 25 distribution to verify compatibility and tests tampered, extra and missing JAR rejection plus the qualified route. No external runtime downloads from renderer inputs, public package, third-party binary artifact or installer; release packaging and license/source redistribution review are still outstanding. Next: verify this routed boundary, then the parser host and authorized synthetic catalogue/detail/chapter/page operations. Harbor and Eve remain unchanged.

