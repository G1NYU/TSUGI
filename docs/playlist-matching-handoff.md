# Imported playlist playback — proposed v0.1.14 follow-up

Base: `research/app-wide-polish` at `bb750f556c4392722dfebaa85364d145aeafa037` (also release-target/v0.1.14).

The previous `matchTransferredTracks` searched each playlist entry sequentially and only then committed the playback queue. Every shuffle repeated those searches.

## Implementation
- Queue imported metadata in the requested order; only match until the first available recording and start the existing playback path. Preserve the remaining entries, duplicate occurrences, and Play next priority. Do not apply a second shuffle to an already shuffled collection.
- Prepare at most the next three entries while music is playing; resolve other entries only when selected. Keep normal native audio prefetch and provider ownership. Remove confirmed misses without treating network errors as misses; cancel superseded foreground matching and prevent async results from overwriting queue edits.
- Source-owned cache: up to 1,000 matches; stable metadata for seven days, misses for 90 seconds, direct streams in memory for 30 seconds. Persist stable metadata only if Remember music sources is enabled. Never persist URLs, credentials or addon manifests. Removing a source or a playback failure invalidates associated cache entries.
- Queue snapshot version 2 is emitted only while unresolved metadata entries remain. Read version 1 and version 2; prevent old clients from interpreting imported metadata as playback IDs. Never restore an unresolved item as current. Do not alter playlist storage or export formats.
- Existing library progress UI becomes "Finding a playable track"; cancel remains available. No unrelated UI changes.

## Verification and release gate
Regression tests are added to the existing `music-library.test.ts` suite, already included by `.github/workflows/tsugi-music-library-evaluation.yml`; update the old unknown-version assertion in `music-feature-pack.test.ts`. Run web typecheck, lint, unit tests, standalone build, and the existing browser smoke on the development branch before preparing an installer. Live Windows playback and slow-provider acceptance require a test build. No release workflow changes or version bump are part of this patch.

Local evidence: strict TypeScript compilation of the matching, queue, and persistence modules passed. Nine isolated Node regression checks passed using the exact existing matching and storage functions. This includes first-match startup for 1,000 entries, ordered misses/duplicates, cache TTL and source isolation, cancellation, provider failures, and versioned queue restore. The container cannot resolve github.com, so a full checkout, full web typecheck/lint/Vitest/build, and Windows playback have not been run. No branch or release has been changed. The exact unified patch is prepared for approval and CI on `research/app-wide-polish`.
