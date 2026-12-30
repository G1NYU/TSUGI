# Actual public-predecessor migration smoke for a non-diagnostic candidate.
# Run inside the genuine standard-account fixture worker, never on a user's PC.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$InstallerSha256,
    [Parameter(Mandatory)][string]$PortableZip,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$PortableZipSha256,
    [Parameter(Mandatory)][string]$PreviousInstaller,
    [ValidateSet('1.1.7')][string]$PreviousVersion='1.1.7',
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$ExpectedCommit,
    [Parameter(Mandatory)][ValidatePattern('^[1-9][0-9]+$')][string]$ExpectedRunId,
    [ValidateSet('1.1.8','1.1.9','1.1.10','1.1.11')][string]$ExpectedVersion='1.1.8',
    [Parameter(Mandatory)][string]$EvidenceDir
)
. (Join-Path $PSScriptRoot 'versioned-acceptance-common.ps1')
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Final per-user migration must run under actual standard token' }
if (-not $env:TSUGI_QA_PINNED_HELPER_DIR -or -not $env:TSUGI_QA_PROGRAMS -or -not $env:TSUGI_QA_DESKTOP) { throw 'Requires validated disposable standard-worker environment and exact pinned published helper bytes' }
Assert-FreshAccount
New-Item -ItemType Directory -Path $EvidenceDir -Force | Out-Null
$A=Get-ZipWitness (Resolve-Path -LiteralPath $PortableZip).Path $PortableZipSha256 $ExpectedCommit $ExpectedVersion
if ($A.Build.ref -cne "refs/heads/research/tsugi-$ExpectedVersion-test" -or [string]$A.Build.run_id -cne $ExpectedRunId) { throw 'Final package exact official-style source ref/run mismatch' }
$Installer=(Resolve-Path -LiteralPath $Installer).Path
$PreviousInstaller=(Resolve-Path -LiteralPath $PreviousInstaller).Path
Assert-Hash $Installer $InstallerSha256
Assert-Hash $PreviousInstaller $script:OldDigest
if ($PreviousVersion -cne $script:OldVersion) { throw 'Unexpected public predecessor version' }
$id=[Guid]::NewGuid().ToString('N')
$lab=Join-Path $env:RUNNER_TEMP "final-nondiagnostic-migration-$id"
New-Item -ItemType Directory -Path $lab | Out-Null
$root=Join-Path $lab 'Custom TSUGI folder'
$launcher=Join-Path $root 'TsugiLauncher.exe'
$legacyExe=Join-Path $root 'current/Tsugi.exe'
$gate=Join-Path $root '.tsugi-versioned-gate'
$journalPath=Join-Path $root '.tsugi-versions/active-version.json'
$data=Join-Path $env:LOCALAPPDATA 'TSUGI'
$report=[ordered]@{
    result='pending'; public_ota_exercised=$false; diagnostic_fixture_mode_expected=$false
    previous_commit=$script:OldCommit; previous_version=$PreviousVersion; previous_setup_sha256=$script:OldDigest
    source_commit=$A.Commit; source_ref=$A.Build.ref; source_run=$ExpectedRunId; version=$A.Version
    installer_sha256=$InstallerSha256; portable_zip_sha256=$A.Digest
    stable_visible_ms=$null; stable_ready_ms=$null; native_pid=$null; checks=@(); error=$null
}
function Pass([string]$Message) {
    $report.checks+=@($Message)
    Write-Host "PASS $Message"
}
function Assert-StableLayout {
    Assert-Marker (Join-Path $root '.tsugi-versioned-user') ("TSUGI-VERSIONED-USER-1" + [char]10)
    Assert-Hash $launcher $A.Files['current/Tsugi.exe']
    if (-not (Test-Path -LiteralPath $gate -PathType Leaf) -or (Get-Item -LiteralPath $gate).Length -ne 0) { throw 'Owned versioned installation gate missing/invalid' }
}
function Assert-LegacyScope {
    foreach ($name in @('TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')) {
        if (Test-Path -LiteralPath (Join-Path $root $name)) { throw 'Public predecessor unexpectedly enabled fast layout' }
    }
}
function Assert-RendererInventoryAbsent {
    $key='HKCU:\Software\G1NYU\TSUGI\InstallerState'
    if (Test-Path -LiteralPath $key) {
        $props=Get-ItemProperty -LiteralPath $key
        if ($null -ne $props.PSObject.Properties['RendererInventoryV1']) { throw 'Renderer ownership inventory unexpectedly retained' }
    }
}
function Assert-RendererInventory([string]$Root,$Witness) {
    $key='HKCU:\Software\G1NYU\TSUGI\InstallerState'
    $value=Get-ItemPropertyValue -LiteralPath $key -Name 'RendererInventoryV1'
    if ($value -isnot [string] -or $value.Length -lt 100 -or $value.Length -gt 263168 -or $value[64] -ne "`n") { throw 'Invalid installer-owned renderer inventory envelope' }
    $digest=$value.Substring(0,64)
    $payload=$value.Substring(65)
    $actual=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::Unicode.GetBytes($payload))).ToLowerInvariant()
    if ($digest -cnotmatch '^[0-9a-f]{64}$' -or $digest -cne $actual) { throw 'Renderer inventory envelope checksum mismatch' }
    $lines=$payload.Split("`n")
    if ($lines.Count -lt 7 -or -not (Same-Path $lines[0] $Root) -or $lines[1] -cne 'TSUGI-RENDERER-INVENTORY-1' -or $lines[2] -cne $Witness.Version -or $lines[3] -cne $Witness.Commit -or $lines[4] -cne $Witness.Files['BUILD-INFO.json'] -or $lines[5] -cnotmatch '^(0|[1-9][0-9]*)$' -or $lines[-1] -cne '') { throw 'Renderer inventory exact legacy payload identity mismatch' }
    $count=[int]$lines[5]
    if ($count -gt 1024 -or $lines.Count -ne ($count+7)) { throw 'Renderer inventory count mismatch' }
    $expected=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($path in $Witness.Files.Keys) {
        if ($path -cmatch '^current/web/static/(?:(?:js|css)/(?:async/)?[a-z0-9_-]+\.[0-9a-f]{10}\.(?:js|css)|licenses\.[0-9a-f]{8}\.json)$') {
            if (($path.StartsWith('current/web/static/js/') -and -not $path.EndsWith('.js')) -or ($path.StartsWith('current/web/static/css/') -and -not $path.EndsWith('.css'))) { continue }
            $null=$expected.Add($path)
        }
    }
    if ($count -ne $expected.Count -or $count -lt 10) { throw 'Renderer inventory is incomplete versus exact shipped hashed asset names' }
    for ($i=6;$i -lt ($lines.Count-1);$i++) {
        $parts=$lines[$i].Split('|')
        if ($parts.Count -ne 3 -or $parts[1] -cnotmatch '^(0|[1-9][0-9]*)$' -or $parts[2] -cnotmatch '^[0-9a-f]{64}$') { throw 'Malformed renderer inventory row' }
        $relative=$parts[0].Replace('\','/')
        if (-not $expected.Remove($relative) -or $parts[2] -cne $Witness.Files[$relative] -or [long]$parts[1] -ne (Get-Item -LiteralPath (Join-Path $Root $relative)).Length) { throw "Renderer inventory differs from exact installed package: $relative" }
    }
    if ($expected.Count -ne 0) { throw 'Renderer inventory omitted exact shipped hashed assets' }
    Write-Host "PASS exact installer-owned renderer inventory for legacy $($Witness.Version), $count files, envelope hash $digest"
}
function Assert-Uninstalled([switch]$AllUsers) {
    Assert-RendererInventoryAbsent
    if ((Test-Path -LiteralPath $script:UserReg) -or (Test-Path -LiteralPath $script:MachineReg)) { throw 'Uninstall left a registration' }
    foreach($link in Get-Links -AllUsers:$AllUsers) { if (Test-Path -LiteralPath $link) { throw "Uninstall left shortcut: $link" } }
    foreach($name in @('current/Tsugi.exe','.tsugi-installed','TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')) {
        if (Test-Path -LiteralPath (Join-Path $root $name)) { throw "Uninstall left owned installation path: $name" }
    }
}

