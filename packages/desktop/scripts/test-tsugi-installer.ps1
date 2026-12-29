# Exercise install, in-place upgrade and uninstall using a selected path.
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$PortableZip,
    [Parameter(Mandatory)][string]$Version,
    [switch]$AllUsers,
    [string]$PreviousInstaller,
    [string]$PreviousVersion,
    [switch]$UpdaterMode,
    [switch]$CurrentHelper,
    [switch]$StandardWorker,
    [string]$PinnedHelperDirectory
)
$ErrorActionPreference = 'Stop'
$setup = (Resolve-Path -LiteralPath $Installer).Path
if ([bool]$PreviousInstaller -ne [bool]$PreviousVersion) { throw 'Both previous installer and version are required for an upgrade test' }
# Only immutable, independently published predecessor versions are accepted.
$updaterSourceCommits = @{
    '1.0.8' = '2aa60f1be5014e42cf658cfa2841579d3ab57186'
    '1.1.0' = '0e0252165b8927c0e17d8d8ed48bc1161c103db4'
    '1.1.1' = '43bd31c632f579edc1273b7506b0c4cec220fc6b'
    '1.1.2' = '70189916bf9c84bac5a7a57d099d4999bcd25bdf'
    '1.1.3' = '348a02280d5bf6484a33b18ebe34d821671bdcc7'
    '1.1.4' = '504ebe5ecdbb2c5849528428fa2551be1dbc16ee'
    '1.1.5' = 'd432e03e5e2bc082d656a694057b21e74b78ebf3'
    '1.1.6' = 'bc5071cb4b91b9cacbc03c147dac457a91fc45d9'
    '1.1.7' = 'cc76a6478a7bff236f82fdf638f1d326402568a9'
}
if ($UpdaterMode -and (-not $PreviousVersion -or -not $PreviousInstaller -or $AllUsers -or -not $updaterSourceCommits.ContainsKey($PreviousVersion))) { throw 'Exact old-helper rehearsal requires a pinned official predecessor installer and current-user scope' }
if ($CurrentHelper -and -not $UpdaterMode) { throw 'Current helper requires the updater rehearsal.' }
$previousSetup = if ($PreviousInstaller) { (Resolve-Path -LiteralPath $PreviousInstaller).Path } else { $null }
$zip = (Resolve-Path -LiteralPath $PortableZip).Path
$id = [Guid]::NewGuid().ToString('N')
$root = Join-Path $env:RUNNER_TEMP "tsugi-install-smoke-$id"
$other = @()
if (-not $StandardWorker) { $other = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object { $_.DeviceID -ne $env:SystemDrive -and $_.FreeSpace -gt 3GB } | Select-Object -First 1) }
if ($other.Count -eq 1) {
    $candidate = Join-Path ($other[0].DeviceID + '\') "tsugi-install-smoke-$id"
    try { New-Item -ItemType Directory -Path $candidate | Out-Null; $root = $candidate } catch { Write-Host 'Alternate drive not writable; using temporary test root.' }
}
New-Item -ItemType Directory -Path $root -Force | Out-Null
$target = Join-Path $root 'Custom TSUGI folder'
$expected = Join-Path $root 'expected'
$mode = '/CURRENTUSER'
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
$otherRegistry = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
$programs = [Environment]::GetFolderPath('Programs')
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
if ($StandardWorker) {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($AllUsers -or $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or $env:GITHUB_ACTIONS -cne 'true' -or -not $env:TSUGI_QA_PROGRAMS -or -not $env:TSUGI_QA_DESKTOP) { throw 'Expected genuine disposable standard-user worker' }
    $programs = $env:TSUGI_QA_PROGRAMS
    $desktop = $env:TSUGI_QA_DESKTOP
}
if ($PinnedHelperDirectory -and -not $StandardWorker) { throw 'Pinned helper bundle is only for the isolated standard-user worker' }
if ($AllUsers) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'All-users installer smoke requires an elevated Windows runner'
    }
    $mode = '/ALLUSERS'
    $target = Join-Path $env:ProgramFiles "TSUGI Installer Smoke $id"
    $registry = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
    $otherRegistry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
    $programs = [Environment]::GetFolderPath('CommonPrograms')
    $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
}
$shortcut = Join-Path $programs 'TSUGI\TSUGI.lnk'
$desktopShortcut = Join-Path $desktop 'TSUGI.lnk'
$data = Join-Path $env:LOCALAPPDATA 'TSUGI'
$sentinel = Join-Path $data "installer-smoke-$id.txt"
$createdDataDir = -not (Test-Path -LiteralPath $data)
$runtime = Join-Path $data 'read-tools'
$runtimeCreated = $false
$handoffIncomplete = $false
$expectedAppId = 'G1NYU.TSUGI.Windows'
if ((Test-Path $registry) -or (Test-Path $otherRegistry) -or (Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $runtime)) { throw 'Installer smoke requires a clean runner account and installation/runtime location' }
if ((Test-Path $shortcut) -or (Test-Path $desktopShortcut)) { throw 'Installer smoke requires fresh shortcuts' }
if ($UpdaterMode -and -not $createdDataDir) { throw 'Updater rehearsal requires a fresh disposable CI profile' }
function Install-Test([string]$Destination, [string]$Program = $setup, [switch]$Updater) {
    $arguments = "$mode /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon /DIR=" + '"' + $Destination + '"'
    if ($Updater) { $arguments += " /TSUGIUPDATER=1" }
    $result = Start-Process -FilePath $Program -ArgumentList $arguments -PassThru -Wait
    if ($result.ExitCode -ne 0) { throw "Installer returned $($result.ExitCode)" }
}
# Extract the exact helper embedded by the pinned published source, not a
# rewritten test clone. The only simulated boundary is the Rust READY/permit
# protocol; the installed old app, lock checks, Setup, and reopened app are real.
function Read-GitBlob([string]$Object) {
    if ($PinnedHelperDirectory) {
        $pin = Get-Content -LiteralPath (Join-Path $PinnedHelperDirectory 'pins.json') -Raw | ConvertFrom-Json -AsHashtable
        if ($Object -notmatch '^([0-9a-f]{40}):packages/desktop/app/src/(tsugi_update_(?:handoff|bootstrap)\.ps1)    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = (Get-Command git).Source
    $psi.Arguments = "cat-file blob $Object"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $p = [Diagnostics.Process]::Start($psi)
    $bytes = [IO.MemoryStream]::new()
    try {
        $p.StandardOutput.BaseStream.CopyTo($bytes)
        $p.WaitForExit()
        if ($p.ExitCode -ne 0) { throw "Cannot read pinned helper: $Object" }
        return ,$bytes.ToArray()
    } finally { $bytes.Dispose(); $p.Dispose() }
}
function Wait-VisibleApp($Process, [int]$TimeoutMs) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $Process.Refresh()
        if ($Process.HasExited) { throw "App exited before showing a window (exit $($Process.ExitCode))" }
        if ($Process.MainWindowHandle -ne [IntPtr]::Zero -and $Process.MainWindowTitle -match '^(?i:TSUGI)$') { return }
        Start-Sleep -Milliseconds 100
    } while ($clock.ElapsedMilliseconds -lt $TimeoutMs)
    throw 'Expected real TSUGI window did not appear'
}
function Stop-OwnedApp($Process) {
    if ($Process -and -not $Process.HasExited) {
        [void]$Process.CloseMainWindow()
        if (-not $Process.WaitForExit(15000)) { $Process.Kill(); $Process.WaitForExit() }
    }
}
function Test-OldUpdaterHandoff {
    $oldCommit = $updaterSourceCommits[$PreviousVersion]
    $oldInfo = Get-Content -LiteralPath (Join-Path $target 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    $nextInfo = Get-Content -LiteralPath (Join-Path $expected 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    if ($oldInfo.repository -cne 'G1NYU/TSUGI' -or $oldInfo.commit -cne $oldCommit -or $nextInfo.repository -cne 'G1NYU/TSUGI' -or $nextInfo.commit -cne $env:GITHUB_SHA) { throw 'Unexpected source identity for exact old helper rehearsal' }
    $helperCommit = if ($CurrentHelper) { $env:GITHUB_SHA } else { $oldCommit }
    $pinnedHelper = $CurrentHelper -or $PreviousVersion -in @('1.1.3', '1.1.4', '1.1.5', '1.1.6', '1.1.7')
    $helperBytes = Read-GitBlob "${helperCommit}:packages/desktop/app/src/tsugi_update_handoff.ps1"
    $bootstrapBytes = Read-GitBlob "${helperCommit}:packages/desktop/app/src/tsugi_update_bootstrap.ps1"
    $exe = Join-Path $target 'current/Tsugi.exe'
    $profileDir = Join-Path $data 'WebView2'
    $profileSentinel = Join-Path $profileDir "migration-$id.txt"
    $old = $null; $helper = $null; $reopened = $null; $parentPin = $null
    try {
        $old = Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -PassThru
        Wait-VisibleApp $old 45000
        # The real WebView must create this directory before the migration.
        $profileClock = [Diagnostics.Stopwatch]::StartNew()
        while (-not (Test-Path -LiteralPath $profileDir -PathType Container)) {
            if ($profileClock.ElapsedMilliseconds -gt 30000) { throw 'Old app did not create its expected WebView2 profile' }
            Start-Sleep -Milliseconds 100
        }
        [IO.File]::WriteAllText($profileSentinel, $id)
        $psi = [Diagnostics.ProcessStartInfo]::new()
        $psi.FileName = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
        $encodedBootstrap = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes([Text.Encoding]::UTF8.GetString($bootstrapBytes)))
        $psi.Arguments = "-NoLogo -NoProfile -NonInteractive -EncodedCommand $encodedBootstrap"
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.WorkingDirectory = [IO.Path]::GetTempPath()
        $psi.RedirectStandardInput = $true
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.EnvironmentVariables['TSUGI_HANDOFF_SCRIPT'] = [Convert]::ToBase64String($helperBytes)
        $helper = [Diagnostics.Process]::Start($psi)
        $errors = $helper.StandardError.ReadToEndAsync()
        $payload = [ordered]@{
            parent = $old.Id; installer = $setup; root = $target
            commit = $nextInfo.commit; tag = "v$Version"
        }
        if ($pinnedHelper) {
            # Prove this disposable Setup copy permits writes before pinning;
            # a read-only ACL must not falsely satisfy the post-READY lock check.
            $writeBaseline = [IO.File]::Open($setup, 'Open', 'Write', 'ReadWrite')
            $writeBaseline.Dispose()
            . (Join-Path $PSScriptRoot '../../../tools/tsugi-updater-qa/pin-test-installer.ps1')
            $expectedHash = (Get-Content -LiteralPath (Join-Path (Split-Path -Parent $setup) 'INSTALLER-INFO.json') -Raw | ConvertFrom-Json).installer_sha256
            $parentPin = Open-TestVerifiedInstaller $setup $expectedHash ([Text.Encoding]::UTF8.GetString($helperBytes))
            $payload['fileIdentity'] = [TsugiInstallerPin]::Identity($parentPin)
        } else { $payload['sha256'] = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant() }
        $payload = $payload | ConvertTo-Json -Compress
        $wire = [Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload)) + "`n")
        $pipe = $helper.StandardInput.BaseStream
        $readyClock = [Diagnostics.Stopwatch]::StartNew()
        $pipe.Write($wire, 0, $wire.Length); $pipe.Flush()
        $ready = $helper.StandardOutput.ReadLineAsync()
        if (-not $ready.Wait(30000) -or $ready.Result -cne 'READY') { throw 'Old helper did not issue READY for the real installed app' }
        if ($pinnedHelper) {
            $parentPin.Dispose(); $parentPin = $null
            $blocked = $false
            try { $write = [IO.File]::Open($setup, 'Open', 'Write', 'ReadWrite'); $write.Dispose() } catch { $blocked = $true }
            if (-not $blocked) { throw 'READY did not retain the verified installer after releasing the native pin' }
            Write-Host "PASS: pinned helper READY kept installer pinned; ready_ms=$($readyClock.ElapsedMilliseconds)."
        }
        $remainingOutput = $helper.StandardOutput.ReadToEndAsync()
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $pipe.WriteByte(1); $pipe.Flush(); $helper.StandardInput.Close()
        if (-not $old.CloseMainWindow() -or -not $old.WaitForExit(45000)) { throw 'Old installed app did not close gracefully after the permit' }
        if (-not $helper.WaitForExit(360000)) { throw 'Old helper did not finish setup/reopen within 6 minutes' }
        if ($helper.ExitCode -ne 0) { throw "Old helper returned $($helper.ExitCode): $($errors.Result)" }
        $appProcesses = @(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $old.Id -and $_.Path -eq $exe })
        if ($appProcesses.Count -ne 1) { throw 'Exact old helper did not reopen one new app process from the registered install path' }
        $reopened = $appProcesses[0]
        Wait-VisibleApp $reopened 15000
        $after = Get-Content -LiteralPath (Join-Path $target 'BUILD-INFO.json') -Raw | ConvertFrom-Json
        if ($after.commit -cne $nextInfo.commit -or $after.releaseVersion -cne $Version -or $after.distribution -cne 'tsugi') { throw 'Reopened application has the wrong installed build identity' }
        if ((Get-Content -LiteralPath $profileSentinel -Raw) -cne $id) { throw 'Existing native WebView2 profile directory was replaced' }
        $lane = if ($CurrentHelper) { 'candidate pinned-file' } else { "exact official v$PreviousVersion" }
        Write-Host "PASS: $lane helper READY/permit, old PID $($old.Id) exited, verified candidate Setup, new PID $($reopened.Id) visible at same path, profile sentinel preserved, elapsed $($clock.ElapsedMilliseconds)ms. Local candidate only; live OTA not exercised."
        Stop-OwnedApp $reopened
    } finally {
        if ($parentPin) { $parentPin.Dispose() }
        if ($helper -and -not $helper.HasExited) {
            # Never race uninstall against a still-running Setup process.
            # The runner is disposable; leave it to timeout rather than kill Setup.
            $script:handoffIncomplete = $true
            Write-Warning 'Old updater helper is still active; cleanup will not race running Setup.'
        } else {
            Stop-OwnedApp $old
            Stop-OwnedApp $reopened
            if (Test-Path -LiteralPath $profileSentinel) { Remove-Item -LiteralPath $profileSentinel -Force }
            if ($helper) { $helper.Dispose() }
        }
    }
}
function Assert-ApplicationIdentity([string]$Executable) {
    $probe = Start-Process -FilePath $Executable -ArgumentList @('--check-windows-app-id', $expectedAppId) -PassThru -Wait
    if ($probe.ExitCode -ne 0) { throw "Process AppUserModelID does not match $expectedAppId" }
}
function Assert-Payload {
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $expected 'current') -File -Recurse -Force) {
        $relative = [IO.Path]::GetRelativePath($expected, $file.FullName)
        $installed = Join-Path $target $relative
        if (-not (Test-Path -LiteralPath $installed -PathType Leaf)) { throw "Installed payload missing $relative" }
        if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash) { throw "Installed payload differs: $relative" }
    }
    foreach ($name in @('BUILD-INFO.json','LICENSE')) {
        if ((Get-FileHash -LiteralPath (Join-Path $expected $name) -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath (Join-Path $target $name) -Algorithm SHA256).Hash) { throw "Installed identity differs: $name" }
    }
    if (Test-Path -LiteralPath (Join-Path $target '.portable')) { throw 'Installed copy incorrectly marked portable' }
    $exe = Join-Path $target 'current/Tsugi.exe'
    $launcher = Join-Path $target 'TsugiLauncher.exe'
    $versionedMarker = Join-Path $target '.tsugi-versioned-user'
    $versionedGate = Join-Path $target '.tsugi-versioned-gate'
    $versionedState = Join-Path $target '.tsugi-versions/active-version.json'
    if ($AllUsers) {
        foreach ($file in @($launcher,$versionedMarker,$versionedGate,(Split-Path -Parent $versionedState))) {
            if (Test-Path -LiteralPath $file) { throw "All-users install contains per-user version state: $file" }
        }
        $shortcutExe = $exe
        $shortcutDir = Split-Path -Parent $exe
    } else {
        foreach ($file in @($launcher,$versionedMarker,$versionedGate,$versionedState)) {
            if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Per-user setup did not initialize versioned installation: $file" }
        }
        if ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($versionedMarker)) -cne "TSUGI-VERSIONED-USER-1`n") { throw 'Versioned marker bytes differ' }
        if ((Get-Item -LiteralPath $versionedGate).Length -ne 0) { throw 'Versioned gate must be empty' }
        if ((Get-FileHash -LiteralPath $launcher).Hash -cne (Get-FileHash -LiteralPath $exe).Hash) { throw 'Stable launcher differs from the verified setup payload' }
        $shortcutExe = $launcher
        $shortcutDir = $target
    }
    Assert-ApplicationIdentity $exe
    foreach ($probe in @(@('--check-tsugi-installation',0),@('--check-vault-engine',0),@('--check-media-tools',0),@('--check-reading-setup',2))) {
        $result = Start-Process -FilePath $exe -ArgumentList $probe[0] -PassThru -Wait
        if ($result.ExitCode -ne $probe[1]) { throw "Installed probe $($probe[0]) returned $($result.ExitCode), expected $($probe[1])" }
    }
    if (Test-Path -LiteralPath (Join-Path $expected 'current/reader-redo') -PathType Container) {
        $viewer = Start-Process -FilePath $exe -ArgumentList '--check-reader-webview' -PassThru -Wait
        if ($viewer.ExitCode -ne 0) { throw 'Installed EXE did not advertise Reader Open in WebView' }
    }
    & (Join-Path $PSScriptRoot 'verify-music-tools.ps1') -Directory (Join-Path $target 'current/music-tools')
    $entry = Get-ItemProperty -LiteralPath $registry
    if (Test-Path $otherRegistry) { throw 'Installer registered the wrong or duplicate scope' }
    if ($entry.DisplayName -notlike 'TSUGI*' -or $entry.DisplayName -like 'TSUGI Kai*' -or $entry.DisplayVersion -cne $Version -or $entry.InstallLocation.TrimEnd('\') -ne $target.TrimEnd('\')) { throw 'Installed application registration mismatch' }
    $shell = New-Object -ComObject WScript.Shell
    $propertyShell = New-Object -ComObject Shell.Application
    foreach ($link in @($shortcut,$desktopShortcut)) {
        if (-not (Test-Path -LiteralPath $link -PathType Leaf)) { throw "Missing shortcut $link" }
        $saved = $shell.CreateShortcut($link)
        if ($saved.TargetPath -ne $shortcutExe -or $saved.WorkingDirectory -ne $shortcutDir) { throw 'Shortcut target or working directory mismatch' }
        if ($saved.IconLocation -match '^(.*),\s*0\s*$') {
            $iconPath = [Environment]::ExpandEnvironmentVariables($Matches[1].Trim().Trim('"'))
            if ($iconPath -ne $shortcutExe) { throw "Shortcut icon path mismatch: $link" }
        } else {
            throw "Shortcut must explicitly use the TSUGI executable's first icon: $link"
        }
        $folder = $propertyShell.NameSpace((Split-Path -Parent $link))
        $item = if ($folder) { $folder.ParseName((Split-Path -Leaf $link)) } else { $null }
        $actualAppId = if ($item) { $item.ExtendedProperty('System.AppUserModel.ID') } else { $null }
        if ([string]$actualAppId -cne $expectedAppId) { throw "Shortcut AppUserModelID mismatch: $link" }
    }
    Write-Host "PASS: installed process and both saved shortcuts share $expectedAppId and the TSUGI executable icon."
}
function Remove-TestInstall {
    $uninstaller = @(Get-ChildItem -LiteralPath $target -Filter 'unins*.exe' -File -ErrorAction SilentlyContinue)
    if ($uninstaller.Count -ne 1) { throw 'Expected one uninstaller in the test folder' }
    $result = Start-Process -FilePath $uninstaller[0].FullName -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru -Wait
    if ($result.ExitCode -ne 0) { throw "Uninstaller returned $($result.ExitCode)" }
}
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $expected)
    $portableIdentity = Get-Content -LiteralPath (Join-Path $expected 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    if (($portableIdentity.launcher_protocol -isnot [int] -and $portableIdentity.launcher_protocol -isnot [long]) -or $portableIdentity.launcher_protocol -ne 1) { throw 'Packaged BUILD-INFO lacks numeric stable launcher protocol 1' }
    $portableExe = Join-Path $expected 'current/Tsugi.exe'
    foreach ($name in @('.tsugi-installed','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions','TsugiLauncher.exe')) {
        if (Test-Path -LiteralPath (Join-Path $expected $name)) { throw "Portable payload unexpectedly contains installed state $name" }
    }
    Assert-ApplicationIdentity $portableExe
    $negativeProbe = Start-Process -FilePath $portableExe -ArgumentList @('--check-windows-app-id', 'velopack.aiostreams-desktop') -PassThru -Wait
    if ($negativeProbe.ExitCode -ne 2) { throw 'Portable TSUGI must reject the inherited AIOStreams AppUserModelID' }
    Write-Host "PASS: portable process uses $expectedAppId, not the inherited AIOStreams identity."
    $portableFixture = Join-Path $root 'Protected portable folder'
    New-Item -ItemType Directory -Path $portableFixture | Out-Null
    'Portable fixture, do not overwrite' | Set-Content -LiteralPath (Join-Path $portableFixture '.portable') -Encoding ascii
    $blockedArgs = "$mode /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR=" + '"' + $portableFixture + '"'
    $blocked = Start-Process -FilePath $setup -ArgumentList $blockedArgs -PassThru -Wait
    if ($blocked.ExitCode -eq 0 -or (Test-Path -LiteralPath (Join-Path $portableFixture 'current/Tsugi.exe')) -or (Test-Path $registry)) { throw 'Setup did not protect an existing portable folder' }
    if ((Get-Content -LiteralPath (Join-Path $portableFixture '.portable') -Raw).Trim() -cne 'Portable fixture, do not overwrite') { throw 'Portable marker changed' }
    $kaiFixture = Join-Path $root 'separate-kai-install'
    New-Item -ItemType Directory -Path (Join-Path $kaiFixture 'current') -Force | Out-Null
    'TSUGI-KAI-INSTALLATION-1' | Set-Content -LiteralPath (Join-Path $kaiFixture '.tsugi-kai-installed') -Encoding ascii
    'Separate Kai edition sentinel' | Set-Content -LiteralPath (Join-Path $kaiFixture 'current/Tsugi-Kai.exe') -Encoding ascii
    $kaiHash = (Get-FileHash -LiteralPath (Join-Path $kaiFixture 'current/Tsugi-Kai.exe')).Hash
    $arguments = "$mode /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR=" + '"' + $kaiFixture + '"'
    $blocked = Start-Process -FilePath $setup -ArgumentList $arguments -PassThru -Wait
    if ($blocked.ExitCode -eq 0 -or (Test-Path -LiteralPath (Join-Path $kaiFixture 'current/Tsugi.exe')) -or (Get-FileHash -LiteralPath (Join-Path $kaiFixture 'current/Tsugi-Kai.exe')).Hash -cne $kaiHash) {
        throw 'TSUGI installer must reject and preserve separate Kai installations'
    }
    if ($previousSetup) {
        Install-Test $target $previousSetup
        $previousEntry = Get-ItemProperty -LiteralPath $registry
        if ($previousEntry.DisplayVersion -cne $PreviousVersion -or $previousEntry.InstallLocation.TrimEnd('\') -ne $target.TrimEnd('\') -or (Test-Path $otherRegistry)) {
            throw 'Previous installer registration does not match the upgrade fixture'
        }
        if ($UpdaterMode -and $CurrentHelper) {
            # The selective installer must repair even a same-version / same-name
            # file whose bytes differ. This is a disposable CI install only.
            $repairPath = Join-Path $target 'current/music-tools/MUSIC-TOOLS-SHA256SUMS.txt'
            if (-not (Test-Path -LiteralPath $repairPath -PathType Leaf)) { throw 'Expected repair fixture missing' }
            Add-Content -LiteralPath $repairPath -Value 'malformed-fixture-repair-required'
            Write-Host 'Tampered one installed tool manifest to verify update repair.'
        }
        $previousExe = Join-Path $target 'current/Tsugi.exe'
        Assert-ApplicationIdentity $previousExe
        if ($PreviousVersion -ceq $Version -and
            (Get-FileHash -LiteralPath $previousExe -Algorithm SHA256).Hash -ceq (Get-FileHash -LiteralPath $portableExe -Algorithm SHA256).Hash) {
            throw 'Same-version upgrade fixture already contains the new EXE'
        }
    } else {
        Install-Test $target
        Assert-Payload
    }
    New-Item -ItemType Directory -Path $data -Force | Out-Null
    'Preserve personal data' | Set-Content -LiteralPath $sentinel -Encoding ascii
    # Recreate the two test-owned shortcuts with the old implicit identity.
    # Upgrade must replace them, not require a clean install to repair them.
    $legacyShell = New-Object -ComObject WScript.Shell
    foreach ($link in @($shortcut,$desktopShortcut)) {
        Remove-Item -LiteralPath $link -Force
        $legacy = $legacyShell.CreateShortcut($link)
        $legacy.TargetPath = Join-Path $target 'current/Tsugi.exe'
        $legacy.WorkingDirectory = Join-Path $target 'current'
        $legacy.Save()
    }
    if ($UpdaterMode) { Test-OldUpdaterHandoff } else { Install-Test $target }
    Assert-Payload
    if ((Get-Content -LiteralPath $sentinel -Raw).Trim() -cne 'Preserve personal data') { throw 'Upgrade modified user data' }
    if ($AllUsers) {
        # Exercise the actual first-time Reader setup in Program Files, not
        # merely a successful installer copy. Downloads must stay per-user.
        $runtimeCreated = $true
        $exe = Join-Path $target 'current/Tsugi.exe'
        $prepare = Start-Process -FilePath $exe -ArgumentList '--prepare-reading' -PassThru -Wait
        if ($prepare.ExitCode -ne 0) { throw "Installed Reader preparation failed: $($prepare.ExitCode)" }
        foreach ($name in @('jre/bin/java.exe','bin/Suwayomi-Server.jar','launcher/TsugiReadLauncher.class')) {
            if (-not (Test-Path -LiteralPath (Join-Path $runtime $name) -PathType Leaf)) { throw "Per-user runtime missing $name" }
        }
        $ready = Start-Process -FilePath $exe -ArgumentList '--check-reading-setup' -PassThru -Wait
        if ($ready.ExitCode -ne 0) { throw 'Installed Reader runtime not detected after preparation' }
        if (Test-Path -LiteralPath (Join-Path $expected 'current/reader-redo') -PathType Container) {
            $redo = Start-Process -FilePath $exe -ArgumentList '--check-kotatsu-read-setup' -PassThru -Wait
            if ($redo.ExitCode -ne 0) { throw "Installed EXE could not open the packaged Kotatsu registry: $($redo.ExitCode)" }
        }
        if (Test-Path -LiteralPath (Join-Path $target 'current/read-tools')) { throw 'Reader wrote into Program Files' }
    }
    # An unowned directory in the application root is never native staging
    # inventory. Confirm Setup/Uninstall leaves it and the profile sentinel.
    $unknownDir = Join-Path $target 'owner-keeps-this-directory'
    New-Item -ItemType Directory -Path $unknownDir -Force | Out-Null
    $unknownSentinel = Join-Path $unknownDir 'keep.txt'
    'Unowned file: leave untouched' | Set-Content -LiteralPath $unknownSentinel -Encoding ascii
    Remove-TestInstall
    foreach ($name in @('TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')) {
        if (Test-Path -LiteralPath (Join-Path $target $name)) { throw "Uninstaller left versioned inventory $name" }
    }
    if ((Get-Content -LiteralPath $unknownSentinel -Raw).Trim() -cne 'Unowned file: leave untouched') { throw 'Uninstall changed unknown directory content' }
    if ($UpdaterMode -and $CurrentHelper -and (Test-Path -LiteralPath (Join-Path $target 'current'))) {
        if (Get-ChildItem -LiteralPath (Join-Path $target 'current') -File -Recurse -Force | Select-Object -First 1) { throw 'Uninstaller left files in current' }
    }
    if ($AllUsers -and -not (Test-Path -LiteralPath (Join-Path $runtime 'bin/Suwayomi-Server.jar'))) { throw 'Uninstall deleted per-user Reader runtime' }
    if ((Test-Path -LiteralPath (Join-Path $target 'current/Tsugi.exe')) -or (Test-Path -LiteralPath (Join-Path $target '.tsugi-installed')) -or (Test-Path $registry) -or (Test-Path $shortcut) -or (Test-Path $desktopShortcut)) { throw 'Uninstaller left registered program files or shortcuts' }
    if ((Get-Content -LiteralPath $sentinel -Raw).Trim() -cne 'Preserve personal data') { throw 'Uninstall modified user data' }
    if ($previousSetup) { Write-Host "PASS: preserved data upgrading TSUGI $PreviousVersion to $Version in the same folder and scope." }
    Write-Host "PASS: $mode selectable install folder ($target), exact program files, native probes, shortcuts, upgrade and uninstall with preserved personal data."
} finally {
    if (-not $handoffIncomplete) {
    if (Test-Path -LiteralPath $sentinel) { Remove-Item -LiteralPath $sentinel -Force }
    if ($runtimeCreated -and (Test-Path -LiteralPath $runtime)) { Remove-Item -LiteralPath $runtime -Recurse -Force }
    if ($createdDataDir -and (Test-Path -LiteralPath $data) -and -not (Get-ChildItem -LiteralPath $data -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $data }
    if (Test-Path -LiteralPath (Join-Path $target 'current/Tsugi.exe')) {
        try { Remove-TestInstall } catch { Write-Warning 'Test uninstaller cleanup failed.' }
    }
    if ($UpdaterMode -and $createdDataDir -and (Test-Path -LiteralPath $data)) { Remove-Item -LiteralPath $data -Recurse -Force }
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
    }
}
 -or $Matches[1] -cne $pin['commit']) { throw 'Unapproved pinned helper object' }
        $name = $Matches[2]
        $path = Join-Path $PinnedHelperDirectory $name
        if ((Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant() -cne $pin['files'][$name]) { throw 'Copied exact helper bytes changed' }
        return ,[IO.File]::ReadAllBytes($path)
    }
    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = (Get-Command git).Source
    $psi.Arguments = "cat-file blob $Object"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $p = [Diagnostics.Process]::Start($psi)
    $bytes = [IO.MemoryStream]::new()
    try {
        $p.StandardOutput.BaseStream.CopyTo($bytes)
        $p.WaitForExit()
        if ($p.ExitCode -ne 0) { throw "Cannot read pinned helper: $Object" }
        return ,$bytes.ToArray()
    } finally { $bytes.Dispose(); $p.Dispose() }
}
function Wait-VisibleApp($Process, [int]$TimeoutMs) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $Process.Refresh()
        if ($Process.HasExited) { throw "App exited before showing a window (exit $($Process.ExitCode))" }
        if ($Process.MainWindowHandle -ne [IntPtr]::Zero -and $Process.MainWindowTitle -match '^(?i:TSUGI)$') { return }
        Start-Sleep -Milliseconds 100
    } while ($clock.ElapsedMilliseconds -lt $TimeoutMs)
    throw 'Expected real TSUGI window did not appear'
}
function Stop-OwnedApp($Process) {
    if ($Process -and -not $Process.HasExited) {
        [void]$Process.CloseMainWindow()
        if (-not $Process.WaitForExit(15000)) { $Process.Kill(); $Process.WaitForExit() }
    }
}
function Test-OldUpdaterHandoff {
    $oldCommit = $updaterSourceCommits[$PreviousVersion]
    $oldInfo = Get-Content -LiteralPath (Join-Path $target 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    $nextInfo = Get-Content -LiteralPath (Join-Path $expected 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    if ($oldInfo.repository -cne 'G1NYU/TSUGI' -or $oldInfo.commit -cne $oldCommit -or $nextInfo.repository -cne 'G1NYU/TSUGI' -or $nextInfo.commit -cne $env:GITHUB_SHA) { throw 'Unexpected source identity for exact old helper rehearsal' }
    $helperCommit = if ($CurrentHelper) { $env:GITHUB_SHA } else { $oldCommit }
    $pinnedHelper = $CurrentHelper -or $PreviousVersion -in @('1.1.3', '1.1.4', '1.1.5', '1.1.6')
    $helperBytes = Read-GitBlob "${helperCommit}:packages/desktop/app/src/tsugi_update_handoff.ps1"
    $bootstrapBytes = Read-GitBlob "${helperCommit}:packages/desktop/app/src/tsugi_update_bootstrap.ps1"
    $exe = Join-Path $target 'current/Tsugi.exe'
    $profileDir = Join-Path $data 'WebView2'
    $profileSentinel = Join-Path $profileDir "migration-$id.txt"
    $old = $null; $helper = $null; $reopened = $null; $parentPin = $null
    try {
        $old = Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -PassThru
        Wait-VisibleApp $old 45000
        # The real WebView must create this directory before the migration.
        $profileClock = [Diagnostics.Stopwatch]::StartNew()
        while (-not (Test-Path -LiteralPath $profileDir -PathType Container)) {
            if ($profileClock.ElapsedMilliseconds -gt 30000) { throw 'Old app did not create its expected WebView2 profile' }
            Start-Sleep -Milliseconds 100
        }
        [IO.File]::WriteAllText($profileSentinel, $id)
        $psi = [Diagnostics.ProcessStartInfo]::new()
        $psi.FileName = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
        $encodedBootstrap = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes([Text.Encoding]::UTF8.GetString($bootstrapBytes)))
        $psi.Arguments = "-NoLogo -NoProfile -NonInteractive -EncodedCommand $encodedBootstrap"
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.WorkingDirectory = [IO.Path]::GetTempPath()
        $psi.RedirectStandardInput = $true
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.EnvironmentVariables['TSUGI_HANDOFF_SCRIPT'] = [Convert]::ToBase64String($helperBytes)
        $helper = [Diagnostics.Process]::Start($psi)
        $errors = $helper.StandardError.ReadToEndAsync()
        $payload = [ordered]@{
            parent = $old.Id; installer = $setup; root = $target
            commit = $nextInfo.commit; tag = "v$Version"
        }
        if ($pinnedHelper) {
            . (Join-Path $PSScriptRoot '../../../tools/tsugi-updater-qa/pin-test-installer.ps1')
            $expectedHash = (Get-Content -LiteralPath (Join-Path (Split-Path -Parent $setup) 'INSTALLER-INFO.json') -Raw | ConvertFrom-Json).installer_sha256
            $parentPin = Open-TestVerifiedInstaller $setup $expectedHash ([Text.Encoding]::UTF8.GetString($helperBytes))
            $payload['fileIdentity'] = [TsugiInstallerPin]::Identity($parentPin)
        } else { $payload['sha256'] = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant() }
        $payload = $payload | ConvertTo-Json -Compress
        $wire = [Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload)) + "`n")
        $pipe = $helper.StandardInput.BaseStream
        $readyClock = [Diagnostics.Stopwatch]::StartNew()
        $pipe.Write($wire, 0, $wire.Length); $pipe.Flush()
        $ready = $helper.StandardOutput.ReadLineAsync()
        if (-not $ready.Wait(30000) -or $ready.Result -cne 'READY') { throw 'Old helper did not issue READY for the real installed app' }
        if ($pinnedHelper) {
            $parentPin.Dispose(); $parentPin = $null
            $blocked = $false
            try { $write = [IO.File]::Open($setup, 'Open', 'Write', 'ReadWrite'); $write.Dispose() } catch { $blocked = $true }
            if (-not $blocked) { throw 'READY did not retain the verified installer after releasing the native pin' }
            Write-Host "PASS: pinned helper READY kept installer pinned; ready_ms=$($readyClock.ElapsedMilliseconds)."
        }
        $remainingOutput = $helper.StandardOutput.ReadToEndAsync()
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $pipe.WriteByte(1); $pipe.Flush(); $helper.StandardInput.Close()
        if (-not $old.CloseMainWindow() -or -not $old.WaitForExit(45000)) { throw 'Old installed app did not close gracefully after the permit' }
        if (-not $helper.WaitForExit(360000)) { throw 'Old helper did not finish setup/reopen within 6 minutes' }
        if ($helper.ExitCode -ne 0) { throw "Old helper returned $($helper.ExitCode): $($errors.Result)" }
        $appProcesses = @(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $old.Id -and $_.Path -eq $exe })
        if ($appProcesses.Count -ne 1) { throw 'Exact old helper did not reopen one new app process from the registered install path' }
        $reopened = $appProcesses[0]
        Wait-VisibleApp $reopened 15000
        $after = Get-Content -LiteralPath (Join-Path $target 'BUILD-INFO.json') -Raw | ConvertFrom-Json
        if ($after.commit -cne $nextInfo.commit -or $after.releaseVersion -cne $Version -or $after.distribution -cne 'tsugi') { throw 'Reopened application has the wrong installed build identity' }
        if ((Get-Content -LiteralPath $profileSentinel -Raw) -cne $id) { throw 'Existing native WebView2 profile directory was replaced' }
        $lane = if ($CurrentHelper) { 'candidate pinned-file' } else { "exact official v$PreviousVersion" }
        Write-Host "PASS: $lane helper READY/permit, old PID $($old.Id) exited, verified candidate Setup, new PID $($reopened.Id) visible at same path, profile sentinel preserved, elapsed $($clock.ElapsedMilliseconds)ms. Local candidate only; live OTA not exercised."
        Stop-OwnedApp $reopened
    } finally {
        if ($parentPin) { $parentPin.Dispose() }
        if ($helper -and -not $helper.HasExited) {
            # Never race uninstall against a still-running Setup process.
            # The runner is disposable; leave it to timeout rather than kill Setup.
            $script:handoffIncomplete = $true
            Write-Warning 'Old updater helper is still active; cleanup will not race running Setup.'
        } else {
            Stop-OwnedApp $old
            Stop-OwnedApp $reopened
            if (Test-Path -LiteralPath $profileSentinel) { Remove-Item -LiteralPath $profileSentinel -Force }
            if ($helper) { $helper.Dispose() }
        }
    }
}
function Assert-ApplicationIdentity([string]$Executable) {
    $probe = Start-Process -FilePath $Executable -ArgumentList @('--check-windows-app-id', $expectedAppId) -PassThru -Wait
    if ($probe.ExitCode -ne 0) { throw "Process AppUserModelID does not match $expectedAppId" }
}
function Assert-Payload {
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $expected 'current') -File -Recurse -Force) {
        $relative = [IO.Path]::GetRelativePath($expected, $file.FullName)
        $installed = Join-Path $target $relative
        if (-not (Test-Path -LiteralPath $installed -PathType Leaf)) { throw "Installed payload missing $relative" }
        if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash) { throw "Installed payload differs: $relative" }
    }
    foreach ($name in @('BUILD-INFO.json','LICENSE')) {
        if ((Get-FileHash -LiteralPath (Join-Path $expected $name) -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath (Join-Path $target $name) -Algorithm SHA256).Hash) { throw "Installed identity differs: $name" }
    }
    if (Test-Path -LiteralPath (Join-Path $target '.portable')) { throw 'Installed copy incorrectly marked portable' }
    $exe = Join-Path $target 'current/Tsugi.exe'
    $launcher = Join-Path $target 'TsugiLauncher.exe'
    $versionedMarker = Join-Path $target '.tsugi-versioned-user'
    $versionedGate = Join-Path $target '.tsugi-versioned-gate'
    $versionedState = Join-Path $target '.tsugi-versions/active-version.json'
    if ($AllUsers) {
        foreach ($file in @($launcher,$versionedMarker,$versionedGate,(Split-Path -Parent $versionedState))) {
            if (Test-Path -LiteralPath $file) { throw "All-users install contains per-user version state: $file" }
        }
        $shortcutExe = $exe
        $shortcutDir = Split-Path -Parent $exe
    } else {
        foreach ($file in @($launcher,$versionedMarker,$versionedGate,$versionedState)) {
            if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Per-user setup did not initialize versioned installation: $file" }
        }
        if ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($versionedMarker)) -cne "TSUGI-VERSIONED-USER-1`n") { throw 'Versioned marker bytes differ' }
        if ((Get-Item -LiteralPath $versionedGate).Length -ne 0) { throw 'Versioned gate must be empty' }
        if ((Get-FileHash -LiteralPath $launcher).Hash -cne (Get-FileHash -LiteralPath $exe).Hash) { throw 'Stable launcher differs from the verified setup payload' }
        $shortcutExe = $launcher
        $shortcutDir = $target
    }
    Assert-ApplicationIdentity $exe
    foreach ($probe in @(@('--check-tsugi-installation',0),@('--check-vault-engine',0),@('--check-media-tools',0),@('--check-reading-setup',2))) {
        $result = Start-Process -FilePath $exe -ArgumentList $probe[0] -PassThru -Wait
        if ($result.ExitCode -ne $probe[1]) { throw "Installed probe $($probe[0]) returned $($result.ExitCode), expected $($probe[1])" }
    }
    if (Test-Path -LiteralPath (Join-Path $expected 'current/reader-redo') -PathType Container) {
        $viewer = Start-Process -FilePath $exe -ArgumentList '--check-reader-webview' -PassThru -Wait
        if ($viewer.ExitCode -ne 0) { throw 'Installed EXE did not advertise Reader Open in WebView' }
    }
    & (Join-Path $PSScriptRoot 'verify-music-tools.ps1') -Directory (Join-Path $target 'current/music-tools')
    $entry = Get-ItemProperty -LiteralPath $registry
    if (Test-Path $otherRegistry) { throw 'Installer registered the wrong or duplicate scope' }
    if ($entry.DisplayName -notlike 'TSUGI*' -or $entry.DisplayName -like 'TSUGI Kai*' -or $entry.DisplayVersion -cne $Version -or $entry.InstallLocation.TrimEnd('\') -ne $target.TrimEnd('\')) { throw 'Installed application registration mismatch' }
    $shell = New-Object -ComObject WScript.Shell
    $propertyShell = New-Object -ComObject Shell.Application
    foreach ($link in @($shortcut,$desktopShortcut)) {
        if (-not (Test-Path -LiteralPath $link -PathType Leaf)) { throw "Missing shortcut $link" }
        $saved = $shell.CreateShortcut($link)
        if ($saved.TargetPath -ne $shortcutExe -or $saved.WorkingDirectory -ne $shortcutDir) { throw 'Shortcut target or working directory mismatch' }
        if ($saved.IconLocation -match '^(.*),\s*0\s*$') {
            $iconPath = [Environment]::ExpandEnvironmentVariables($Matches[1].Trim().Trim('"'))
            if ($iconPath -ne $shortcutExe) { throw "Shortcut icon path mismatch: $link" }
        } else {
            throw "Shortcut must explicitly use the TSUGI executable's first icon: $link"
        }
        $folder = $propertyShell.NameSpace((Split-Path -Parent $link))
        $item = if ($folder) { $folder.ParseName((Split-Path -Leaf $link)) } else { $null }
        $actualAppId = if ($item) { $item.ExtendedProperty('System.AppUserModel.ID') } else { $null }
        if ([string]$actualAppId -cne $expectedAppId) { throw "Shortcut AppUserModelID mismatch: $link" }
    }
    Write-Host "PASS: installed process and both saved shortcuts share $expectedAppId and the TSUGI executable icon."
}
function Remove-TestInstall {
    $uninstaller = @(Get-ChildItem -LiteralPath $target -Filter 'unins*.exe' -File -ErrorAction SilentlyContinue)
    if ($uninstaller.Count -ne 1) { throw 'Expected one uninstaller in the test folder' }
    $result = Start-Process -FilePath $uninstaller[0].FullName -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru -Wait
    if ($result.ExitCode -ne 0) { throw "Uninstaller returned $($result.ExitCode)" }
}
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $expected)
    $portableIdentity = Get-Content -LiteralPath (Join-Path $expected 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    if (($portableIdentity.launcher_protocol -isnot [int] -and $portableIdentity.launcher_protocol -isnot [long]) -or $portableIdentity.launcher_protocol -ne 1) { throw 'Packaged BUILD-INFO lacks numeric stable launcher protocol 1' }
    $portableExe = Join-Path $expected 'current/Tsugi.exe'
    foreach ($name in @('.tsugi-installed','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions','TsugiLauncher.exe')) {
        if (Test-Path -LiteralPath (Join-Path $expected $name)) { throw "Portable payload unexpectedly contains installed state $name" }
    }
    Assert-ApplicationIdentity $portableExe
    $negativeProbe = Start-Process -FilePath $portableExe -ArgumentList @('--check-windows-app-id', 'velopack.aiostreams-desktop') -PassThru -Wait
    if ($negativeProbe.ExitCode -ne 2) { throw 'Portable TSUGI must reject the inherited AIOStreams AppUserModelID' }
    Write-Host "PASS: portable process uses $expectedAppId, not the inherited AIOStreams identity."
    $portableFixture = Join-Path $root 'Protected portable folder'
    New-Item -ItemType Directory -Path $portableFixture | Out-Null
    'Portable fixture, do not overwrite' | Set-Content -LiteralPath (Join-Path $portableFixture '.portable') -Encoding ascii
    $blockedArgs = "$mode /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR=" + '"' + $portableFixture + '"'
    $blocked = Start-Process -FilePath $setup -ArgumentList $blockedArgs -PassThru -Wait
    if ($blocked.ExitCode -eq 0 -or (Test-Path -LiteralPath (Join-Path $portableFixture 'current/Tsugi.exe')) -or (Test-Path $registry)) { throw 'Setup did not protect an existing portable folder' }
    if ((Get-Content -LiteralPath (Join-Path $portableFixture '.portable') -Raw).Trim() -cne 'Portable fixture, do not overwrite') { throw 'Portable marker changed' }
    $kaiFixture = Join-Path $root 'separate-kai-install'
    New-Item -ItemType Directory -Path (Join-Path $kaiFixture 'current') -Force | Out-Null
    'TSUGI-KAI-INSTALLATION-1' | Set-Content -LiteralPath (Join-Path $kaiFixture '.tsugi-kai-installed') -Encoding ascii
    'Separate Kai edition sentinel' | Set-Content -LiteralPath (Join-Path $kaiFixture 'current/Tsugi-Kai.exe') -Encoding ascii
    $kaiHash = (Get-FileHash -LiteralPath (Join-Path $kaiFixture 'current/Tsugi-Kai.exe')).Hash
    $arguments = "$mode /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR=" + '"' + $kaiFixture + '"'
    $blocked = Start-Process -FilePath $setup -ArgumentList $arguments -PassThru -Wait
    if ($blocked.ExitCode -eq 0 -or (Test-Path -LiteralPath (Join-Path $kaiFixture 'current/Tsugi.exe')) -or (Get-FileHash -LiteralPath (Join-Path $kaiFixture 'current/Tsugi-Kai.exe')).Hash -cne $kaiHash) {
        throw 'TSUGI installer must reject and preserve separate Kai installations'
    }
    if ($previousSetup) {
        Install-Test $target $previousSetup
        $previousEntry = Get-ItemProperty -LiteralPath $registry
        if ($previousEntry.DisplayVersion -cne $PreviousVersion -or $previousEntry.InstallLocation.TrimEnd('\') -ne $target.TrimEnd('\') -or (Test-Path $otherRegistry)) {
            throw 'Previous installer registration does not match the upgrade fixture'
        }
        if ($UpdaterMode -and $CurrentHelper) {
            # The selective installer must repair even a same-version / same-name
            # file whose bytes differ. This is a disposable CI install only.
            $repairPath = Join-Path $target 'current/music-tools/MUSIC-TOOLS-SHA256SUMS.txt'
            if (-not (Test-Path -LiteralPath $repairPath -PathType Leaf)) { throw 'Expected repair fixture missing' }
            Add-Content -LiteralPath $repairPath -Value 'malformed-fixture-repair-required'
            Write-Host 'Tampered one installed tool manifest to verify update repair.'
        }
        $previousExe = Join-Path $target 'current/Tsugi.exe'
        Assert-ApplicationIdentity $previousExe
        if ($PreviousVersion -ceq $Version -and
            (Get-FileHash -LiteralPath $previousExe -Algorithm SHA256).Hash -ceq (Get-FileHash -LiteralPath $portableExe -Algorithm SHA256).Hash) {
            throw 'Same-version upgrade fixture already contains the new EXE'
        }
    } else {
        Install-Test $target
        Assert-Payload
    }
    New-Item -ItemType Directory -Path $data -Force | Out-Null
    'Preserve personal data' | Set-Content -LiteralPath $sentinel -Encoding ascii
    # Recreate the two test-owned shortcuts with the old implicit identity.
    # Upgrade must replace them, not require a clean install to repair them.
    $legacyShell = New-Object -ComObject WScript.Shell
    foreach ($link in @($shortcut,$desktopShortcut)) {
        Remove-Item -LiteralPath $link -Force
        $legacy = $legacyShell.CreateShortcut($link)
        $legacy.TargetPath = Join-Path $target 'current/Tsugi.exe'
        $legacy.WorkingDirectory = Join-Path $target 'current'
        $legacy.Save()
    }
    if ($UpdaterMode) { Test-OldUpdaterHandoff } else { Install-Test $target }
    Assert-Payload
    if ((Get-Content -LiteralPath $sentinel -Raw).Trim() -cne 'Preserve personal data') { throw 'Upgrade modified user data' }
    if ($AllUsers) {
        # Exercise the actual first-time Reader setup in Program Files, not
        # merely a successful installer copy. Downloads must stay per-user.
        $runtimeCreated = $true
        $exe = Join-Path $target 'current/Tsugi.exe'
        $prepare = Start-Process -FilePath $exe -ArgumentList '--prepare-reading' -PassThru -Wait
        if ($prepare.ExitCode -ne 0) { throw "Installed Reader preparation failed: $($prepare.ExitCode)" }
        foreach ($name in @('jre/bin/java.exe','bin/Suwayomi-Server.jar','launcher/TsugiReadLauncher.class')) {
            if (-not (Test-Path -LiteralPath (Join-Path $runtime $name) -PathType Leaf)) { throw "Per-user runtime missing $name" }
        }
        $ready = Start-Process -FilePath $exe -ArgumentList '--check-reading-setup' -PassThru -Wait
        if ($ready.ExitCode -ne 0) { throw 'Installed Reader runtime not detected after preparation' }
        if (Test-Path -LiteralPath (Join-Path $expected 'current/reader-redo') -PathType Container) {
            $redo = Start-Process -FilePath $exe -ArgumentList '--check-kotatsu-read-setup' -PassThru -Wait
            if ($redo.ExitCode -ne 0) { throw "Installed EXE could not open the packaged Kotatsu registry: $($redo.ExitCode)" }
        }
        if (Test-Path -LiteralPath (Join-Path $target 'current/read-tools')) { throw 'Reader wrote into Program Files' }
    }
    # An unowned directory in the application root is never native staging
    # inventory. Confirm Setup/Uninstall leaves it and the profile sentinel.
    $unknownDir = Join-Path $target 'owner-keeps-this-directory'
    New-Item -ItemType Directory -Path $unknownDir -Force | Out-Null
    $unknownSentinel = Join-Path $unknownDir 'keep.txt'
    'Unowned file: leave untouched' | Set-Content -LiteralPath $unknownSentinel -Encoding ascii
    Remove-TestInstall
    foreach ($name in @('TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')) {
        if (Test-Path -LiteralPath (Join-Path $target $name)) { throw "Uninstaller left versioned inventory $name" }
    }
    if ((Get-Content -LiteralPath $unknownSentinel -Raw).Trim() -cne 'Unowned file: leave untouched') { throw 'Uninstall changed unknown directory content' }
    if ($UpdaterMode -and $CurrentHelper -and (Test-Path -LiteralPath (Join-Path $target 'current'))) {
        if (Get-ChildItem -LiteralPath (Join-Path $target 'current') -File -Recurse -Force | Select-Object -First 1) { throw 'Uninstaller left files in current' }
    }
    if ($AllUsers -and -not (Test-Path -LiteralPath (Join-Path $runtime 'bin/Suwayomi-Server.jar'))) { throw 'Uninstall deleted per-user Reader runtime' }
    if ((Test-Path -LiteralPath (Join-Path $target 'current/Tsugi.exe')) -or (Test-Path -LiteralPath (Join-Path $target '.tsugi-installed')) -or (Test-Path $registry) -or (Test-Path $shortcut) -or (Test-Path $desktopShortcut)) { throw 'Uninstaller left registered program files or shortcuts' }
    if ((Get-Content -LiteralPath $sentinel -Raw).Trim() -cne 'Preserve personal data') { throw 'Uninstall modified user data' }
    if ($previousSetup) { Write-Host "PASS: preserved data upgrading TSUGI $PreviousVersion to $Version in the same folder and scope." }
    Write-Host "PASS: $mode selectable install folder ($target), exact program files, native probes, shortcuts, upgrade and uninstall with preserved personal data."
} finally {
    if (-not $handoffIncomplete) {
    if (Test-Path -LiteralPath $sentinel) { Remove-Item -LiteralPath $sentinel -Force }
    if ($runtimeCreated -and (Test-Path -LiteralPath $runtime)) { Remove-Item -LiteralPath $runtime -Recurse -Force }
    if ($createdDataDir -and (Test-Path -LiteralPath $data) -and -not (Get-ChildItem -LiteralPath $data -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $data }
    if (Test-Path -LiteralPath (Join-Path $target 'current/Tsugi.exe')) {
        try { Remove-TestInstall } catch { Write-Warning 'Test uninstaller cleanup failed.' }
    }
    if ($UpdaterMode -and $createdDataDir -and (Test-Path -LiteralPath $data)) { Remove-Item -LiteralPath $data -Recurse -Force }
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
    }
}
