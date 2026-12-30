# Verify the fresh same-run Kai portable stage before installer creation.
param(
    [Parameter(Mandatory)][string]$Stage,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [string]$MachineUpdater,
    [string]$MachineUpdaterManifest,
    [switch]$MachineFixtureLab,
    [switch]$NativeReaderTransition,
    [ValidatePattern('^[0-9a-f]{64})
$ErrorActionPreference = 'Stop'
if ([bool]$MachineUpdater -ne [bool]$MachineUpdaterManifest) { throw 'Machine updater and its exact same-run provenance receipt must be supplied together.' }
$expectedLabRef = if ($Version -ceq '1.1.10') { 'refs/heads/research/tsugi-machine-fixture-a-1.1.10' } elseif ($Version -ceq '1.1.11') { 'refs/heads/research/tsugi-machine-fixture-b-1.1.11' } else { $null }
if ($MachineFixtureLab -and (-not $MachineUpdater -or -not $expectedLabRef -or $env:GITHUB_REF -cne $expectedLabRef)) { throw 'Machine diagnostic packaging is restricted to the exact reviewed private fixture branch/version pair.' }
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or (git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA) { throw 'Kai source revision mismatch.' }
$root = (Resolve-Path -LiteralPath $Stage).Path
$current = Join-Path $root 'current'
$exe = Join-Path $current 'Tsugi.exe'
function Require-File([string]$Path) { if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing Kai payload file: $Path" } }
function Probe([string]$Argument, [int]$Expected=0) {
    $result = Start-Process -FilePath $exe -ArgumentList $Argument -PassThru -Wait
    if ($result.ExitCode -ne $Expected) { throw "Kai native $Argument returned $($result.ExitCode), expected $Expected" }
}
function Check-Hash([string]$Path, [string]$Hash) {
    Require-File $Path
    if ($Hash -cnotmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Hash) { throw "Kai package checksum mismatch: $Path" }
}
foreach ($path in @('data','.tsugi-installed','.tsugi-kai-installed','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions','TsugiLauncher.exe','TsugiMachineUpdater.exe','.tsugi-versioned-machine','.tsugi-machine-gate','.tsugi-machine-versions','current/TsugiMachineUpdater.exe','current/Tsugi-Kai.exe','current/aiostreams-desktop.exe','current/read-tools')) {
    if (Test-Path -LiteralPath (Join-Path $root $path)) { throw "Unexpected separate-edition or mutable payload: $path" }
}
foreach ($path in @('.portable','LICENSE','current/Tsugi.exe','current/libmpv-2.dll','current/vulkan/vulkan-1.dll','current/web/index.html','current/read-launcher/TsugiReadLauncher.class','current/read-launcher/fetch-read-tools.ps1','current/music-tools/yt-dlp.exe','current/music-tools/deno.exe','current/vault-tools/aria2-next.exe','current/media-tools/ffmpeg.exe','current/media-tools/ffprobe.exe','current/reader-redo/tsugi-redo-gate.jar','current/reader-redo-source/PACKAGE-MANIFEST.json')) { Require-File (Join-Path $root $path) }
if ($NativeReaderTransition) {
    if ($Version -cne '1.1.12') {throw 'Native Reader cutover is restricted to the exact next candidate version'}
    foreach ($path in @('current/reader-runtime/manifest.json','current/reader-policies/catalog.json','current/reader-licenses/manifest.json')) {Require-File (Join-Path $root $path)}
    $runtimePin='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'
    $policyPin='912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3'
    $licensePin='f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8'
    $stubs=Join-Path $current 'read-launcher'
    if (-not $NativeReaderStubClassSha256 -or -not $NativeReaderStubScriptSha256) {throw 'Expected independent inert stub compile pins'}
    & python tools/reader-cutover-lab/stage_native_reader_runtime.py --research-only --verify-only --current $current --runtime (Join-Path $current 'reader-runtime') --policy-root (Join-Path $current 'reader-policies') --license-root (Join-Path $current 'reader-licenses') --stubs $stubs --native-manifest-sha256 $runtimePin --native-policy-sha256 $policyPin --license-manifest-sha256 $licensePin --stub-class-sha256 $NativeReaderStubClassSha256 --stub-script-sha256 $NativeReaderStubScriptSha256
    if ($LASTEXITCODE -ne 0) {throw 'Native Reader bundled pins failed'}
    if (Test-Path -LiteralPath (Join-Path $current 'reader-mango')) {throw 'Duplicate Reader runtime'}
}
$identity = [ordered]@{
    repository = $env:GITHUB_REPOSITORY
    commit = $env:GITHUB_SHA
    run_id = $env:GITHUB_RUN_ID
    run_attempt = $env:GITHUB_RUN_ATTEMPT
    ref = $env:GITHUB_REF
    package_format = 1
    launcher_protocol = 1
    architecture = 'windows-x64'
    releaseVersion = $Version
    edition = 'kai'
    distribution = 'tsugi'
}
# Stamp machine protocol only after actual same-run app/helper capability
# probes and independently pinned helper bytes. The privileged helper itself
# is installer-only and never enters the portable payload.
if ($MachineUpdater) {
    $helper=Get-Item -LiteralPath (Resolve-Path -LiteralPath $MachineUpdater).Path
    if ($helper.PSIsContainer -or ($helper.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $helper.Name -cne 'TsugiMachineUpdater.exe') { throw 'Unexpected machine helper file' }
    $receipt=Get-Content -LiteralPath (Resolve-Path -LiteralPath $MachineUpdaterManifest).Path -Raw | ConvertFrom-Json
    foreach ($field in @('repository','commit','run_id','run_attempt','ref','architecture','releaseVersion')) {
        if ($null -eq $receipt.$field -or [string]$receipt.$field -cne [string]$identity[$field]) { throw "Machine helper provenance mismatch: $field" }
    }
    if ($receipt.machine_fixture_only -isnot [bool] -or $receipt.machine_fixture_only -ne [bool]$MachineFixtureLab) { throw 'Machine helper receipt fixture admission mismatch' }
    if (@($receipt.machine_static_imports).Count -lt 2 -or @($receipt.machine_static_imports | Where-Object { $_ -cnotmatch '^[a-z0-9_.-]+\.dll$' -or $_ -match 'mpv|ffmpeg|vulkan|webview|vcruntime|msvcp[0-9]|libssl|libcrypto' }).Count -ne 0) { throw 'Machine helper receipt lacks admitted actual static PE import proof' }
    Check-Hash $helper.FullName $receipt.machine_updater_sha256
    Probe '--check-machine-launcher-protocol 1'
    $expectedFixture = if ($MachineFixtureLab) { 2 } else { 0 }
    Probe '--check-machine-fixture-disabled' $expectedFixture
    $p=Start-Process -FilePath $helper.FullName -ArgumentList '--check-machine-launcher-protocol 1' -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw 'Machine helper does not implement protocol 1' }
    $p=Start-Process -FilePath $helper.FullName -ArgumentList '--check-machine-fixture-disabled' -Wait -PassThru
    if ($p.ExitCode -ne $expectedFixture) { throw 'Machine helper fixture capability does not match exact build lane' }
    $identity['machine_launcher_protocol']=1
    if ($MachineFixtureLab) { $identity['machine_fixture_only']=$true }
}
$identity | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Encoding utf8
@'
TSUGI — Windows x64 portable package

Extract the complete ZIP into its own empty writable folder. Open current/Tsugi.exe.
Keep .portable; this copy stores its own configuration and libraries in data/.
Use a separate folder from installed TSUGI or Kai. A portable copy does not copy or migrate either installed profile.
The conventional installer instead preserves original TSUGI data under %LOCALAPPDATA%\TSUGI.
The Reader runtime is supplied by the package. Individual approved online sources still require network access.
This package is unsigned. Check its SHA-256 against the matching test artifact or official release before running.
'@ | Set-Content -LiteralPath (Join-Path $root 'README-TEST.txt') -Encoding utf8
$pe = (Get-Item -LiteralPath $exe).VersionInfo
if ($pe.ProductName -cne 'Tsugi' -or $pe.OriginalFilename -cne 'Tsugi.exe' -or $pe.ProductVersion.Trim() -cne $Version -or $pe.ProductMajorPart -ne 1) { throw 'Unexpected PE product identity' }
Probe '--check-windows-app-id G1NYU.TSUGI.Windows'
Probe '--check-windows-app-id G1NYU.TSUGI.KAI.Windows' 2
Probe '--check-tsugi-installation' 2
Probe '--check-vault-engine'
Probe '--check-media-tools'
Probe '--check-reader-webview'
foreach ($asset in @('launch-purple.jpg','world-hero.webp','world-video.webp','world-music.webp','world-read.webp','world-vault.webp')) {
    $source = Join-Path 'packages/web/public/design/launch' $asset
    $staged = Join-Path $current "web/design/launch/$asset"
    Require-File $source
    Check-Hash $staged (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
}
$vault = Join-Path $current 'vault-tools'
foreach ($path in @('SOURCE.txt','source/COPYING','source/AUTHORS','source/SOURCE.sha256')) { Require-File (Join-Path $vault $path) }
$hash = ((Get-Content -LiteralPath (Join-Path $vault 'source/SOURCE.sha256') -Raw).Trim() -split '\s+')[0]
Check-Hash (Join-Path $vault 'source/aria2-next-3.1.2-source.tar.gz') $hash
$media = Join-Path $current 'media-tools'
$wanted = @('ffmpeg.exe','ffprobe.exe','source/ffmpeg-8.1.2-source.tar.gz')
$seen = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $media 'SHA256SUMS')) {
    $hash,$name = $line -split '  ',2
    if ($name -notin $wanted -or $seen.ContainsKey($name)) { throw 'Invalid media checksum list' }
    $seen[$name] = $true
    Check-Hash (Join-Path $media $name) $hash
}
if ($seen.Count -ne $wanted.Count) { throw 'Media checksum list is incomplete' }
foreach ($file in @('SOURCE.txt','source/build-media-tools.sh','source/COPYING.LGPLv2.1','source/LICENSE.md','source/config.mak')) { Require-File (Join-Path $media $file) }
& (Join-Path $PSScriptRoot 'verify-music-tools.ps1') -Directory (Join-Path $current 'music-tools')
$notices = Join-Path $current 'reader-redo-source'
$redo = Join-Path $current 'reader-redo'
$required = @('kotatsu-redo-upstream.zip','tsugi-redo-host-source.zip','LICENSE','SOURCE.txt','PACKAGE-MANIFEST.json')
$lines = @(Get-Content -LiteralPath "$notices/SHA256SUMS.txt")
if ($lines.Count -ne $required.Count) { throw 'Kotatsu source checksum list is incomplete' }
foreach ($name in $required) {
    $matchedLines = @($lines | Where-Object { $_ -cmatch ("^[0-9a-f]{64}  " + [regex]::Escape($name) + '$') })
    if ($matchedLines.Count -ne 1) { throw "Missing Kotatsu source checksum $name" }
    Check-Hash (Join-Path $notices $name) ($matchedLines[0].Substring(0,64))
}
$embedded = (Get-Content -LiteralPath "$notices/PACKAGE-MANIFEST.json" -Raw).Trim()
$generated = python packages/desktop/scripts/read-runtime/redo-package/verify_host_package.py $redo
if ($LASTEXITCODE -ne 0 -or $generated -cne $embedded) { throw 'Assembled Kotatsu JARs differ from the build-time package manifest' }
if ($NativeReaderTransition) {
    # Native Reader is available immediately and never prepares Suwayomi.
    Probe '--check-reading-setup'
    Probe '--prepare-reading'
    Probe '--check-reading-setup'
    Probe '--check-kotatsu-read-setup'
    if (Test-Path -LiteralPath (Join-Path $current 'read-tools')) {throw 'Native Reader recreated the legacy server runtime'}
} else {
    Probe '--check-reading-setup' 2
    Probe '--prepare-reading'
    Probe '--check-reading-setup'
    Probe '--check-kotatsu-read-setup'
    & (Join-Path $PSScriptRoot 'test-read-runtime.ps1') -Runtime (Join-Path $current 'read-tools')
    Remove-Item -LiteralPath (Join-Path $current 'read-tools') -Recurse -Force
}
# Portable preparation may have created only disposable fixture data. If a probe
# ever writes normal TSUGI/Kai user data, the install smoke test must detect it.
if (Test-Path -LiteralPath (Join-Path $root 'data')) { throw 'Native probes wrote mutable data into candidate payload.' }
Write-Host 'PASS: fresh source-stamped Kai payload, isolated PE/AppUserModel identity, native bundled tools, Reader setup and corresponding source checks.'
)][string]$NativeReaderStubClassSha256,
    [ValidatePattern('^[0-9a-f]{64})
$ErrorActionPreference = 'Stop'
if ([bool]$MachineUpdater -ne [bool]$MachineUpdaterManifest) { throw 'Machine updater and its exact same-run provenance receipt must be supplied together.' }
$expectedLabRef = if ($Version -ceq '1.1.10') { 'refs/heads/research/tsugi-machine-fixture-a-1.1.10' } elseif ($Version -ceq '1.1.11') { 'refs/heads/research/tsugi-machine-fixture-b-1.1.11' } else { $null }
if ($MachineFixtureLab -and (-not $MachineUpdater -or -not $expectedLabRef -or $env:GITHUB_REF -cne $expectedLabRef)) { throw 'Machine diagnostic packaging is restricted to the exact reviewed private fixture branch/version pair.' }
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or (git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA) { throw 'Kai source revision mismatch.' }
$root = (Resolve-Path -LiteralPath $Stage).Path
$current = Join-Path $root 'current'
$exe = Join-Path $current 'Tsugi.exe'
function Require-File([string]$Path) { if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing Kai payload file: $Path" } }
function Probe([string]$Argument, [int]$Expected=0) {
    $result = Start-Process -FilePath $exe -ArgumentList $Argument -PassThru -Wait
    if ($result.ExitCode -ne $Expected) { throw "Kai native $Argument returned $($result.ExitCode), expected $Expected" }
}
function Check-Hash([string]$Path, [string]$Hash) {
    Require-File $Path
    if ($Hash -cnotmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Hash) { throw "Kai package checksum mismatch: $Path" }
}
foreach ($path in @('data','.tsugi-installed','.tsugi-kai-installed','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions','TsugiLauncher.exe','TsugiMachineUpdater.exe','.tsugi-versioned-machine','.tsugi-machine-gate','.tsugi-machine-versions','current/TsugiMachineUpdater.exe','current/Tsugi-Kai.exe','current/aiostreams-desktop.exe','current/read-tools')) {
    if (Test-Path -LiteralPath (Join-Path $root $path)) { throw "Unexpected separate-edition or mutable payload: $path" }
}
foreach ($path in @('.portable','LICENSE','current/Tsugi.exe','current/libmpv-2.dll','current/vulkan/vulkan-1.dll','current/web/index.html','current/read-launcher/TsugiReadLauncher.class','current/read-launcher/fetch-read-tools.ps1','current/music-tools/yt-dlp.exe','current/music-tools/deno.exe','current/vault-tools/aria2-next.exe','current/media-tools/ffmpeg.exe','current/media-tools/ffprobe.exe','current/reader-redo/tsugi-redo-gate.jar','current/reader-redo-source/PACKAGE-MANIFEST.json')) { Require-File (Join-Path $root $path) }
if ($NativeReaderTransition) {
    if ($Version -cne '1.1.12') {throw 'Native Reader cutover is restricted to the exact next candidate version'}
    foreach ($path in @('current/reader-runtime/manifest.json','current/reader-policies/catalog.json','current/reader-licenses/manifest.json')) {Require-File (Join-Path $root $path)}
    $runtimePin='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'
    $policyPin='912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3'
    $licensePin='f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8'
    $stubs=Join-Path $current 'read-launcher'
    $classHash=(Get-FileHash -LiteralPath (Join-Path $stubs 'TsugiReadLauncher.class')).Hash.ToLowerInvariant()
    $scriptHash=(Get-FileHash -LiteralPath (Join-Path $stubs 'fetch-read-tools.ps1')).Hash.ToLowerInvariant()
    & python tools/reader-cutover-lab/stage_native_reader_runtime.py --research-only --verify-only --current $current --runtime (Join-Path $current 'reader-runtime') --policy-root (Join-Path $current 'reader-policies') --license-root (Join-Path $current 'reader-licenses') --stubs $stubs --native-manifest-sha256 $runtimePin --native-policy-sha256 $policyPin --license-manifest-sha256 $licensePin --stub-class-sha256 $classHash --stub-script-sha256 $scriptHash
    if ($LASTEXITCODE -ne 0) {throw 'Native Reader bundled pins failed'}
    if (Test-Path -LiteralPath (Join-Path $current 'reader-mango')) {throw 'Duplicate Reader runtime'}
}
$identity = [ordered]@{
    repository = $env:GITHUB_REPOSITORY
    commit = $env:GITHUB_SHA
    run_id = $env:GITHUB_RUN_ID
    run_attempt = $env:GITHUB_RUN_ATTEMPT
    ref = $env:GITHUB_REF
    package_format = 1
    launcher_protocol = 1
    architecture = 'windows-x64'
    releaseVersion = $Version
    edition = 'kai'
    distribution = 'tsugi'
}
# Stamp machine protocol only after actual same-run app/helper capability
# probes and independently pinned helper bytes. The privileged helper itself
# is installer-only and never enters the portable payload.
if ($MachineUpdater) {
    $helper=Get-Item -LiteralPath (Resolve-Path -LiteralPath $MachineUpdater).Path
    if ($helper.PSIsContainer -or ($helper.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $helper.Name -cne 'TsugiMachineUpdater.exe') { throw 'Unexpected machine helper file' }
    $receipt=Get-Content -LiteralPath (Resolve-Path -LiteralPath $MachineUpdaterManifest).Path -Raw | ConvertFrom-Json
    foreach ($field in @('repository','commit','run_id','run_attempt','ref','architecture','releaseVersion')) {
        if ($null -eq $receipt.$field -or [string]$receipt.$field -cne [string]$identity[$field]) { throw "Machine helper provenance mismatch: $field" }
    }
    if ($receipt.machine_fixture_only -isnot [bool] -or $receipt.machine_fixture_only -ne [bool]$MachineFixtureLab) { throw 'Machine helper receipt fixture admission mismatch' }
    if (@($receipt.machine_static_imports).Count -lt 2 -or @($receipt.machine_static_imports | Where-Object { $_ -cnotmatch '^[a-z0-9_.-]+\.dll$' -or $_ -match 'mpv|ffmpeg|vulkan|webview|vcruntime|msvcp[0-9]|libssl|libcrypto' }).Count -ne 0) { throw 'Machine helper receipt lacks admitted actual static PE import proof' }
    Check-Hash $helper.FullName $receipt.machine_updater_sha256
    Probe '--check-machine-launcher-protocol 1'
    $expectedFixture = if ($MachineFixtureLab) { 2 } else { 0 }
    Probe '--check-machine-fixture-disabled' $expectedFixture
    $p=Start-Process -FilePath $helper.FullName -ArgumentList '--check-machine-launcher-protocol 1' -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw 'Machine helper does not implement protocol 1' }
    $p=Start-Process -FilePath $helper.FullName -ArgumentList '--check-machine-fixture-disabled' -Wait -PassThru
    if ($p.ExitCode -ne $expectedFixture) { throw 'Machine helper fixture capability does not match exact build lane' }
    $identity['machine_launcher_protocol']=1
    if ($MachineFixtureLab) { $identity['machine_fixture_only']=$true }
}
$identity | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Encoding utf8
@'
TSUGI — Windows x64 portable package

Extract the complete ZIP into its own empty writable folder. Open current/Tsugi.exe.
Keep .portable; this copy stores its own configuration and libraries in data/.
Use a separate folder from installed TSUGI or Kai. A portable copy does not copy or migrate either installed profile.
The conventional installer instead preserves original TSUGI data under %LOCALAPPDATA%\TSUGI.
The Reader runtime is supplied by the package. Individual approved online sources still require network access.
This package is unsigned. Check its SHA-256 against the matching test artifact or official release before running.
'@ | Set-Content -LiteralPath (Join-Path $root 'README-TEST.txt') -Encoding utf8
$pe = (Get-Item -LiteralPath $exe).VersionInfo
if ($pe.ProductName -cne 'Tsugi' -or $pe.OriginalFilename -cne 'Tsugi.exe' -or $pe.ProductVersion.Trim() -cne $Version -or $pe.ProductMajorPart -ne 1) { throw 'Unexpected PE product identity' }
Probe '--check-windows-app-id G1NYU.TSUGI.Windows'
Probe '--check-windows-app-id G1NYU.TSUGI.KAI.Windows' 2
Probe '--check-tsugi-installation' 2
Probe '--check-vault-engine'
Probe '--check-media-tools'
Probe '--check-reader-webview'
foreach ($asset in @('launch-purple.jpg','world-hero.webp','world-video.webp','world-music.webp','world-read.webp','world-vault.webp')) {
    $source = Join-Path 'packages/web/public/design/launch' $asset
    $staged = Join-Path $current "web/design/launch/$asset"
    Require-File $source
    Check-Hash $staged (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
}
$vault = Join-Path $current 'vault-tools'
foreach ($path in @('SOURCE.txt','source/COPYING','source/AUTHORS','source/SOURCE.sha256')) { Require-File (Join-Path $vault $path) }
$hash = ((Get-Content -LiteralPath (Join-Path $vault 'source/SOURCE.sha256') -Raw).Trim() -split '\s+')[0]
Check-Hash (Join-Path $vault 'source/aria2-next-3.1.2-source.tar.gz') $hash
$media = Join-Path $current 'media-tools'
$wanted = @('ffmpeg.exe','ffprobe.exe','source/ffmpeg-8.1.2-source.tar.gz')
$seen = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $media 'SHA256SUMS')) {
    $hash,$name = $line -split '  ',2
    if ($name -notin $wanted -or $seen.ContainsKey($name)) { throw 'Invalid media checksum list' }
    $seen[$name] = $true
    Check-Hash (Join-Path $media $name) $hash
}
if ($seen.Count -ne $wanted.Count) { throw 'Media checksum list is incomplete' }
foreach ($file in @('SOURCE.txt','source/build-media-tools.sh','source/COPYING.LGPLv2.1','source/LICENSE.md','source/config.mak')) { Require-File (Join-Path $media $file) }
& (Join-Path $PSScriptRoot 'verify-music-tools.ps1') -Directory (Join-Path $current 'music-tools')
$notices = Join-Path $current 'reader-redo-source'
$redo = Join-Path $current 'reader-redo'
$required = @('kotatsu-redo-upstream.zip','tsugi-redo-host-source.zip','LICENSE','SOURCE.txt','PACKAGE-MANIFEST.json')
$lines = @(Get-Content -LiteralPath "$notices/SHA256SUMS.txt")
if ($lines.Count -ne $required.Count) { throw 'Kotatsu source checksum list is incomplete' }
foreach ($name in $required) {
    $matchedLines = @($lines | Where-Object { $_ -cmatch ("^[0-9a-f]{64}  " + [regex]::Escape($name) + '$') })
    if ($matchedLines.Count -ne 1) { throw "Missing Kotatsu source checksum $name" }
    Check-Hash (Join-Path $notices $name) ($matchedLines[0].Substring(0,64))
}
$embedded = (Get-Content -LiteralPath "$notices/PACKAGE-MANIFEST.json" -Raw).Trim()
$generated = python packages/desktop/scripts/read-runtime/redo-package/verify_host_package.py $redo
if ($LASTEXITCODE -ne 0 -or $generated -cne $embedded) { throw 'Assembled Kotatsu JARs differ from the build-time package manifest' }
if ($NativeReaderTransition) {
    # Native Reader is available immediately and never prepares Suwayomi.
    Probe '--check-reading-setup'
    Probe '--prepare-reading'
    Probe '--check-reading-setup'
    Probe '--check-kotatsu-read-setup'
    if (Test-Path -LiteralPath (Join-Path $current 'read-tools')) {throw 'Native Reader recreated the legacy server runtime'}
} else {
    Probe '--check-reading-setup' 2
    Probe '--prepare-reading'
    Probe '--check-reading-setup'
    Probe '--check-kotatsu-read-setup'
    & (Join-Path $PSScriptRoot 'test-read-runtime.ps1') -Runtime (Join-Path $current 'read-tools')
    Remove-Item -LiteralPath (Join-Path $current 'read-tools') -Recurse -Force
}
# Portable preparation may have created only disposable fixture data. If a probe
# ever writes normal TSUGI/Kai user data, the install smoke test must detect it.
if (Test-Path -LiteralPath (Join-Path $root 'data')) { throw 'Native probes wrote mutable data into candidate payload.' }
Write-Host 'PASS: fresh source-stamped Kai payload, isolated PE/AppUserModel identity, native bundled tools, Reader setup and corresponding source checks.'
)][string]$NativeReaderStubScriptSha256
)
$ErrorActionPreference = 'Stop'
if ([bool]$MachineUpdater -ne [bool]$MachineUpdaterManifest) { throw 'Machine updater and its exact same-run provenance receipt must be supplied together.' }
$expectedLabRef = if ($Version -ceq '1.1.10') { 'refs/heads/research/tsugi-machine-fixture-a-1.1.10' } elseif ($Version -ceq '1.1.11') { 'refs/heads/research/tsugi-machine-fixture-b-1.1.11' } else { $null }
if ($MachineFixtureLab -and (-not $MachineUpdater -or -not $expectedLabRef -or $env:GITHUB_REF -cne $expectedLabRef)) { throw 'Machine diagnostic packaging is restricted to the exact reviewed private fixture branch/version pair.' }
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or (git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA) { throw 'Kai source revision mismatch.' }
$root = (Resolve-Path -LiteralPath $Stage).Path
$current = Join-Path $root 'current'
$exe = Join-Path $current 'Tsugi.exe'
function Require-File([string]$Path) { if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing Kai payload file: $Path" } }
function Probe([string]$Argument, [int]$Expected=0) {
    $result = Start-Process -FilePath $exe -ArgumentList $Argument -PassThru -Wait
    if ($result.ExitCode -ne $Expected) { throw "Kai native $Argument returned $($result.ExitCode), expected $Expected" }
}
function Check-Hash([string]$Path, [string]$Hash) {
    Require-File $Path
    if ($Hash -cnotmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Hash) { throw "Kai package checksum mismatch: $Path" }
}
foreach ($path in @('data','.tsugi-installed','.tsugi-kai-installed','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions','TsugiLauncher.exe','TsugiMachineUpdater.exe','.tsugi-versioned-machine','.tsugi-machine-gate','.tsugi-machine-versions','current/TsugiMachineUpdater.exe','current/Tsugi-Kai.exe','current/aiostreams-desktop.exe','current/read-tools')) {
    if (Test-Path -LiteralPath (Join-Path $root $path)) { throw "Unexpected separate-edition or mutable payload: $path" }
}
foreach ($path in @('.portable','LICENSE','current/Tsugi.exe','current/libmpv-2.dll','current/vulkan/vulkan-1.dll','current/web/index.html','current/read-launcher/TsugiReadLauncher.class','current/read-launcher/fetch-read-tools.ps1','current/music-tools/yt-dlp.exe','current/music-tools/deno.exe','current/vault-tools/aria2-next.exe','current/media-tools/ffmpeg.exe','current/media-tools/ffprobe.exe','current/reader-redo/tsugi-redo-gate.jar','current/reader-redo-source/PACKAGE-MANIFEST.json')) { Require-File (Join-Path $root $path) }
if ($NativeReaderTransition) {
    if ($Version -cne '1.1.12') {throw 'Native Reader cutover is restricted to the exact next candidate version'}
    foreach ($path in @('current/reader-runtime/manifest.json','current/reader-policies/catalog.json','current/reader-licenses/manifest.json')) {Require-File (Join-Path $root $path)}
    $runtimePin='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'
    $policyPin='912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3'
    $licensePin='f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8'
    $stubs=Join-Path $current 'read-launcher'
    $classHash=(Get-FileHash -LiteralPath (Join-Path $stubs 'TsugiReadLauncher.class')).Hash.ToLowerInvariant()
    $scriptHash=(Get-FileHash -LiteralPath (Join-Path $stubs 'fetch-read-tools.ps1')).Hash.ToLowerInvariant()
    & python tools/reader-cutover-lab/stage_native_reader_runtime.py --research-only --verify-only --current $current --runtime (Join-Path $current 'reader-runtime') --policy-root (Join-Path $current 'reader-policies') --license-root (Join-Path $current 'reader-licenses') --stubs $stubs --native-manifest-sha256 $runtimePin --native-policy-sha256 $policyPin --license-manifest-sha256 $licensePin --stub-class-sha256 $classHash --stub-script-sha256 $scriptHash
    if ($LASTEXITCODE -ne 0) {throw 'Native Reader bundled pins failed'}
    if (Test-Path -LiteralPath (Join-Path $current 'reader-mango')) {throw 'Duplicate Reader runtime'}
}
$identity = [ordered]@{
    repository = $env:GITHUB_REPOSITORY
    commit = $env:GITHUB_SHA
    run_id = $env:GITHUB_RUN_ID
    run_attempt = $env:GITHUB_RUN_ATTEMPT
    ref = $env:GITHUB_REF
    package_format = 1
    launcher_protocol = 1
    architecture = 'windows-x64'
    releaseVersion = $Version
    edition = 'kai'
    distribution = 'tsugi'
}
# Stamp machine protocol only after actual same-run app/helper capability
# probes and independently pinned helper bytes. The privileged helper itself
# is installer-only and never enters the portable payload.
if ($MachineUpdater) {
    $helper=Get-Item -LiteralPath (Resolve-Path -LiteralPath $MachineUpdater).Path
    if ($helper.PSIsContainer -or ($helper.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $helper.Name -cne 'TsugiMachineUpdater.exe') { throw 'Unexpected machine helper file' }
    $receipt=Get-Content -LiteralPath (Resolve-Path -LiteralPath $MachineUpdaterManifest).Path -Raw | ConvertFrom-Json
    foreach ($field in @('repository','commit','run_id','run_attempt','ref','architecture','releaseVersion')) {
        if ($null -eq $receipt.$field -or [string]$receipt.$field -cne [string]$identity[$field]) { throw "Machine helper provenance mismatch: $field" }
    }
    if ($receipt.machine_fixture_only -isnot [bool] -or $receipt.machine_fixture_only -ne [bool]$MachineFixtureLab) { throw 'Machine helper receipt fixture admission mismatch' }
    if (@($receipt.machine_static_imports).Count -lt 2 -or @($receipt.machine_static_imports | Where-Object { $_ -cnotmatch '^[a-z0-9_.-]+\.dll$' -or $_ -match 'mpv|ffmpeg|vulkan|webview|vcruntime|msvcp[0-9]|libssl|libcrypto' }).Count -ne 0) { throw 'Machine helper receipt lacks admitted actual static PE import proof' }
    Check-Hash $helper.FullName $receipt.machine_updater_sha256
    Probe '--check-machine-launcher-protocol 1'
    $expectedFixture = if ($MachineFixtureLab) { 2 } else { 0 }
    Probe '--check-machine-fixture-disabled' $expectedFixture
    $p=Start-Process -FilePath $helper.FullName -ArgumentList '--check-machine-launcher-protocol 1' -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw 'Machine helper does not implement protocol 1' }
    $p=Start-Process -FilePath $helper.FullName -ArgumentList '--check-machine-fixture-disabled' -Wait -PassThru
    if ($p.ExitCode -ne $expectedFixture) { throw 'Machine helper fixture capability does not match exact build lane' }
    $identity['machine_launcher_protocol']=1
    if ($MachineFixtureLab) { $identity['machine_fixture_only']=$true }
}
$identity | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Encoding utf8
@'
TSUGI — Windows x64 portable package

Extract the complete ZIP into its own empty writable folder. Open current/Tsugi.exe.
Keep .portable; this copy stores its own configuration and libraries in data/.
Use a separate folder from installed TSUGI or Kai. A portable copy does not copy or migrate either installed profile.
The conventional installer instead preserves original TSUGI data under %LOCALAPPDATA%\TSUGI.
The Reader runtime is supplied by the package. Individual approved online sources still require network access.
This package is unsigned. Check its SHA-256 against the matching test artifact or official release before running.
'@ | Set-Content -LiteralPath (Join-Path $root 'README-TEST.txt') -Encoding utf8
$pe = (Get-Item -LiteralPath $exe).VersionInfo
if ($pe.ProductName -cne 'Tsugi' -or $pe.OriginalFilename -cne 'Tsugi.exe' -or $pe.ProductVersion.Trim() -cne $Version -or $pe.ProductMajorPart -ne 1) { throw 'Unexpected PE product identity' }
Probe '--check-windows-app-id G1NYU.TSUGI.Windows'
Probe '--check-windows-app-id G1NYU.TSUGI.KAI.Windows' 2
Probe '--check-tsugi-installation' 2
Probe '--check-vault-engine'
Probe '--check-media-tools'
Probe '--check-reader-webview'
foreach ($asset in @('launch-purple.jpg','world-hero.webp','world-video.webp','world-music.webp','world-read.webp','world-vault.webp')) {
    $source = Join-Path 'packages/web/public/design/launch' $asset
    $staged = Join-Path $current "web/design/launch/$asset"
    Require-File $source
    Check-Hash $staged (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
}
$vault = Join-Path $current 'vault-tools'
foreach ($path in @('SOURCE.txt','source/COPYING','source/AUTHORS','source/SOURCE.sha256')) { Require-File (Join-Path $vault $path) }
$hash = ((Get-Content -LiteralPath (Join-Path $vault 'source/SOURCE.sha256') -Raw).Trim() -split '\s+')[0]
Check-Hash (Join-Path $vault 'source/aria2-next-3.1.2-source.tar.gz') $hash
$media = Join-Path $current 'media-tools'
$wanted = @('ffmpeg.exe','ffprobe.exe','source/ffmpeg-8.1.2-source.tar.gz')
$seen = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $media 'SHA256SUMS')) {
    $hash,$name = $line -split '  ',2
    if ($name -notin $wanted -or $seen.ContainsKey($name)) { throw 'Invalid media checksum list' }
    $seen[$name] = $true
    Check-Hash (Join-Path $media $name) $hash
}
if ($seen.Count -ne $wanted.Count) { throw 'Media checksum list is incomplete' }
foreach ($file in @('SOURCE.txt','source/build-media-tools.sh','source/COPYING.LGPLv2.1','source/LICENSE.md','source/config.mak')) { Require-File (Join-Path $media $file) }
& (Join-Path $PSScriptRoot 'verify-music-tools.ps1') -Directory (Join-Path $current 'music-tools')
$notices = Join-Path $current 'reader-redo-source'
$redo = Join-Path $current 'reader-redo'
$required = @('kotatsu-redo-upstream.zip','tsugi-redo-host-source.zip','LICENSE','SOURCE.txt','PACKAGE-MANIFEST.json')
$lines = @(Get-Content -LiteralPath "$notices/SHA256SUMS.txt")
if ($lines.Count -ne $required.Count) { throw 'Kotatsu source checksum list is incomplete' }
foreach ($name in $required) {
    $matchedLines = @($lines | Where-Object { $_ -cmatch ("^[0-9a-f]{64}  " + [regex]::Escape($name) + '$') })
    if ($matchedLines.Count -ne 1) { throw "Missing Kotatsu source checksum $name" }
    Check-Hash (Join-Path $notices $name) ($matchedLines[0].Substring(0,64))
}
$embedded = (Get-Content -LiteralPath "$notices/PACKAGE-MANIFEST.json" -Raw).Trim()
$generated = python packages/desktop/scripts/read-runtime/redo-package/verify_host_package.py $redo
if ($LASTEXITCODE -ne 0 -or $generated -cne $embedded) { throw 'Assembled Kotatsu JARs differ from the build-time package manifest' }
if ($NativeReaderTransition) {
    # Native Reader is available immediately and never prepares Suwayomi.
    Probe '--check-reading-setup'
    Probe '--prepare-reading'
    Probe '--check-reading-setup'
    Probe '--check-kotatsu-read-setup'
    if (Test-Path -LiteralPath (Join-Path $current 'read-tools')) {throw 'Native Reader recreated the legacy server runtime'}
} else {
    Probe '--check-reading-setup' 2
    Probe '--prepare-reading'
    Probe '--check-reading-setup'
    Probe '--check-kotatsu-read-setup'
    & (Join-Path $PSScriptRoot 'test-read-runtime.ps1') -Runtime (Join-Path $current 'read-tools')
    Remove-Item -LiteralPath (Join-Path $current 'read-tools') -Recurse -Force
}
# Portable preparation may have created only disposable fixture data. If a probe
# ever writes normal TSUGI/Kai user data, the install smoke test must detect it.
if (Test-Path -LiteralPath (Join-Path $root 'data')) { throw 'Native probes wrote mutable data into candidate payload.' }
Write-Host 'PASS: fresh source-stamped Kai payload, isolated PE/AppUserModel identity, native bundled tools, Reader setup and corresponding source checks.'
