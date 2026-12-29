# Installed updater Windows acceptance (isolated CI only)

`versioned-acceptance.ps1` is an independent test harness. It never writes a release, tag, repository default branch, or installed app outside a fresh disposable GitHub Actions Windows runner. The existing official packaging/native smoke still runs separately; this adds actual installed migration and fast handoff checks.

## Produce artifacts first

Build two real, artifact-only packages with the integrated native updater and Inno metadata. A is the migration build (version newer than official v1.1.7), B is a distinct higher version with a different native executable and exact build commit. Both diagnostic artifact builds may set the compile-time **TSUGI_VERSIONED_UPDATE_FIXTURE=1** flag. Neither diagnostic build may be published. Real shipping builds must not contain the fixture capability. The local fixture invokes the normal native stage/verify/transaction/readiness path without needing a public GitHub release. The diagnostic flag only permits a locally pinned candidate, plus deliberate startup failure and pause-after-trial test modes. It does not substitute fake process/window timings, an unverified payload, or a mocked commit.

Use the actual successful producer run(s) to obtain the exact commit, version, run ID and the Setup + portable ZIP SHA-256. Require producer `INSTALLER-INFO.json` to correspond to those bytes. The two artifacts can follow existing `tsugi-vX.Y.Z-test-windows-x64` layout. Never derive the expected digest from an unreviewed download. Before writing inputs, parent must verify exact immutable artifact/run/source and digests. Source refs remain their actual research refs in diagnostic builds; public-trust allowlists are not relaxed.

## Run

The workflow `.github/workflows/tsugi-versioned-installed-qa.yml` is restricted to `research/tsugi-versioned-installed-qa`; an initial push with no fixture manifest performs only harness syntax/helper self-tests. **It does not represent native verification.** When both artifacts are ready and independently reviewed, commit a new file `tools/tsugi-updater-qa/versioned-fixtures.json` on that branch with this structure (replace every placeholder with the verified value; don't commit this example):

    {
      "format": 1,
      "fixture_only": true,
      "migration": {
        "run_id": "<successful artifact-only run A>",
        "artifact_name": "<exact artifact A>",
        "version": "<A version>",
        "commit": "<40 lowercase hex>",
        "setup_sha256": "<64 lowercase hex>",
        "zip_sha256": "<64 lowercase hex>"
      },
      "next": {
        "run_id": "<successful artifact-only run B>",
        "artifact_name": "<exact artifact B>",
        "version": "<B version>",
        "commit": "<40 lowercase hex>",
        "setup_sha256": "<64 lowercase hex>",
        "zip_sha256": "<64 lowercase hex>"
      }
    }

Each matrix lane uses its own newly provisioned Windows runner. Run directly only within an equivalent fresh Windows CI job:

    ./tools/tsugi-updater-qa/versioned-acceptance.ps1 @settings

where settings names and artifact paths are shown explicitly in the workflow.

## Actual acceptance evidence

- `migration`: genuine official v1.1.7 Setup (hardcoded release digest and source commit) and original shipped PowerShell helper extracted from that Git object. Native app is visible, exact verified installer handle retained through READY, permit and graceful exit happen, new app becomes visible. Entire installed logical payload hashed against A's independently pinned ZIP, registration and both AppUserModelID shortcuts validated, native profile and WebView2 sentinels retained.
- Real diagnostic controller on A receives B local archive (exact size/hash/commit/version). Actual `verifying-stage` and READY, older app remains visible, then permit and graceful native close. Real new visible HWND, exact process/path, executable SHA and eventually durable committed B record. Record local preparation and close/permit-to-visible and close-to-committed separately. Five-second fast handoff acceptance limit is intentionally strict. Download and true public GitHub network OTA are **not** timed here.
- Negative cases: same-length corrupt ZIP; external exclusive maintenance gate; canceled READY (EOF); controller killed only after real pending trial is durably present, before child start; actual next-child startup failure before readiness; prove normal stable launch restores the last committed exact A binary. No fixture mode can use an arbitrary target: exact ZIP and full package checks still apply.
- Post-success: stable launcher starts committed B again, old verified A retained, B's payload/registry/shortcut/profile exact. Refuse repair/uninstall while actual B runs; unknown content in the owned staged directory must refuse destructive cleanup. Manual Setup repair uses B's exact same-version installer after close, resets to exact ordinary B package and preserves unknown root files. Uninstall removes only known installation files, shortcut/registration and version-owned state, preserving user profile plus unrelated root content.
- `fresh-user`: actual migration candidate fresh per-user install, stable launcher, exact payload/AppID, repair/uninstall/preserved native profile.
- `all-users`: actual Program Files scope, legacy shortcut/launcher layout, fast mode denied, repair/uninstall/preserved native per-user profile.
- `portable`: actual native ZIP with isolated data root, fast mode denied, no registered or global installed state.

JSON evidence artifacts carry exact commits/digests, checks completed, timing on actual Windows processes and success/failure. Negative tests cannot alter an existing real user installation. Never treat a syntax-only job, artifact-only benchmark fixture, or a failed partial lane as shipment approval. Actual release artifacts must be independently tested without the compile-time fixture flag.
