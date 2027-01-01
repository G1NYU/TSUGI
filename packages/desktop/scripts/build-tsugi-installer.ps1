# Compile only the validated application payload. No source compilation here.
param(
    [Parameter(Mandatory)][string]$PortableZip,
    [Parameter(Mandatory)][string]$OutputDir,
    [Parameter(Mandatory)][string]$Compiler,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [string]$AcceptedEvaluationManifest,
    [string]$NativeReaderRecoveryManifest,
    [string]$MachineUpdater,
    [string]$MachineUpdaterManifest,
    [switch]$MachineFixtureLab,
    [ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+-beta\.[1-9][0-9]*$')][string]$DisplayVersion
)
$ErrorActionPreference = 'Stop'
if ($Version -ceq '1.1.13' -and ($env:GITHUB_REF -cne 'refs/heads/research/tsugi-1.1.13-test' -or $NativeReaderRecoveryManifest -or $MachineFixtureLab -or $DisplayVersion)) {throw 'Private 1.1.13 native candidate requires exact normal same-run branch'}
$extendedCandidate=$false
if ($env:GITHUB_REF -cin @('refs/heads/research/tsugi-1.1.14-reader-extended-qa','refs/heads/research/tsugi-1.1.14-test')) {$extendedCandidate=& (Join-Path $PSScriptRoot 'assert-reader-extended-qa.ps1')}
if ($Version -ceq '1.1.14' -and (($env:GITHUB_REF -cne 'refs/heads/research/tsugi-1.1.14-test' -and -not $extendedCandidate) -or $NativeReaderRecoveryManifest -or $MachineFixtureLab -or $DisplayVersion -or -not $MachineUpdater)) {throw 'Private 1.1.14 native candidate requires exact normal same-run branch and helper'}
if ($Version -ceq '1.1.15' -and ($NativeReaderRecoveryManifest -or $MachineFixtureLab -or $DisplayVersion -or -not $MachineUpdater -or -not (& (Join-Path $PSScriptRoot 'assert-reader-scancore-private.ps1')))) {throw 'Exact private normal Scancore installer requires reviewed branch and same-run helper'}
$ProgressPreference = 'SilentlyContinue'
if ($DisplayVersion -and (-not $DisplayVersion.StartsWith("$Version-beta.", [StringComparison]::Ordinal) -or $AcceptedEvaluationManifest)) {
    throw 'Preview display version must match the numeric version and a same-run payload'
}
if ([bool]$MachineUpdater -ne [bool]$MachineUpdaterManifest) { throw 'Machine updater and its exact same-run provenance receipt must be supplied together.' }
$expectedLabRef = if ($Version -ceq '1.1.10') { 'refs/heads/research/tsugi-machine-fixture-a-1.1.10' } elseif ($Version -ceq '1.1.11') { 'refs/heads/research/tsugi-machine-fixture-b-1.1.11' } else { $null }
if ($MachineFixtureLab -and (-not $MachineUpdater -or -not $expectedLabRef -or $env:GITHUB_REF -cne $expectedLabRef)) { throw 'Machine diagnostic packaging is restricted to the exact reviewed private fixture branch/version pair.' }
$installVersion = if ($DisplayVersion) { $DisplayVersion } else { $Version }
$zip = (Resolve-Path -LiteralPath $PortableZip).Path
$compilerPath = (Resolve-Path -LiteralPath $Compiler).Path
$out = (New-Item -ItemType Directory -Path $OutputDir -Force).FullName
if (Get-ChildItem -LiteralPath $out -Force | Select-Object -First 1) { throw 'Installer output directory must be empty' }
$stage = Join-Path ([IO.Path]::GetTempPath()) ('tsugi-installer-' + [Guid]::NewGuid().ToString('N'))
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $stage)
    $identity = Get-Content -LiteralPath (Join-Path $stage 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    $expectedCommit = $env:GITHUB_SHA
    $expectedRun = $env:GITHUB_RUN_ID
    $expectedAttempt = $env:GITHUB_RUN_ATTEMPT
    $expectedRef = $env:GITHUB_REF
    if ($AcceptedEvaluationManifest) { throw 'TSUGI accepts only current-run artifacts.' }
    if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI') { throw 'TSUGI installer compilation is restricted to the official TSUGI repository.' }
    if ($identity.repository -cne $env:GITHUB_REPOSITORY -or $identity.commit -cne $expectedCommit -or $identity.run_id -cne $expectedRun -or $identity.run_attempt -cne $expectedAttempt -or $identity.ref -cne $expectedRef -or $identity.architecture -cne 'windows-x64' -or $identity.package_format -ne 1 -or $identity.edition -cne 'kai' -or $identity.distribution -cne 'tsugi' -or $identity.releaseVersion -cne $Version) {
        throw 'Installer payload does not match the validated build'
    }
    if (($identity.launcher_protocol -isnot [int] -and $identity.launcher_protocol -isnot [long]) -or $identity.launcher_protocol -ne 1) {
        throw 'Installer payload lacks numeric stable launcher protocol 1'
    }
    foreach ($name in @('current/Tsugi.exe','current/web/index.html','current/read-launcher/fetch-read-tools.ps1','current/read-launcher/TsugiReadLauncher.class','current/vault-tools/aria2-next.exe','current/media-tools/ffmpeg.exe','current/media-tools/ffprobe.exe','current/music-tools/yt-dlp.exe','current/music-tools/deno.exe','current/music-tools/MUSIC-TOOLS-SHA256SUMS.txt','LICENSE','BUILD-INFO.json','.portable')) {
        if (-not (Test-Path -LiteralPath (Join-Path $stage $name) -PathType Leaf)) { throw "Missing validated payload file $name" }
    }
    if ((Test-Path -LiteralPath (Join-Path $stage 'current/Tsugi-Kai.exe')) -or (Test-Path -LiteralPath (Join-Path $stage '.tsugi-kai-installed')) -or (Test-Path -LiteralPath (Join-Path $stage 'data'))) { throw 'Separate Kai or personal data found in TSUGI payload.' }
    if (Test-Path -LiteralPath (Join-Path $stage 'current/read-tools')) { throw 'Unexpected upstream reading runtime in distributable payload' }
    if ($Version -ceq '1.1.12' -or $Version -ceq '1.1.13' -or $Version -ceq '1.1.14' -or $Version -ceq '1.1.15') {
        $readerPins=@{
            'reader-runtime/manifest.json'='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'
            'reader-policies/catalog.json'=$(if ($Version -ceq '1.1.15') {'e2f88b2f73b29176fa6d94e145302f24df3891148043ebab18f037ea57532f9d'} elseif ($Version -ceq '1.1.14') {'6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472'} else {'912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3'})
            'reader-licenses/manifest.json'='f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8'
        }
        foreach ($name in $readerPins.Keys) {
            $p=Join-Path $stage "current/$name"
            if (-not (Test-Path -LiteralPath $p -PathType Leaf) -or (Get-FileHash -LiteralPath $p).Hash.ToLowerInvariant() -cne $readerPins[$name]) {throw "Native Reader transition pin missing/mismatched: $name"}
        }
        if ($Version -ceq '1.1.15') {
            & python tools/scancore-product-qa/verify-scancore-runtime.py (Join-Path $stage 'current/reader-scancore-runtime')
            if ($LASTEXITCODE -ne 0) {throw 'Exact private installer Scancore stage mismatch'}
        }
        if (Test-Path -LiteralPath (Join-Path $stage 'current/reader-mango')) {throw 'Duplicate Reader runtime'}
    }
    # The portable input itself must not contain installed-version control data.
    # The temporary Setup stage owns the legacy install marker; the exact
    # per-user versioned marker is a checked-in installer-only companion file.
    foreach ($name in @('.tsugi-installed','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions','TsugiLauncher.exe','TsugiMachineUpdater.exe','.tsugi-versioned-machine','.tsugi-machine-gate','.tsugi-machine-versions','current/TsugiMachineUpdater.exe')) {
        if (Test-Path -LiteralPath (Join-Path $stage $name)) { throw "Portable input contains installed state: $name" }
    }
    if ([bool]$MachineUpdater -ne ($null -ne $identity.PSObject.Properties['machine_launcher_protocol'])) { throw 'Installer machine helper does not match verified payload protocol stamp' }
    if ($MachineUpdater -and (($identity.machine_launcher_protocol -isnot [int] -and $identity.machine_launcher_protocol -isnot [long]) -or $identity.machine_launcher_protocol -ne 1)) { throw 'Expected numeric machine launcher protocol 1' }
    if ([bool]$MachineFixtureLab -ne ($null -ne $identity.PSObject.Properties['machine_fixture_only'] -and $identity.machine_fixture_only -eq $true)) { throw 'Installer fixture admission differs from verified payload' }
    $recovery=$null
    if ($NativeReaderRecoveryManifest) {
        if ($Version -cne '1.1.12' -or $MachineFixtureLab -or -not $MachineUpdater -or $DisplayVersion) {throw 'Private exact native Reader recovery only'}
        . tools/reader-cutover-lab/assert-native-reader-recovery.ps1
        $recovery=Read-NativeReaderRecovery -Manifest $NativeReaderRecoveryManifest -NativeExe (Join-Path $stage 'current/Tsugi.exe') -MachineUpdater $MachineUpdater -MachineUpdaterManifest $MachineUpdaterManifest
    }
    $machinePath = $null
    $machineHash = $null
    if ($MachineUpdater) {
        $helper=(Get-Item -LiteralPath (Resolve-Path -LiteralPath $MachineUpdater).Path)
        if ($helper.PSIsContainer -or ($helper.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            $helper.Name -cne 'TsugiMachineUpdater.exe' -or $helper.Length -lt 4096 -or $helper.Length -gt 67108864) { throw 'Machine updater is not the expected regular native helper.' }
        $receipt=Get-Content -LiteralPath (Resolve-Path -LiteralPath $MachineUpdaterManifest).Path -Raw | ConvertFrom-Json
        foreach ($field in @('repository','commit','run_id','run_attempt','ref','architecture','releaseVersion')) {
            $expected=if ($recovery) {$recovery.original.$field} else {$identity.$field}
            if ($null -eq $receipt.$field -or [string]$receipt.$field -cne [string]$expected) { throw "Machine helper provenance mismatch: $field" }
        }
        if ($receipt.machine_fixture_only -isnot [bool] -or $receipt.machine_fixture_only -ne [bool]$MachineFixtureLab) { throw 'Machine helper receipt fixture admission mismatch' }
        if (@($receipt.machine_static_imports).Count -lt 2 -or @($receipt.machine_static_imports | Where-Object { $_ -cnotmatch '^[a-z0-9_.-]+\.dll$' -or $_ -match 'mpv|ffmpeg|vulkan|webview|vcruntime|msvcp[0-9]|libssl|libcrypto' }).Count -ne 0) { throw 'Machine helper receipt lacks admitted actual static PE import proof' }
        $machineHash=(Get-FileHash -LiteralPath $helper.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($receipt.machine_updater_sha256 -cnotmatch '^[0-9a-f]{64}$' -or $machineHash -cne $receipt.machine_updater_sha256) { throw 'Machine updater SHA-256 mismatch.' }
        $bytes=[IO.File]::ReadAllBytes($helper.FullName)
        if ([BitConverter]::ToUInt16($bytes,0) -ne 0x5a4d) { throw 'Machine updater PE header missing.' }
        $pe=[BitConverter]::ToInt32($bytes,0x3c)
        if ($pe -lt 64 -or $pe -gt $bytes.Length-24 -or [BitConverter]::ToUInt32($bytes,$pe) -ne 0x4550 -or [BitConverter]::ToUInt16($bytes,$pe+4) -ne 0x8664) { throw 'Machine updater must be a Windows x64 PE.' }
        $machinePath=Join-Path $stage 'TsugiMachineUpdater.exe'
        [IO.File]::WriteAllBytes($machinePath,$bytes)
        if ((Get-FileHash -LiteralPath $machinePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $machineHash) { throw 'Machine helper changed during staging.' }
    }
    [IO.File]::WriteAllText((Join-Path $stage '.tsugi-installed'), "TSUGI-INSTALLATION-1" + [char]10, [Text.UTF8Encoding]::new($false))
    @'
TSUGI WINDOWS INSTALLATION

Launch TSUGI from the Start menu. The selected installation folder contains
the application and its bundled tools. Preferences, libraries, history,
backups and default downloads are under %LOCALAPPDATA%\TSUGI.
The Vault download folder can be changed from the application.

For new installs, Install for me is recommended and selected by default,
without elevation, in your user Programs directory. Install for all users
(administrator approval) remains available in Program Files or another local
folder. Updates preserve your existing installation mode.
Both modes allow a custom suitable local folder on another drive. Start
TSUGI normally from the shortcut; administrator rights are not required
for ordinary application use. Per-user Setup installs a stable launcher
that selects a verified application version; all-users installations retain
the normal full Setup update path.

Read downloads its verified Java/server runtime into
%LOCALAPPDATA%\TSUGI\read-tools on first setup, even when TSUGI is installed
in Program Files. Internet access and sufficient space are required.

Upgrading in the same folder preserves user data. Uninstall from Windows
Settings or the Start menu. The uninstaller leaves personal data, downloads
and the per-user Reader runtime alone. To switch installation mode or move
the program to another drive, uninstall the existing copy first, then
reinstall. Your user data stays in its original location.

TSUGI retains its existing Windows taskbar identity. If an older pinned
shortcut still shows the AIOStreams name or icon, unpin that old shortcut
and pin TSUGI again from the updated Start menu. Upgrades preserve your
personal taskbar pins and do not reset the Windows icon cache.

Previous portable builds and separate TSUGI Kai installations keep their
own data folders. This installer does not copy or delete them. Retain
the original and use supported backup/restore features to migrate data
you want to keep.

The executable and installer are unsigned. Verify the published SHA-256.
'@ | Set-Content -LiteralPath (Join-Path $stage 'README-INSTALL.txt') -Encoding utf8
    if ($Version -ceq '1.1.12' -or $Version -ceq '1.1.13' -or $Version -ceq '1.1.14' -or $Version -ceq '1.1.15') {
        $readme=Join-Path $stage 'README-INSTALL.txt'
        $body=[IO.File]::ReadAllText($readme)
        $body=[regex]::Replace($body,'Read downloads its verified Java/server runtime into\r?\n%LOCALAPPDATA%\\TSUGI\\read-tools on first setup, even when TSUGI is installed\r?\nin Program Files\. Internet access and sufficient space are required\.', 'Read includes its lightweight runtime in the application package. Existing Reader user data stays in its original location. Approved online sources may require Internet access.')
        if ($body -match 'Read downloads its verified Java/server runtime') {throw 'Unexpected legacy Reader install documentation'}
        [IO.File]::WriteAllText($readme,$body,[Text.UTF8Encoding]::new($false))
    }
    if ($machinePath) {
        $readme=Join-Path $stage 'README-INSTALL.txt'
        $body=[IO.File]::ReadAllText($readme).Replace("all-users installations retain`r`nthe normal full Setup update path.","protected all-users installations in Program Files also use a staged`r`nupdate after administrator approval. Custom locations retain full Setup.")
        $body=$body.Replace("all-users installations retain`nthe normal full Setup update path.","protected all-users installations in Program Files also use a staged`nupdate after administrator approval. Custom locations retain full Setup.")
        [IO.File]::WriteAllText($readme,$body,[Text.UTF8Encoding]::new($false))
    }
    $script = (Resolve-Path (Join-Path $PSScriptRoot '../installer/tsugi.iss')).Path
    # Embed the exact per-file checksums from the already-validated app payload.
    # Inno evaluates a wildcard Check once per destination file. Split out the
    # stable native tool groups and include the remaining current inventory.
    $bundleNames = @('music-tools', 'vault-tools', 'media-tools', 'reader-redo', '')
    $manifestLines = @(
        'function PinToolBundle(Index: Integer; Dir: String): Boolean;',
        'var Relative, Prefix, Filename: String;',
        'begin', '  Result := False;', '  Prefix := AddBackslash(Dir);',
        '  Filename := CurrentFilename;', '  if Pos(''{app}'', Filename) = 1 then Filename := ExpandConstant(Filename);',
        '  if CompareText(Copy(Filename, 1, Length(Prefix)), Prefix) <> 0 then Exit;',
        '  Relative := Copy(Filename, Length(Prefix) + 1, Length(Filename));',
        '  case Index of'
    )
    for ($index = 0; $index -lt $bundleNames.Count; $index++) {
        $currentRoot = Join-Path $stage 'current'
        $bundleRoot = if ($bundleNames[$index]) { Join-Path $currentRoot $bundleNames[$index] } else { $currentRoot }
        if (-not (Test-Path -LiteralPath $bundleRoot -PathType Container)) { continue }
        $files = @(Get-ChildItem -LiteralPath $bundleRoot -Recurse -File -Force | Sort-Object FullName)
        if (-not $bundleNames[$index]) {
            $files = @($files | Where-Object { ([IO.Path]::GetRelativePath($currentRoot, $_.FullName) -split '[\\/]')[0] -notin $bundleNames[0..3] })
        }
        if (-not $files.Count) { continue }
        $manifestLines += "    ${index}: begin"
        foreach ($file in $files) {
            $relative = [IO.Path]::GetRelativePath($bundleRoot, $file.FullName).Replace("'", "''")
            $sha = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
            $manifestLines += "      if CompareText(Relative, '$relative') = 0 then begin Result := PinBundleFile(Dir, '$relative', '$sha'); Exit; end;"
        }
        $manifestLines += '    end;'
    }
    $manifestLines += @('  end;', 'end;')
    Set-Content -LiteralPath (Join-Path $stage 'tsugi-bundle-manifest.iss') -Value $manifestLines -Encoding utf8
    & (Join-Path $PSScriptRoot 'write-tsugi-renderer-inventory.ps1') -Stage $stage -Version $Version -Commit $identity.commit
    $definitions = @("/DStageDir=$stage", "/DOutputDir=$out", "/DAppVersion=$installVersion")
    if ($DisplayVersion) { $definitions += "/DWindowsVersion=$Version" }
    if ($machinePath) { $definitions += @("/DMachineUpdater=$machinePath","/DMachineUpdaterSha256=$machineHash") }
    & $compilerPath @definitions $script
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup compiler failed: $LASTEXITCODE" }
    $exe = Join-Path $out 'Tsugi-windows-x64-setup.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'No installer output' }
    if ($DisplayVersion) {
        $info = (Get-Item -LiteralPath $exe).VersionInfo
        $product = ([string]$info.ProductVersion).TrimEnd([char]32)
        $file = ([string]$info.FileVersion).TrimEnd([char]32)
        $pn = "$($info.ProductMajorPart).$($info.ProductMinorPart).$($info.ProductBuildPart).$($info.ProductPrivatePart)"
        $fn = "$($info.FileMajorPart).$($info.FileMinorPart).$($info.FileBuildPart).$($info.FilePrivatePart)"
        if ($product -cne $DisplayVersion -or $file -cne $DisplayVersion -or $pn -cne "$Version.0" -or $fn -cne "$Version.0") {
            throw "Preview PE version mismatch (product='$product' $pn, file='$file' $fn)"
        }
    }
    $hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  Tsugi-windows-x64-setup.exe" | Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Encoding ascii
    $installerInfo = [ordered]@{
        repository = $identity.repository
        commit = $identity.commit
        run_id = $identity.run_id
        run_attempt = $identity.run_attempt
        tag = "v$installVersion"
        architecture = 'windows-x64'
        portable_payload_sha256 = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
        installer_sha256 = $hash
    }
    if ($recovery) {
        $installerInfo['native_recovery_manifest_sha256']=(Get-FileHash -LiteralPath $NativeReaderRecoveryManifest).Hash.ToLowerInvariant()
        $installerInfo['native_compiled_commit']=$recovery.original.commit
        $installerInfo['native_compiled_run']=$recovery.original.run_id
        $installerInfo['renderer_source_commit']=$recovery.renderer.source_commit
    }
    if ($machineHash) {
        $installerInfo['machine_updater_sha256'] = $machineHash
        $installerInfo['machine_launcher_protocol'] = 1
        if ($MachineFixtureLab) { $installerInfo['machine_fixture_only'] = $true }
    }
    if ($DisplayVersion) {
        $installerInfo['windows_version'] = $Version
        $installerInfo['display_version'] = $DisplayVersion
    }
    $installerInfo | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'INSTALLER-INFO.json') -Encoding utf8
    Write-Host "PASS: compiled installer for exact validated payload. SHA256=$hash"
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
