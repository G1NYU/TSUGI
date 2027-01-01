# Assemble exact real native/renderer outputs into a fresh private normal package.
# Inputs are already extracted from independently SHA/pinned immutable archives.
param(
    [Parameter(Mandatory)][string]$NativeRoot,
    [Parameter(Mandatory)][string]$RendererRoot,
    [Parameter(Mandatory)][string]$RendererArtifactId,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$RendererArtifactSha256,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$RendererSourceCommit,
    [Parameter(Mandatory)][string]$PreviousZip,
    [Parameter(Mandatory)][string]$PolicyCheckout,
    [Parameter(Mandatory)][string]$Stage,
    [Parameter(Mandatory)][string]$Work,
    [Parameter(Mandatory)][string]$Receipt,
    [string]$NativeReaderRecoveryManifest
)
$ErrorActionPreference='Stop'
$sameRun13=$env:GITHUB_REF -ceq 'refs/heads/research/tsugi-1.1.13-test'
$extendedCandidate=$false
if ($env:GITHUB_REF -cin @('refs/heads/research/tsugi-1.1.14-reader-extended-qa','refs/heads/research/tsugi-1.1.14-test')) {$extendedCandidate=& (Join-Path $PSScriptRoot '../../packages/desktop/scripts/assert-reader-extended-qa.ps1')}
$sameRun14=$env:GITHUB_REF -ceq 'refs/heads/research/tsugi-1.1.14-test' -or $extendedCandidate
$sameRun=$sameRun13 -or $sameRun14
$expectedVersion=if ($sameRun14) {'1.1.14'} elseif ($sameRun13) {'1.1.13'} else {'1.1.12'}
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or (-not $sameRun -and $env:GITHUB_REF -cne 'refs/heads/research/tsugi-1.1.12-test') -or ($sameRun -and $NativeReaderRecoveryManifest) -or (git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA) {throw 'Exact next-candidate source/ref required'}
if ($sameRun -and $RendererSourceCommit -cne $env:GITHUB_SHA) {throw 'Same-run renderer source mismatch'}
$NativeRoot=(Resolve-Path -LiteralPath $NativeRoot).Path
$RendererRoot=(Resolve-Path -LiteralPath $RendererRoot).Path
$PreviousZip=(Resolve-Path -LiteralPath $PreviousZip).Path
$runtimePin='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'
$policyPin=if ($sameRun14) {'6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472'} else {'912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3'}
$licensePin='f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8'
$previousCommit=if ($sameRun14) {'cae1d31e1a1321c03dc109e8d0db364d9d294e97'} else {'ef989756554cc4def85fefe202ccefd88f651e3c'}
$previousDigest=if ($sameRun14) {'8898f4b8e907861ef7f40b51345e67db2927bcd9cd0772b68f6d3ca60b2662a0'} else {'58e3be8450b24cc046c18cb92b74602bd347482fab2afafbd49e60c177518b03'}
$previousSize=if ($sameRun14) {379880564} else {221138836}
if ((Get-Item -LiteralPath $PreviousZip).Length -ne $previousSize -or (Get-FileHash -LiteralPath $PreviousZip).Hash.ToLowerInvariant() -cne $previousDigest) {throw 'Wrong immutable public predecessor ZIP'}
git diff --exit-code $previousCommit HEAD -- packages/desktop/scripts/fetch-music-tools.ps1 packages/desktop/scripts/verify-music-tools.ps1 packages/desktop/scripts/fetch-vault-tools.ps1 packages/desktop/scripts/build-media-tools.sh
if ($LASTEXITCODE -ne 0) {throw 'Cannot reuse prior tool bytes after changed tool scripts'}
$nativeReceipt=Get-Content -LiteralPath (Join-Path $NativeRoot 'NATIVE-READER-BUILD-RECEIPT.json') -Raw | ConvertFrom-Json
if ($NativeReaderRecoveryManifest) {
    . tools/reader-cutover-lab/assert-native-reader-recovery.ps1
    $recovery=Read-NativeReaderRecovery -Manifest $NativeReaderRecoveryManifest -NativeExe (Join-Path $NativeRoot Tsugi.exe)
    foreach ($field in @('repository','commit','run_id','run_attempt','ref','architecture','releaseVersion','exe_sha256','renderer_artifact','renderer_artifact_sha256','renderer_source_commit')) {
        if ([string]$nativeReceipt.$field -cne [string]$recovery.original.$field) {throw "Original native receipt changed: $field"}
    }
    if ($recovery.original.native_receipt_sha256 -cnotmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath (Join-Path $NativeRoot 'NATIVE-READER-BUILD-RECEIPT.json')).Hash.ToLowerInvariant() -cne $recovery.original.native_receipt_sha256 -or $nativeReceipt.runtime_manifest_sha256 -cne $runtimePin -or $nativeReceipt.policy_catalog_sha256 -cne $policyPin -or $nativeReceipt.redo_manifest_sha256 -cne '5e2d7f8eb3c59399cfc0e836bc6614c62065d7465a0451058af2fe214b72f15f' -or $recovery.renderer.archive_sha256 -cne $RendererArtifactSha256 -or $recovery.renderer.source_commit -cne $RendererSourceCommit -or [string]$recovery.renderer.artifact_id -cne $RendererArtifactId) {throw 'Exact original native/updated renderer recovery identity mismatch'}
} else {
    if ($nativeReceipt.commit -cne $env:GITHUB_SHA -or $nativeReceipt.ref -cne $env:GITHUB_REF -or [string]$nativeReceipt.run_id -cne $env:GITHUB_RUN_ID -or [string]$nativeReceipt.run_attempt -cne $env:GITHUB_RUN_ATTEMPT -or $nativeReceipt.releaseVersion -cne $expectedVersion -or $nativeReceipt.runtime_manifest_sha256 -cne $runtimePin -or $nativeReceipt.policy_catalog_sha256 -cne $policyPin -or $nativeReceipt.renderer_artifact_sha256 -cne $RendererArtifactSha256 -or $nativeReceipt.renderer_source_commit -cne $RendererSourceCommit -or [string]$nativeReceipt.renderer_artifact -cne $RendererArtifactId -or $nativeReceipt.redo_manifest_sha256 -cnotmatch '^[0-9a-f]{64}$') {throw 'Native artifact exact receipt mismatch'}
}
if ($sameRun13 -and ($nativeReceipt.redo_artifact -ne 18328947971 -or $nativeReceipt.redo_manifest_sha256 -cne '676918f7396eb92e1308cb61c4c068928a00fbcd9ea8d5effcc9418463deea4a' -or $nativeReceipt.renderer_pending -isnot [bool] -or $nativeReceipt.renderer_pending)) {throw 'Same-run 1.1.13 native receipt lacks exact approved refreshed parser and verified renderer'}
if ($sameRun14 -and ($nativeReceipt.redo_artifact -ne 18358556026 -or $nativeReceipt.redo_manifest_sha256 -cne '34d3eb1f4907556424351c291bab6b57a6a8276a4618549dad45b1307c54aa92' -or $nativeReceipt.renderer_pending -isnot [bool] -or $nativeReceipt.renderer_pending)) {throw 'Same-run 1.1.14 native receipt lacks exact approved diagnostics/title/AVIF parser and verified renderer'}
$exe=Join-Path $NativeRoot Tsugi.exe
$pe=Get-Item -LiteralPath $exe
if ($nativeReceipt.exe_sha256 -cne (Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant() -or $pe.VersionInfo.ProductName -cne 'Tsugi' -or $pe.VersionInfo.OriginalFilename -cne 'Tsugi.exe' -or $pe.VersionInfo.ProductVersion.Trim() -cne $expectedVersion) {throw 'Real candidate PE identity mismatch'}
if ($sameRun) {
    $v=$pe.VersionInfo
    $numericVersion="$expectedVersion.0"
    if ("$($v.ProductMajorPart).$($v.ProductMinorPart).$($v.ProductBuildPart).$($v.ProductPrivatePart)" -cne $numericVersion -or "$($v.FileMajorPart).$($v.FileMinorPart).$($v.FileBuildPart).$($v.FilePrivatePart)" -cne $numericVersion) {throw 'Wrong actual numeric PE versions'}
}
foreach ($path in @('reader-runtime/manifest.json','reader-policies/catalog.json','reader-redo-source/PACKAGE-MANIFEST.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $NativeRoot $path) -PathType Leaf)) {throw "Native input missing $path"}
}
if ((Get-FileHash -LiteralPath (Join-Path $NativeRoot 'reader-runtime/manifest.json')).Hash.ToLowerInvariant() -cne $runtimePin -or (Get-FileHash -LiteralPath (Join-Path $NativeRoot 'reader-policies/catalog.json')).Hash.ToLowerInvariant() -cne $policyPin -or (Get-FileHash -LiteralPath (Join-Path $NativeRoot 'reader-redo-source/PACKAGE-MANIFEST.json')).Hash.ToLowerInvariant() -cne $nativeReceipt.redo_manifest_sha256) {throw 'Native artifact runtime/Redo/catalog differs from compile receipt'}
if (Test-Path -LiteralPath $Stage) {throw 'Fresh package stage required'}
$root=(New-Item -ItemType Directory -Path $Stage).FullName
$current=(New-Item -ItemType Directory -Path (Join-Path $root current)).FullName
New-Item -ItemType File -Path (Join-Path $root '.portable') | Out-Null
Copy-Item -LiteralPath LICENSE -Destination $root
Copy-Item -LiteralPath $exe -Destination $current
Get-ChildItem -LiteralPath $NativeRoot -File -Filter '*.dll' | ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $current}
foreach ($name in @('licenses','vulkan')) {Copy-Item -LiteralPath (Join-Path $NativeRoot $name) -Destination $current -Recurse}
Copy-Item -LiteralPath packages/desktop/THIRD-PARTY.md -Destination $current
if (-not (Test-Path -LiteralPath (Join-Path $RendererRoot index.html) -PathType Leaf)) {throw 'Missing validated renderer index'}
Copy-Item -LiteralPath $RendererRoot -Destination (Join-Path $current web) -Recurse
# Only exact existing independent distribution tools from published predecessor;
# never copy its app, renderer, legacy Reader runtime, launcher, or profile.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead($PreviousZip)
try {
    $selected=@($archive.Entries | Where-Object {$_.FullName -cmatch '^current/(music-tools|vault-tools|media-tools)/' -and -not $_.FullName.EndsWith('/')})
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    if ($selected.Count -lt 3) {throw 'Missing pinned independent tools'}
    foreach ($entry in $selected) {
        $path=$entry.FullName.Substring('current/'.Length)
        if ($path -match '[\\:]|(^|/)\.\.?(/|$)' -or -not $seen.Add($path)) {throw 'Unsafe or duplicate predecessor tool path'}
        $out=Join-Path $current $path
        New-Item -ItemType Directory -Path (Split-Path -Parent $out) -Force | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$out,$false)
    }
} finally {$archive.Dispose()}
& tools/reader-cutover-lab/prepare-native-reader-stage.ps1 -Runtime (Join-Path $NativeRoot 'reader-runtime') -PolicyCheckout $PolicyCheckout -Current $current -Work $Work -Receipt $Receipt
# Redo uses exactly the same new Java, independent JAR/source paths, not a second JRE.
Copy-Item -LiteralPath (Join-Path $NativeRoot 'reader-redo'),(Join-Path $NativeRoot 'reader-redo-source') -Destination $current -Recurse
$redoManifest=python packages/desktop/scripts/read-runtime/redo-package/verify_host_package.py (Join-Path $current 'reader-redo')
if ($LASTEXITCODE -ne 0 -or ($redoManifest -join '') -cne (Get-Content -LiteralPath (Join-Path $current 'reader-redo-source/PACKAGE-MANIFEST.json') -Raw).Trim()) {throw 'Exact included Redo graph mismatch'}
$redoHash=(Get-FileHash -LiteralPath (Join-Path $current 'reader-redo-source/PACKAGE-MANIFEST.json')).Hash.ToLowerInvariant()
if ($redoHash -cne $nativeReceipt.redo_manifest_sha256) {throw 'Redo manifest differs from compile receipt'}
foreach ($name in @('read-tools','reader-mango','data','webview2')) {if (Test-Path -LiteralPath (Join-Path $current $name)) {throw 'Retired/duplicate runtime/user state in portable stage'}}
Write-Host "PRIVATE_NATIVE_READER_STAGE_READY $($nativeReceipt.exe_sha256) $redoHash $($selected.Count) exact predecessor tool files"
