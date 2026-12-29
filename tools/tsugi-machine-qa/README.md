# Private machine updater acceptance

This harness is restricted to disposable GitHub-hosted Windows runners. It is not a distributable updater or an elevation workaround.

The real public v1.1.9 default installer and portable ZIP are independently pinned by SHA-256. A and B must be distinct, genuinely compiled machine diagnostic candidates from reviewed successful runs with `TSUGI_MACHINE_UPDATE_FIXTURE=1`; their Setup packages and ZIPs must have matching source and release stamps. Normal release builds are compiled separately, must pass `--check-machine-fixture-disabled` on both normal app and normal helper, and must never be replaced with this diagnostic output.

Create an **unpublished QA-only** `fixture-pins.json` in this directory after both candidate artifacts exist:
```json
{
  "format": 1,
  "fixture_only": true,
  "a": {
    "artifact_id": 0,
    "artifact_run_id": 0,
    "artifact_job_id": 0,
    "artifact_commit": "<exact package recovery workflow source SHA>",
    "run_id": 0,
    "original_ref": "<exact original compiled private branch ref>",
    "native_artifact_id": 0,
    "native_artifact_sha256": "<original green native artifact archive SHA>",
    "renderer_artifact_id": 0,
    "renderer_artifact_sha256": "<original green renderer artifact archive SHA>",
    "artifact_sha256": "<outer artifact zip SHA256>",
    "setup_sha256": "<inner Setup SHA256>",
    "zip_sha256": "<inner portable SHA256>",
    "helper_sha256": "<exact protected machine helper SHA256>",
    "commit": "<40 lowercase hex source identity>",
    "version": "<real candidate version>"
  },
  "b": {
    "artifact_id": 0,
    "artifact_run_id": 0,
    "artifact_job_id": 0,
    "artifact_commit": "<exact package recovery workflow source SHA>",
    "run_id": 0,
    "original_ref": "<exact original compiled private branch ref>",
    "native_artifact_id": 0,
    "native_artifact_sha256": "<original green native artifact archive SHA>",
    "renderer_artifact_id": 0,
    "renderer_artifact_sha256": "<original green renderer artifact archive SHA>",
    "artifact_sha256": "<outer artifact zip SHA256>",
    "setup_sha256": "<inner Setup SHA256>",
    "zip_sha256": "<inner portable SHA256>",
    "helper_sha256": "<exact machine helper SHA256>",
    "commit": "<40 lowercase hex source identity>",
    "version": "<real newer candidate version>"
  }
}
```
Replace every placeholder with the independently verified producer witness. The independently verified package-only recovery artifact identifies the actual recovery run/job/commit separately from the original compiled source/run/ref. The recovery receipt pins both exact original green artifact archives and the two exact packaging gate corrections. The workflow rejects missing, stale or mismatched artifacts. The private run branch name begins `research/tsugi-machine-acceptance-run-`.

Seven independent real Windows lanes: fresh explicit canonical All Users Setup, public all-users predecessor migration and ordinary direct launch, actual successful prepared A→B handoff with final protected permit acknowledgement before closure, preparation cancellation, visible-trial rollback, exact owned helper interruption during trial, and second concurrent ordinary-account refusal. The harness independently observes actual native TSUGI HWND, exact path/hash/owner SID/session and process token elevation, journal/durable commit, profile sentinels, HKLM registration, stable shortcut identity, effective ACL read/write/delete/security permissions, and installed/uninstalled ownership. Success requires both close-to-visible and close-to-committed ≤5 seconds; preparation is measured separately.

The hosted host launches the exact machine helper from a separate genuine administrative token **only after** the ordinary supervisor's authorization request. This is the explicitly approved fixture stand-in for UAC consent, never automation of the secure-desktop credential prompt. The helper must still authenticate the real normal-user supervisor and actual app session over production IPC. Hosted workers are separate ordinary SIDs on one real interactive desktop; independent Windows logon sessions and real UAC accept/deny with alternate administrator credentials require separate physical or dedicated VM acceptance. Do not claim those were exercised by these hosted tests.

No release/tag/promotion writes. No fixture publication. No credentials in source or logs. Leave a failed disposable runner intact; never force-close unknown processes or delete a live user profile.