try {
    Assert-RendererInventoryAbsent
    # Worker copies reviewed Setup into its own writable disposable temp.
    # Prove write access before helper starts, so the exact pinned file
    # denial during READY is real handle locking, not a read-only ACL.
    $writableSetup=Join-Path $lab 'verified-final-candidate-setup.exe'
    Copy-Item -LiteralPath $Installer -Destination $writableSetup
    Assert-Hash $writableSetup $InstallerSha256
    $writeProbe=[IO.File]::Open($writableSetup,'Open','Write','ReadWrite')
    $writeProbe.Dispose()
    $null=Install-Verified $PreviousInstaller $script:OldDigest $root
    Assert-Registration $root $PreviousVersion
    Assert-Links $root -Legacy
    $oldBuild=Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    if ($oldBuild.repository -cne 'G1NYU/TSUGI' -or $oldBuild.commit -cne $script:OldCommit -or $oldBuild.releaseVersion -cne $PreviousVersion) { throw 'Wrong immutable public starting build' }
    Assert-LegacyScope
    Assert-RendererInventoryAbsent
    $oldSha=File-Sha $legacyExe
    $null=Start-Process -FilePath $legacyExe -WorkingDirectory (Split-Path -Parent $legacyExe) -PassThru
    $old=Wait-ExactApp $legacyExe $oldSha
    $profile=New-ProfileWitness $data $id
    $unknown=Join-Path $root "Unowned final migration QA $id"
    New-Item -ItemType Directory -Path $unknown | Out-Null
    $unknownFile=Join-Path $unknown 'keep-user-file.txt'
    [IO.File]::WriteAllText($unknownFile,'Keep unrelated user files through migration and removal')
    $unknownHash=File-Sha $unknownFile
    $old=Invoke-PublishedHandoff $root $old $writableSetup $InstallerSha256 $A
    Assert-Hash $writableSetup $InstallerSha256
    Assert-Payload $root $A
    Assert-Registration $root $A.Version
    Assert-Links $root
    Assert-StableLayout
    Assert-AppId $legacyExe
    Assert-RendererInventory $root $A
    Assert-Profile $profile
    Assert-Hash $unknownFile $unknownHash
    Pass 'exact public predecessor helper pin, READY, user permit and real non-diagnostic Setup migration preserve exact payload, profile, unknown root and stable shortcuts'
    Close-ExactApp $old $legacyExe
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $start=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
    $app=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe'] $old.Id
    $report.stable_visible_ms=$clock.ElapsedMilliseconds
    if (-not $start.WaitForExit(45000)) { throw 'Final stable launcher did not complete exact renderer readiness handshake' }
    $start.Refresh()
    if ($start.ExitCode -ne 0) { throw "Final stable launcher readiness failed with exit $($start.ExitCode)" }
    $report.stable_ready_ms=$clock.ElapsedMilliseconds
    $report.native_pid=$app.Id
    $start.Dispose()
    $app.Refresh()
    if ($app.HasExited -or $app.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle)) { throw 'Exact final native child disappeared after startup handshake' }
    $null=Assert-Committed $root $A -Legacy
    Write-Host "Stable launcher exact actual HWND visible-ms=$($report.stable_visible_ms) renderer-ready-ms=$($report.stable_ready_ms) child=$($app.Id)"
    Pass 'stable launcher selected exact non-diagnostic payload; real renderer-ready handshake and visible window proved'
    # This one intentional negative uses a syntactically valid local fixture
    # request. A normal candidate must reject before any verification progress;
    # neither payload, profile nor stable launcher can change.
    $journalHash=File-Sha $journalPath
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=$launcher; $psi.WorkingDirectory=$root; $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true
    $psi.RedirectStandardInput=$true; $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true
    foreach($arg in @('--versioned-prepare-update-fixture',[string]$app.Id,$A.Path,[string]$A.Bytes,$A.Digest,$A.Commit,"v$($A.Version)",'normal')) { $psi.ArgumentList.Add($arg) }
    $denied=[Diagnostics.Process]::Start($psi)
    try {
        $denied.StandardInput.Close()
        $line=$denied.StandardOutput.ReadLineAsync()
        if (-not $line.Wait(15000) -or $null -eq $line.Result) { throw 'Final candidate did not explicitly refuse diagnostic fixture mode' }
        $row=$line.Result | ConvertFrom-Json
        if ($row.phase -cne 'error' -or $row.error -cne 'update-setup-unavailable') { throw 'Final non-diagnostic binary admitted fixture verification or gave unexpected refusal' }
        if (-not $denied.WaitForExit(15000) -or $denied.ExitCode -eq 0) { throw 'Final candidate fixture mode did not exit nonzero' }
    } finally { if ($denied.HasExited) { $denied.Dispose() } }
    $app.Refresh()
    if ($app.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle)) { throw 'Forbidden fixture request disrupted real visible app' }
    Assert-Hash $journalPath $journalHash
    $null=Assert-Committed $root $A -Legacy
    Assert-Payload $root $A
    Assert-RendererInventory $root $A
    Assert-Profile $profile
    Assert-Hash $unknownFile $unknownHash
    Pass 'non-diagnostic binary explicitly refuses private fixture CLI before verification; exact active profile/journal remain intact'
    Close-ExactApp $app $legacyExe
    Remove-VerifiedInstall $root
    Assert-Uninstalled
    Assert-Profile $profile
    Assert-Hash $unknownFile $unknownHash
    Pass 'final actual uninstall removes owned launcher, journal, registration and renderer inventory but preserves profile and unrelated root file'
    $report.result='passed'
} catch {
    $report.result='failed'
    $report.error=$_.Exception.Message
    throw
} finally {
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $EvidenceDir 'final-nondiagnostic-migration.json') -Encoding utf8
}
