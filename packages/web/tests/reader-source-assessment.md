# Reader source assessment (test-only)

## Controlled verification

Build the existing standalone renderer, serve it on loopback, and run:

```sh
TSUGI_READER_ORIGIN=http://127.0.0.1:4188 \
TSUGI_BROWSER_VERIFIERS=verifyKotatsuSourceAssessmentBrowser \
TSUGI_REDO_HEALTH_REPORT=/absolute/test-output/reader-source-assessment.json \
node packages/web/tests/reader-browser-smoke.mjs
node --test packages/web/tests/reader-release-evidence-draft.test.mjs
```

The controlled assessment uses two authored source identities, distinct local PNG pages, and two negative/unknown inventory records. Both viewport sizes exercise the actual Reader controls. It verifies source-cover decode in catalogue and details, exact chapter ID, selected first/middle/final compositor pixels, a confirmed save/close, and distinct resume receipt. The no-account native IPC mode is **not** exercised by a browser bridge fixture. These controlled results cannot supply a distributed seed or live-provider coverage.

## Native Windows QA integration (not executed by the controlled test)

Use a disposable native app profile per explicit authorized descriptor, not a user's existing profile. The existing native app supports a loopback WebView2 DevTools endpoint with `--remote-debugging-port`; use the isolated Windows QA runner to connect Playwright CDP to that locally launched process. `assessAuthorizedNativeSources` in `reader-native-source-assessment.mjs` accepts:

- `releaseContext`: exact release source commit, executable SHA-256, parser revision, runtime SHA-256.
- `descriptors` (maximum 30): exact source ID/binding, parser/runtime revision, manga title, exact chapter ID, expected page count (3–128), explicit content authorization. Choose only lawful authorized samples; no guessed URLs, private credentials, challenge bypass or unapproved provider requests.
- `openDisposablePage(descriptor)`: launch/connect the audited exact executable in a clean idle test profile automatically, returning `{page, close}`. Do not initialize any unapproved source or read the user's real profile.
- `verifyNativeHost(page, descriptor)`: independently verify the owning native executable hash, process PID and disposable-profile status; return `{pid, executableSha256, disposableProfile:true, publicNoAccount:true}` only when checked. `publicNoAccount` must be independently verified, not assumed. The driver additionally refuses mock fixture globals or absent frozen native IPC bridge.

The driver does an exact read-only native inventory preflight before source traffic. Existing saved sources may be opened normally; new candidates are selected automatically via the app's deliberate advanced disclosure in the disposable profile. No manual user reading, seeded health successes, or direct page fetching. The actual UI performs catalogue, cover, chapter, page and close/reopen requests. The driver samples actual compositor pixels, discards images/screenshots, and records the exact fresh receipt. Missing, ambiguous, stale or failed evidence never becomes a positive. A deterministic exact native failure can yield unavailable; otherwise incomplete evidence stays unknown.

The Windows QA runner and lawful real sample set are still required; this module does not claim that they have been run. Actual source availability is subject to change and a successful sample is not proof every title or chapter works.

## Offline release seed (proposal only; not wired into production)

`reader-release-evidence-draft.mjs` is a test-only schema/validator. A release QA pipeline may generate a manifest only from actual authorized native IPC results, with both source covers, first/middle/final compositor evidence, and exact saved/reopened receipt. Public account-free, publicly authorized sample evidence only; private account results, synthetic fixtures, missing stages, conflicts, mismatched source/runtime/release and stale evidence must be excluded.

1. Verify native executable SHA and CI process/profile evidence. Attest the canonical JSON report bytes (`JSON.stringify(report)` UTF-8) independently using the trusted release workflow identity and exact release source/executable. The verifier callback must check real artifact attestation; a JSON `verified` flag is not an attestation.
2. Produce an immutable manifest bound to release identity, executable SHA, parser/runtime revision, source binding, observation timestamp (7-day validity), and hashed exact chapter sample identity. Never distribute raw titles/URLs, credentials, or user receipts. Package the manifest as data beside the **same tested executable** under authenticated release integrity; do not rebuild the executable after test to self-certify it. Native loader must authenticate the manifest digest from trusted package metadata before accepting it; no unsigned remote registry/telemetry.
3. For each exact current source, static unsupported or exact recent local negative overrides everything. A local positive remains local. A valid matching nonexpired bundled positive is a separate `release-reference-readable` label (verified on reference release, not recently read on this device). Absent, stale, mismatched, unsigned or conflicting rows remain unknown. No fictional seed if no authorized sample passed.

No production loader, manifest publication, user data changes or live-source verification are included here. The draft tests intentionally fabricate schema objects to exercise rejection; those objects are never release evidence.
