# Private exact 1.1.12 Reader transition packaging support. No release writes.
param(
    [Parameter(Mandatory)][string]$Runtime,
    [Parameter(Mandatory)][string]$PolicyCheckout,
    [Parameter(Mandatory)][string]$Current,
    [Parameter(Mandatory)][string]$Work,
    [Parameter(Mandatory)][string]$Receipt
)
$ErrorActionPreference='Stop'
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or (git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA) {throw 'Exact package source required'}
$runtimePin='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'
$extendedCandidate=$false
if ($env:GITHUB_REF -cin @('refs/heads/research/tsugi-1.1.14-reader-extended-qa','refs/heads/research/tsugi-1.1.14-test')) {$extendedCandidate=& (Join-Path $PSScriptRoot '../../packages/desktop/scripts/assert-reader-extended-qa.ps1')}
$familyCandidate=$env:GITHUB_REF -ceq 'refs/heads/research/tsugi-1.1.14-test' -or $extendedCandidate
$policyPin=if ($familyCandidate) {'6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472'} else {'912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3'}
$licensePin='f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8'
$Runtime=(Resolve-Path -LiteralPath $Runtime).Path
$Current=(Resolve-Path -LiteralPath $Current).Path
if (Test-Path -LiteralPath $Work) {throw 'Fresh private packaging work directory required'}
$workPath=(New-Item -ItemType Directory -Path $Work).FullName
$stubs=(New-Item -ItemType Directory -Path (Join-Path $workPath stubs)).FullName
$policy=Join-Path $workPath policies
$licenses=Join-Path $workPath licenses
$lab='tools/reader-cutover-lab'
if ($familyCandidate) {
    $product=(git rev-parse HEAD^).Trim()
    if ($product -cnotmatch '^[0-9a-f]{40}$') {throw 'Exact family policy product parent required'}
    & python "$lab/stage-policy-final.py" $PolicyCheckout $policy --family-candidate $product
} else { & python "$lab/stage-policy-final.py" $PolicyCheckout $policy }
if ($LASTEXITCODE -ne 0) {throw 'Exact reviewed policy stage failed'}
& python "$lab/license-review/stage-package-notices.py" --research-only --runtime $Runtime --runtime-manifest-sha256 $runtimePin --evidence-commit a41ba23c62c2a919d87af98b60eef99102fc1736 --output $licenses
if ($LASTEXITCODE -ne 0) {throw 'Exact license evidence stage failed'}
$jc=Join-Path $env:JAVA_HOME_21_X64 'bin/javac.exe'
if (-not (Test-Path -LiteralPath $jc -PathType Leaf)) {throw 'Expected hosted runner JDK21'}
& $jc --release 21 -encoding UTF-8 -d $stubs "$lab/TsugiReadLauncher.java"
if ($LASTEXITCODE -ne 0) {throw 'Inert compatibility class compilation failed'}
Copy-Item -LiteralPath "$lab/fetch-read-tools.ps1" -Destination $stubs
$java=Join-Path $Runtime 'jre/bin/java.exe'
& $java -cp $stubs TsugiReadLauncher
if ($LASTEXITCODE -ne 78) {throw 'Compatibility class is not inert'}
$blockedDest=Join-Path $workPath forbidden-runtime
$pwsh=(Get-Command pwsh).Source
& $pwsh -NoLogo -NoProfile -File (Join-Path $stubs 'fetch-read-tools.ps1') -Destination $blockedDest
if ($LASTEXITCODE -ne 1 -or (Test-Path -LiteralPath $blockedDest)) {throw 'Compatibility script did not fail closed'}
$classPin=(Get-FileHash -LiteralPath (Join-Path $stubs TsugiReadLauncher.class)).Hash.ToLowerInvariant()
$scriptPin=(Get-FileHash -LiteralPath (Join-Path $stubs fetch-read-tools.ps1)).Hash.ToLowerInvariant()
& python "$lab/stage_native_reader_runtime.py" --research-only --runtime $Runtime --current $Current --stubs $stubs --policy-root $policy --license-root $licenses --native-manifest-sha256 $runtimePin --native-policy-sha256 $policyPin --license-manifest-sha256 $licensePin --stub-class-sha256 $classPin --stub-script-sha256 $scriptPin
if ($LASTEXITCODE -ne 0) {throw 'Exact native Reader stage failed'}
@{source_commit=$env:GITHUB_SHA;run=$env:GITHUB_RUN_ID;runtime_manifest_sha256=$runtimePin;policy_manifest_sha256=$policyPin;license_manifest_sha256=$licensePin;stub_class_sha256=$classPin;stub_script_sha256=$scriptPin;runtime_artifact_id='18260861785';runtime_artifact_sha256='aedba0aea085f05ebf6f4e052a02ff45d87c7157517a1da6d171ba462c32a64a';research_only=$true} | ConvertTo-Json | Set-Content -LiteralPath $Receipt -Encoding utf8
