# Actual native Reader bridge smoke (research-only)

This test does **not** substitute a fake bridge or serve a mocked renderer.
It drives the actual bundled Windows WebView2 with pointer input and reads
the DOM only. It hashes the already-loaded local `blob:` image bytes;
it never calls a provider, native bridge, or one-shot page capability itself.

The input fixture manifest is independently pinned: three original distinct
8x12 Mango Java-authored PNGs, a canonical exact i64 source decimal string,
catalogue title and exact chapter label. For duplicate releases a manifest
may also provide `scanlator`. Do not replace expected hashes with values
observed from the implementation under test. The actual fixture host/build
must be source-pinned and its three returned bytes independently verified.

## Run only after native app/host integration is ready

1. Build an **explicit fixture-only** private Windows candidate with the real
   native bridge and actual isolated host fixture wired into the production
   ReadAction-shaped renderer. Verify its compilation/job/source, fixture
   admission, archive hash, renderer/host file inventory; a fixture-enabled
   binary must never be shipped. Do not silently use the old Suwayomi engine.
2. Reuse the proven disposable standard-account harness from
   `b3960d5e186bd0a437d714f9b0b41f8fe98b702f` (job
   163082064235). Use the same nonadmin SID, loaded own profile, actual
   WinSta0/Default desktop, dedicated C:\\TSUGI-QA-GUID ACL, and
   `worker-temp` / `worker-evidence`. Copy the exact
   `tools/tsugi-reader-ram-qa/versioned-acceptance-common.ps1`
   Git blob `dc1f24a6872409aaa908b744b07a211ef70287b2`, verify its SHA256.
   Parent copies pinned Node, this script, manifest, and source-proven
   fixture files only. No user account, existing profile, real sources,
   credentials, or workstation.
3. Stage the exact candidate under the standard worker's own worker-temp,
   install/activate only the **approved test fixture** via the actual native
   integration's explicit test-only entry point; no direct SQLite seeding
   of progress/category/library, no fixture-ID or URL substitutions. Keep
   a fresh profile free of the old `reading/database.mv.db`. The current
   harness deliberately contains no invented activation flag or engine
   wiring. If the required native bridge is absent, fail and report blocked.
4. Invoke `actual-reader-restart.ps1` under that worker with exact
   `-AppRoot` (folder containing Tsugi.exe and web/index.html),
   `-ExeSha256 -CandidateCommit -FixtureManifest -FixtureSha256 -NodeExe
   -Evidence -CommonScript -CommonSha256`. Inputs must be contained in
   dedicated worker directories. The two real process starts use exact
   exe and actual bundled UI, not Playwright fake desktop fixture.
5. The proof is: fresh Home -> real Reader browse -> actual source ID ->
   catalogue title -> exact details -> add library confirmed -> exact
   chapter positive local ID -> decoded first page hash -> deliberate Next
   page -> decoded second page hash -> graceful chapter close confirming
   partial -> library presence -> Home Up next -> app process exits ->
   different actual process starts -> exact Up next Resume -> second
   original image, same index/count/title -> same durable chapter ID.
   Capture `first.json`, `resume.json`, `actual-reader.json` and PNG
   screenshots. The real process tree must not contain Suwayomi or a new
   legacy database. A bounded extension Java host is permitted.

The existing browser mock contract suite remains required for visual/UI
regressions; this acceptance is additional. The syntax-only workflow here
is **not** a native Reader acceptance pass. Run the actual harness only when
the source-authority, state adapter, fixture and Windows integrated app are
ready. No production source changes or publish actions.
