# Explicit private v1.1.12 package recovery admission. This is build-time only;
# no runtime updater override, no fake GitHub environment, no public metadata.
function Read-NativeReaderRecovery {
    param([Parameter(Mandatory)][string]$Manifest,
          [Parameter(Mandatory)][string]$NativeExe,
          [string]$MachineUpdater,[string]$MachineUpdaterManifest)
    $ErrorActionPreference='Stop'
    if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or $env:GITHUB_REF -cne 'refs/heads/research/tsugi-1.1.12-test' -or (git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA) {throw 'Exact canonical recovery source/ref required'}
    $r=Get-Content -LiteralPath (Resolve-Path -LiteralPath $Manifest).Path -Raw | ConvertFrom-Json
    if ($r.schema -ne 1 -or $r.mode -cne 'private-native-reader-1.1.12-recovery' -or $r.research_only -isnot [bool] -or $r.research_only -ne $true -or $r.package_source -cne $env:GITHUB_SHA -or [string]$r.package_run -cne $env:GITHUB_RUN_ID -or [string]$r.package_run_attempt -cne $env:GITHUB_RUN_ATTEMPT -or $r.package_ref -cne $env:GITHUB_REF) {throw 'Wrong actual recovery package identity'}
    if ($r.original.repository -cne 'G1NYU/TSUGI' -or $r.original.commit -cne '51fa7779b2ce2bedce08a0a0e3e88cfe145188aa' -or [string]$r.original.run_id -cne '52816830716' -or [string]$r.original.run_attempt -cne '1' -or $r.original.ref -cne 'refs/heads/research/tsugi-1.1.12-test' -or $r.original.architecture -cne 'windows-x64' -or $r.original.releaseVersion -cne '1.1.12' -or $r.original.app_artifact -ne 18268973466 -or $r.original.app_archive_sha256 -cne 'afd60a5f06f3d4be9b5ce2e0bb42726b93039633a191344e86545d4ea47be689' -or $r.original.helper_artifact -ne 18268971763 -or $r.original.helper_archive_sha256 -cne 'b4dfca2be83ebab02e32244103225831066784d8ce1d3acf200b340f087edf7a' -or $r.original.exe_sha256 -cne '68b01477412bd0caf062d519d11c369f9a8d4ce747339bd6830bd5a6a44e93d2') {throw 'Wrong exact original compiled native provenance'}
    if ($r.original.renderer_artifact -ne 18266271178 -or $r.original.renderer_source_commit -cne 'b0750271c52ad75ac6ad6c703830340313f16782' -or $r.original.renderer_artifact_sha256 -cne '9045dcab655a0eaaceadfc1d12fbc6754d9d8f1dd1fe9f24af733a31e32bef87') {throw 'Original renderer receipt changed'}
    if ($r.native_test.commit -cne '04cda28aedd1dd2ab673da21e1c66f2567e76406' -or [string]$r.native_test.run_id -cne '52822523061' -or $r.native_test.job_id -ne 163511587212 -or $r.native_test.test_artifact -ne 18270662227 -or $r.native_test.test_artifact_sha256 -cne 'a8f7c3e2a71877520c5ff7b5303eb0f213df7bd2748c2e8ed9ab40e0fcfe20a2' -or $r.native_test.all_regression_groups -isnot [bool] -or $r.native_test.all_regression_groups -ne $true -or $r.native_test.feature_off -isnot [bool] -or $r.native_test.feature_off -ne $true -or $r.native_test.result -cne 'success') {throw 'Exact corrected native test evidence required'}
    if ($r.renderer.source_commit -cne 'd44e81b3948687b4b8a0c86b36dcd1c40a1f9ae3' -or $r.renderer.producer_commit -cne 'd536e8cd37aaafde8c12ab439e0c7d06e6f34dee' -or [string]$r.renderer.run_id -cne '52830301109' -or [string]$r.renderer.artifact_id -cne '18274495464' -or $r.renderer.archive_sha256 -cne 'b60dc5fc25c3df409f46252cc1508c9bd2ceed3783481ead7920142cf263bf58' -or $r.renderer.producer_result -cne 'success' -or $r.renderer.browser_job -ne 163538035453 -or $r.renderer.browser_regressions -isnot [bool] -or $r.renderer.browser_regressions -ne $true -or $r.renderer.browser_evidence_artifact -ne 18273328364 -or $r.renderer.browser_evidence_sha256 -cne '6db4140fc26a60fc96091cc0d00819d5c9c96b5db638a7cc9aa300abf6541117' -or $r.renderer.windows_test.commit -cne '649bae4157b631c9a78b39b5c62466b0724295fc' -or [string]$r.renderer.windows_test.run_id -cne '52831735042' -or $r.renderer.windows_test.job_id -ne 163542907200 -or $r.renderer.windows_test.evidence_artifact -ne 18272789953 -or $r.renderer.windows_test.evidence_sha256 -cne 'f3375ad6ae6ad65ad78c996a90bd5a9f0ea534c387ba5b920c380a09021dd9fb' -or $r.renderer.windows_test.result -cne 'success') {throw 'Exact reviewed replacement renderer evidence required'}
    $expected=@{
        'packages/web/src/app/read/page.tsx'='188f1016c9dfd934851b6fa2774c3498bf06da5c'
        'packages/web/tests/native-reader-final-browser.mjs'='595451e2de8f4257757297d1be61eb8c813752c0'
        'packages/web/tests/reader-browser-smoke.mjs'='d3b2f6da5e9d0fcd3138b27be82be7a243e8f4c1'
        'packages/web/docs/muzo-metadata-preference.md'='6ed1cd8241df8ed16c33d9a9330d5643f120eea6'
        'packages/web/src/app/music/browse.tsx'='924f3f19662f740e6d5b883d029ba723bc39935e'
        'packages/web/src/app/music/page.tsx'='77623d6c22f8d8283ae8f213233510e55e8fd963'
        'packages/web/src/app/music/use-music-suggestions.ts'='54610bf1623138f1e1cc91016d1a4182953dddd9'
        'packages/web/src/lib/music/connections.ts'='6c6fb7d274fc1e9a71aa7101d98afc284c03522d'
        'packages/web/src/lib/music/eclipse.ts'='558e688dd1237708c3365ce04c49aac4f628b0b8'
        'packages/web/src/lib/music/muzo-metadata.ts'='474a209ea2faf884bdfda88cd8126b2b3f2e3351'
        'packages/web/src/lib/music/providers.ts'='345ddd0f859be90c9b20120f73d3589b5852e45e'
        'packages/web/src/lib/music/suggestions.ts'='558bd33d7499d0e9f5110d1ec7628ddc6d436bc6'
        'packages/web/tests/muzo-metadata.test.ts'='4fa1b96d5d6c0e41580a98cb57f842431b85553f'
        'packages/desktop/core/src/read_native_registry.rs'='a4692172180a8d27f9ba6d0474f65c48078f562a'
    }
    # The only changed compiled-code-path file has the exact separately reviewed
    # cfg(test) assertion correction; this pinned blob is not a native behavior change.
    foreach ($path in $expected.Keys) {
        if ((git rev-parse "HEAD:$path").Trim() -cne $expected[$path]) {throw "Unexpected exact reviewed blob $path"}
    }
    $allowed=@($expected.Keys)+@(
        'packages/desktop/scripts/verify-kai-stage.ps1','packages/desktop/scripts/build-tsugi-installer.ps1','packages/desktop/scripts/test-tsugi-installer.ps1',
        'tools/reader-cutover-lab/assemble-native-transition-package.ps1',
        'tools/reader-cutover-lab/assert-native-reader-recovery.ps1',
        '.github/workflows/tsugi-1.1.12-test.yml'
    )
    $changed=@(git diff --name-only '51fa7779b2ce2bedce08a0a0e3e88cfe145188aa' HEAD)
    if ($LASTEXITCODE -ne 0 -or @($changed|Where-Object {$_ -cnotin $allowed}).Count -ne 0 -or @($allowed|Where-Object {$_ -cnotin $changed}).Count -ne 0) {throw 'Recovery contains unreviewed changes or missing required correction'}
    if ((Get-FileHash -LiteralPath $NativeExe).Hash.ToLowerInvariant() -cne $r.original.exe_sha256) {throw 'Reused native executable bytes differ from original compiler receipt'}
    if ([bool]$MachineUpdater -ne [bool]$MachineUpdaterManifest) {throw 'Recovery helper and original receipt required together'}
    if ($MachineUpdater) {
        if ($r.original.helper_receipt_sha256 -cnotmatch '^[0-9a-f]{64}$' -or $r.original.helper_exe_sha256 -cnotmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $MachineUpdaterManifest).Hash.ToLowerInvariant() -cne $r.original.helper_receipt_sha256 -or (Get-FileHash -LiteralPath $MachineUpdater).Hash.ToLowerInvariant() -cne $r.original.helper_exe_sha256) {throw 'Original helper receipt or binary changed'}
        $h=Get-Content -LiteralPath $MachineUpdaterManifest -Raw | ConvertFrom-Json
        foreach ($field in @('repository','commit','run_id','run_attempt','ref','architecture','releaseVersion')) {
            if ($null -eq $h.$field -or [string]$h.$field -cne [string]$r.original.$field) {throw "Original helper identity mismatch: $field"}
        }
        if ($h.machine_updater_sha256 -cne $r.original.helper_exe_sha256 -or $h.machine_fixture_only -isnot [bool] -or $h.machine_fixture_only -ne $false) {throw 'Original helper not exact normal fixture-disabled binary'}
    }
    return $r
}
