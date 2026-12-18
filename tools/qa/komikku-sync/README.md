# SYNC-2 native-contract runner

**Developed and run here:** Python driver tests (7), with the original fixture generated and verified by the earlier two tests. Both pinned release downloads timed out here; neither authentic runtime started. Do not mark the roadmap item complete on these results.

**Upstream, pinned and digest-checked:** [SyncYomi v1.9.1 assets](https://github.com/SyncYomi/SyncYomi/releases/expanded_assets/v1.9.1), [Suwayomi v2.4.2373 release](https://github.com/Suwayomi/Suwayomi-Server/releases/tag/v2.4.2373). The optional Linux plan does not install either service, and does not use a personal account. It stages release files, checks published SHA-256, runs original test data inside a new loopback-only network namespace, then stops the children and drops all state. This workflow performs isolated QA only; it creates no installer or release.

## Inputs and run

1. Place the two exact published archives whose SHA-256 is fixed in the driver in the disposable test environment. Use Java 21 or newer (the official Linux JAR supports Java 21; this does not replicate TSUGI's separately pinned Windows bundle).
2. Pass the original fixture directory from the earlier fixture builder. The chapter folder must be `Chapter 1`, not a `Chapter 1.cbz` filename; the latter produces a different chapter URL in Suwayomi. The driver seeds the directory from the 12 original numbered CBZ pages and independently checks the exact source ID + manga URL + chapter URL before accepting a result.
3. On a disposable worker with a private network namespace (loopback only and no outside egress), run:

   ```sh
   python3 -B verify_local_sync.py --fixture /path/to/generated-fixture \
     --syncyomi-archive /path/to/syncyomi_1.9.1_linux_x86_64.tar.gz \
     --suwayomi-jar /path/to/Suwayomi-Server-v2.4.2373.jar --disposable-loopback
   ```

Omit `--suwayomi-jar` only to exercise the narrower SyncYomi v1 API echo. A v1 result is not cross-client sync. The driver seeds page 8 (index 7), checks HTTP v1 roundtrip/conditional reads, unauthorized and stale writes, waits for a new terminal Suwayomi sync state, reads page 8 and its original image from Suwayomi, then writes page 10 (index 9) via its normal authenticated GraphQL and checks that legacy v1 readback receives it. It rejects missing exact records, duplications, wrong assets and stale/failed sync status. It never uses an existing profile or API key. Secrets remain in temporary permission-restricted runtime data; neither process output nor raw responses are written to shared logs.

## Optional CI handoff (not applied)

Place `komikku-sync-local-qa.yml` at `.github/workflows/komikku-sync-local-qa.yml` on a **separate** `research/komikku-sync-local-qa` branch. Put `verify_local_sync.py`, `test_verify_local_sync.py`, and the earlier `prepare_fixture.py` in `tools/qa/komikku-sync/`. The template is branch-scoped, uses read permissions only, caps duration and release sizes, has no artifact or installer steps, strips child environments, and fails closed if network namespace or Java prerequisites are missing. No production workflow should consume this local QA result automatically.

### Report outcomes honestly

- A successful authentic runtime test would prove the pinned Linux sidecar exchange with a Komikku-format **synthetic** client. It does not show packaged TSUGI opening an actual saved reading pane, native Windows restart or stock Komikku on Android. Those are separate tests. The managed SyncYomi service is still required; none of this assumes another Android app is needed.
- If the live test fails, report the exact stage and genuine service checkout/versions without exposing a temporary API key. Do not replace incompatible identity with title matching or mark synthetic substitutes as shipped progress.
