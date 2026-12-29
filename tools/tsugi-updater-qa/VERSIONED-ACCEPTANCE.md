# Installed updater Windows acceptance (isolated CI only)

`versioned-acceptance.ps1` is an independent test harness. It never writes a release, tag, repository default branch, or installed app outside a fresh disposable GitHub Actions Windows runner. The existing official packaging/native smoke still runs separately; this adds actual installed migration and fast handoff checks.

## Produce artifacts first

Use `.github/workflows/tsugi-versioned-fixture-producer.yml` on two private diagnostic source branches. This separate producer reuses the exact SHA-pinned official v1.1.7 portable tool payload **only** after checking tool inputs are unchanged against `cc76a6478...`, and then rehashes every reused member before creating test Setup/ZIP. It actually rebuilds the native shell and web standalone; it is not the full production release pipeline. Include `tools/tsugi-updater-qa/versioned-acceptance-common.ps1` alongside the workflow. Gate checks the published predecessor remains untouched and v1.1.8/1.1.9 are not public tags/releases.

1. Branch `research/tsugi-versioned-fixture-1.1.8` from exact integrated source. Commit Windows PE stamp in `packages/desktop/app/build.rs`: FileVersion and ProductVersion `1.1.8`; both numeric FILEVERSION/PRODUCTVERSION `0x0001000100080000`. Do not change upstream Cargo workspace version 0.28.0 solely for these diagnostic versions. Workflow `TSUGI_VERSION` env selects v1.1.8 for standalone build, `verify-kai-stage.ps1 -Version`, and `build-tsugi-installer.ps1 -Version`. The producer flag is only set on native job, never in official release workflows.
2. Repeat independent version stamp for branch `research/tsugi-versioned-fixture-1.1.9`: strings `1.1.9`, numeric `0x0001000100090000`.
3. Append an empty marker commit on each: `git commit --allow-empty -m "Build TSUGI v1.1.8 versioned updater fixture [private fixture]"` and for B the corresponding `1.1.9`. Push only these two exact research refs. Build both in parallel. No release/tag/promotion workflow is invoked.
4. Review successful producer run exact HEAD SHA and artifact `tsugi-v1.1.8-versioned-fixture-windows-x64` or `...1.1.9...` from same run. Canonical Setup/ZIP/SHA256SUMS + INSTALLER-INFO + native-launch witness + REUSED-PAYLOAD.json + FIXTURE-ONLY.json. Independently download/verify bytes and source pins. Never publish these artifacts: they contain compile-time diagnostic modes and reuse older official tool binaries/source archives. Then set the fixture manifest below.

If any relevant third-party source/build input changed, producer gate fails closed; use the complete separate verified packaging recipe instead of loosening that check.

Build two real, artifact-only packages with the integrated native updater and Inno metadata. A is the migration build (version newer than official v1.1.7), B is a distinct higher version with a different native executable and exact build commit. Both diagnostic artifact builds may set the compile-time **TSUGI_VERSIONED_UPDATE_FIXTURE=1** flag. Neither diagnostic build may be published. Real shipping builds must not contain the fixture capability. The local fixture invokes the normal native stage/verify/transaction/readiness path without needing a public GitHub release. The diagnostic flag only permits a locally pinned candidate, plus deliberate startup failure and pause-after-trial test modes. It does not substitute fake process/window timings, an unverified payload, or a mocked commit.

Use the actual successful producer run(s) to obtain the exact commit, version, run ID and the Setup + portable ZIP SHA-256. Require producer `INSTALLER-INFO.json` to correspond to those bytes. A/B both must carry genuine numeric `launcher_protocol: 1` from production `verify-kai-stage.ps1`; producer and harness refuse missing/incorrect protocol. The two artifacts can follow existing `tsugi-vX.Y.Z-test-windows-x64` layout. Never derive the expected digest from an unreviewed download. Before writing inputs, parent must verify exact immutable artifact/run/source and digests. Source refs remain their actual research refs in diagnostic builds; public-trust allowlists are not relaxed.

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

Each matrix lane uses its own newly provisioned Windows runner. Hosted runners have elevated admin tokens; per-user/portable lanes invoke `versioned-standard-worker.ps1` to create a disposable local standard account with loaded profile, read-only pinned fixtures and a writable private lab/evidence folder. It verifies non-admin user SID, same Windows session, WinSta0/Default desktop and real profile before launching apps. Standard-token probe is a prerequisite; all-user lane alone runs elevated. Do not loosen scope checks. Run harness directly only on equivalent fresh standard-user (or all-user admin) Windows CI:

    ./tools/tsugi-updater-qa/versioned-acceptance.ps1 @settings

where settings names and artifact paths are shown explicitly in the workflow. On hosted elevated runners invoke `./tools/tsugi-updater-qa/versioned-standard-worker.ps1 -Settings $settings` for the standard lanes.

## Actual acceptance evidence

- `migration`: genuine official v1.1.7 Setup (hardcoded release digest and source commit) and original shipped PowerShell helper extracted from that Git object. Native app is visible, exact verified installer handle retained through READY, permit and graceful exit happen, new app becomes visible. Entire installed logical payload hashed against A's independently pinned ZIP, registration and both AppUserModelID shortcuts validated, native profile and WebView2 sentinels retained.
- Real diagnostic controller on A receives B local archive (exact size/hash/commit/version). Actual `verifying-stage` and READY, older app remains visible, then permit and graceful native close. Real new visible HWND, exact process/path, executable SHA and eventually durable committed B record. Record local preparation and close/permit-to-visible and close-to-committed separately. Five-second fast handoff acceptance limit is intentionally strict. Download and true public GitHub network OTA are **not** timed here.
- Negative cases: same-length corrupt ZIP; external exclusive maintenance gate; canceled READY (EOF); controller killed only after real pending trial is durably present, before child start; actual next-child startup failure before readiness; prove normal stable launch restores the last committed exact A binary. No fixture mode can use an arbitrary target: exact ZIP and full package checks still apply.
- Post-success: stable launcher starts committed B again, old verified A retained, B's payload/registry/shortcut/profile exact. Refuse repair/uninstall while actual B runs; unknown content in the owned staged directory must refuse destructive cleanup. Manual Setup repair uses B's exact same-version installer after close, resets to exact ordinary B package and preserves unknown root files. Uninstall removes only known installation files, shortcut/registration and version-owned state, preserving user profile plus unrelated root content.
- `fresh-user`: actual migration candidate fresh per-user install, stable launcher, exact payload/AppID, repair/uninstall/preserved native profile.
- `all-users`: actual Program Files scope, legacy shortcut/launcher layout, fast mode denied, repair/uninstall/preserved native per-user profile.
- `portable`: actual native ZIP with isolated data root, fast mode denied, no registered or global installed state.
- `staged-uninstall`: actual per-user A→B verified fast selection of visible staged binary, then direct uninstall from committed staged B without manual repair, ensuring all owned stage/legacy files removed and unrelated root/profile retained.
- `failed-trial-close-to-tray`: actual trial child loads user closeToTray true and reaches real renderer, emits rejection; native ForceClose allows prior A restored and visible with unchanged profile/setting. Independent disposable lane leaves restored A visible (ordinary close would hide to tray); others prove clean uninstall. The main migration lane also acquires a real named profile mutex after A/B shutdown and requires repair/uninstall refusal, then releases it before successful manual repair.

JSON evidence artifacts carry exact commits/digests, checks completed, timing on actual Windows processes and success/failure. Negative tests cannot alter an existing real user installation. Never treat a syntax-only job, artifact-only benchmark fixture, or a failed partial lane as shipment approval. Actual release artifacts must be independently tested without the compile-time fixture flag.
