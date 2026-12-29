# Actual installed/portable Windows acceptance against two independently pinned,
# artifact-only candidate bundles. Production builds must NOT enable fixture CLI.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('migration','fresh-user','all-users','portable','failed-trial-close-to-tray','staged-uninstall')][string]$Lane,
    [Parameter(Mandatory)][string]$MigrationInstaller,
    [Parameter(Mandatory)][string]$MigrationInstallerSha,
    [Parameter(Mandatory)][string]$MigrationZip,
    [Parameter(Mandatory)][string]$MigrationZipSha,
    [Parameter(Mandatory)][string]$MigrationCommit,
    [Parameter(Mandatory)][string]$MigrationVersion,
    [Parameter(Mandatory)][string]$NextInstaller,[Parameter(Mandatory)][string]$NextInstallerSha,
    [Parameter(Mandatory)][string]$NextZip,[Parameter(Mandatory)][string]$NextZipSha,
    [Parameter(Mandatory)][string]$NextCommit,[Parameter(Mandatory)][string]$NextVersion,
    [Parameter(Mandatory)][string]$Evidence
)
. (Join-Path $PSScriptRoot 'versioned-acceptance-common.ps1')
Assert-FreshAccount
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
$A=Get-ZipWitness (Resolve-Path -LiteralPath $MigrationZip).Path $MigrationZipSha $MigrationCommit $MigrationVersion
$MigrationInstaller=(Resolve-Path -LiteralPath $MigrationInstaller).Path
Assert-Hash $MigrationInstaller $MigrationInstallerSha
if ([version]$A.Version -le [version]$script:OldVersion -or $A.Commit -ceq $script:OldCommit) { throw 'Migration candidate must be genuinely newer than official v1.1.7' }
$B=Get-ZipWitness (Resolve-Path -LiteralPath $NextZip).Path $NextZipSha $NextCommit $NextVersion
    $NextInstaller=(Resolve-Path -LiteralPath $NextInstaller).Path
    Assert-Hash $NextInstaller $NextInstallerSha
    if ([version]$B.Version -le [version]$A.Version -or $B.Commit -ceq $A.Commit -or $B.Digest -ceq $A.Digest -or
        $B.Files['current/Tsugi.exe'] -ceq $A.Files['current/Tsugi.exe']) {
        throw 'Second artifact must carry a genuinely distinct next native binary and build identity'
    }
$id=[Guid]::NewGuid().ToString('N')
$lab=Join-Path $env:RUNNER_TEMP "versioned-installed-$Lane-$id"
New-Item -ItemType Directory -Path $lab | Out-Null
$root=Join-Path $lab 'Custom TSUGI folder'
if ($Lane -eq 'all-users') {
    $principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'All-users lane requires elevated Windows runner' }
    $root=Join-Path $env:ProgramFiles "TSUGI Versioned QA $id"
}
$launcher=Join-Path $root 'TsugiLauncher.exe'
$legacyExe=Join-Path $root 'current/Tsugi.exe'
$journalPath=Join-Path $root '.tsugi-versions/active-version.json'
$gate=Join-Path $root '.tsugi-versioned-gate'
$data=Join-Path $env:LOCALAPPDATA 'TSUGI'
$report=[ordered]@{
    lane=$Lane; old_official_commit=$script:OldCommit; old_official_setup_sha256=$script:OldDigest
    migration_commit=$A.Commit; migration_version=$A.Version; migration_setup_sha256=$MigrationInstallerSha; migration_zip_sha256=$A.Digest
    next_commit=if ($B) {$B.Commit} else {$null}
    next_version=if ($B) {$B.Version} else {$null}
    next_setup_sha256=if ($B) {$NextInstallerSha} else {$null}
    next_zip_sha256=if ($B) {$B.Digest} else {$null}
    disposable_hosted_windows=$true; public_ota_exercised=$false; checks=[Collections.Generic.List[string]]::new()
    close_to_visible_ms=$null; permit_to_visible_ms=$null; close_to_committed_ms=$null; close_to_controller_exit_ms=$null; prepared_ms=$null; result='running'; error=$null
}
function Pass([string]$Check) { $report.checks.Add($Check); Write-Host "PASS $Check" }
function Save-Report { $report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $Evidence "versioned-$Lane.json") -Encoding utf8 }
function Start-Stable([string]$ExpectedPayload,$Witness,[int]$NotPid=0) {
    Assert-Hash $launcher $A.Files['current/Tsugi.exe']
    # Launch the actual stable executable with no fixture arguments.
    $startupClock=[Diagnostics.Stopwatch]::StartNew()
    $start=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
    $exe=Join-Path $ExpectedPayload 'current/Tsugi.exe'
    $window=Wait-ExactApp $exe $Witness.Files['current/Tsugi.exe'] $NotPid
    $firstVisible=$startupClock.ElapsedMilliseconds
    # HWND existence is earlier than the real renderer LinksReady handshake.
    # The stable launcher owns the JournalStore until exact child READY and
    # acceptance. Prove successful controller exit before simulating a user
    # operating a fully initialized renderer.
    if (-not $start.WaitForExit(45000)) { throw 'Stable launcher did not complete exact renderer readiness handshake' }
    $start.Refresh()
    if ($start.ExitCode -ne 0) { throw "Stable launcher readiness failed with exit $($start.ExitCode)" }
    Write-Host "Stable launcher pid=$($start.Id) exit=0 renderer-ready-ms=$($startupClock.ElapsedMilliseconds) first-visible-ms=$firstVisible exact-child=$($window.Id)"
    $start.Dispose()
    $window.Refresh()
    if ($window.HasExited -or $window.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($window.MainWindowHandle)) { throw 'Exact child disappeared after startup handshake' }
    return $window
}
function Assert-StableLayout {
    Assert-Marker (Join-Path $root '.tsugi-versioned-user') ("TSUGI-VERSIONED-USER-1" + [char]10)
    Assert-Hash $launcher $A.Files['current/Tsugi.exe']
    if (-not (Test-Path -LiteralPath $gate -PathType Leaf) -or (Get-Item -LiteralPath $gate).Length -ne 0) { throw 'Owned versioned installation gate missing/invalid' }
}
function Assert-LegacyScope {
    foreach ($name in @('TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')) {
        if (Test-Path -LiteralPath (Join-Path $root $name)) { throw "Non-versioned installation unexpectedly enabled fast layout: $name" }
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
# Start the actual stable launcher/controller with the explicitly compiled
# fixture-only entry point. Production candidates must be built separately.
function New-Controller([string]$Exe,$Old,$Target,[string]$Mode='normal',[string]$ZipOverride='') {
    $path=if ($ZipOverride) {$ZipOverride} else {$Target.Path}
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=$Exe; $psi.WorkingDirectory=(Split-Path -Parent $Exe); $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true
    $psi.RedirectStandardInput=$true; $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true
    foreach($arg in @('--versioned-prepare-update-fixture',[string]$Old.Id,$path,[string]$Target.Bytes,$Target.Digest,$Target.Commit,"v$($Target.Version)",$Mode)) { $psi.ArgumentList.Add($arg) }
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $p=[Diagnostics.Process]::Start($psi)
    return [pscustomobject]@{Process=$p;Clock=$clock;Errors=$p.StandardError.ReadToEndAsync();Ready=$false;Hashed=$false;Verifying=$false;PreparedMs=$null}
}
function Read-ControllerLine($Controller,[int]$Ms=180000) {
    $task=$Controller.Process.StandardOutput.ReadLineAsync()
    if (-not $task.Wait($Ms)) { throw 'Controller protocol timed out. No arbitrary process termination or promotion.' }
    if ($null -eq $task.Result) { return $null }
    try { return $task.Result | ConvertFrom-Json } catch { throw "Unexpected fixture protocol line: $($task.Result)" }
}
function Read-Ready($Controller,$Target) {
    do {
        $row=Read-ControllerLine $Controller
        if ($null -eq $row) { throw 'Controller exited before READY' }
        Write-Host "Fixture controller phase: $($row.phase)"
        if ($row.phase -ceq 'verifying-hash') {
            if ($row.bytes_downloaded -ne $Target.Bytes -or $row.total_bytes -ne $Target.Bytes) { throw 'Hash phase did not carry exact candidate bytes' }
            $Controller.Hashed=$true
        } elseif ($row.phase -ceq 'verifying-stage') {
            if (-not $Controller.Hashed -or $row.bytes_downloaded -ne $Target.Bytes -or $row.total_bytes -ne $Target.Bytes) { throw 'Stage phase missing exact prior hash phase or candidate bytes' }
            $Controller.Verifying=$true
        } elseif ($row.phase -ceq 'ready') {
            if (-not $Controller.Verifying -or $row.commit -cne $Target.Commit -or $row.tag -cne "v$($Target.Version)" -or $row.sha256 -cne $Target.Digest) { throw 'READY disagrees with independently pinned package or missing actual verification phase' }
            $Controller.Ready=$true
            $Controller.PreparedMs=$Controller.Clock.Elapsed.TotalMilliseconds
            return
        } elseif ($row.phase -ceq 'error') {
            # This is an isolated local diagnostic fixture; record the actual
            # controller reason and stderr, not merely its generic phase.
            $detail=$row | ConvertTo-Json -Compress -Depth 6
            $stderr=if($Controller.Process.WaitForExit(5000) -and $Controller.Errors.Wait(1000)) { $Controller.Errors.Result } else { '<stderr not closed>' }
            throw "Fixture controller preparation error: $detail; stderr: $stderr"
        } else { throw "Unexpected preparation phase: $($row.phase)" }
    } while ($true)
}
function Send-Permit($Controller) {
    if (-not $Controller.Ready) { throw 'Never permit an unverified stage' }
    $Controller.Process.StandardInput.BaseStream.WriteByte(1)
    $Controller.Process.StandardInput.BaseStream.Flush()
}
function Await-Exit($Controller,[switch]$ExpectFailure) {
    if (-not $Controller.Process.WaitForExit(90000)) { throw 'Versioned controller still running; leave disposable runner intact.' }
    $code=$Controller.Process.ExitCode
    Write-Host "Fixture controller exact process pid=$($Controller.Process.Id) exit=$code"
    if ($ExpectFailure) {
        if ($code -eq 0) { throw 'Controller unexpectedly reported success' }
    } elseif ($code -ne 0) {
        # The exact controller has exited. A real spawned child can retain a
        # duplicated stderr pipe handle; do not make test completion wait for
        # descendant EOF. The process exit code and journal remain authoritative.
        $err=if($Controller.Errors.Wait(1000)) {$Controller.Errors.Result} else {'<stderr pipe still held by descendant>'}
        throw "Versioned controller failed ($code): $err"
    }
    $Controller.Process.Dispose()
}
function Assert-Denied($Controller,$Old,[switch]$NoJournal) {
    do {
        $row=Read-ControllerLine $Controller
        if ($null -ne $row -and $row.phase -ceq 'ready') { throw 'Unadmitted fixture unexpectedly reached READY' }
    } while ($null -ne $row)
    Await-Exit $Controller -ExpectFailure
    $Old.Refresh()
    if ($Old.HasExited) { throw 'Denied fixture closed the old app' }
    if (-not $NoJournal) { $null=Assert-Committed $root $A -Legacy }
}
function Wait-StageSelection([string]$NotCommit,$Target) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        $j=Read-Journal $root
        $candidate=if ($j.active.commit -ceq $Target.Commit) {$j.active} elseif ($null -ne $j.trial -and $j.trial.target.commit -ceq $Target.Commit) {$j.trial.target} else {$null}
        if ($candidate) {
            if ($candidate.package_sha256 -cne $Target.Digest) { throw 'Selected stage differs from exact package' }
            return Get-StageRoot $root $candidate
        }
        if ($j.active.commit -cne $NotCommit) { throw 'Unexpected selection during fast restart' }
        Start-Sleep -Milliseconds 20
    } while ($clock.ElapsedMilliseconds -lt 45000)
    throw 'Controller never selected exact verified version'
}

# Observe visible exact child and durable journal commit independently in the
# same tight loop. Capture timestamps BEFORE expensive post-observation hashes
# or controller cleanup/wait, while allowing atomic DELETE sharing on reads.
function Wait-FastOutcome([string]$PriorCommit,$Target,[int]$OldPid) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $visibleAt=$null;$committedAt=$null;$selected=$null;$visibleProcess=$null
    do {
        $j=Read-Journal $root
        $candidate=if ($j.active.commit -ceq $Target.Commit) {$j.active} elseif ($null -ne $j.trial -and $j.trial.target.commit -ceq $Target.Commit) {$j.trial.target} else {$null}
        if ($candidate) {
            if ($candidate.package_sha256 -cne $Target.Digest) { throw 'Fast outcome selected different package digest' }
            $path=Get-StageRoot $root $candidate
            if ($selected -and -not (Same-Path $selected $path)) { throw 'Fast outcome changed stage identity' }
            $selected=$path
            if ($j.active.commit -ceq $Target.Commit -and $null -eq $j.trial -and $null -eq $committedAt) {
                $committedAt=[Diagnostics.Stopwatch]::GetTimestamp()
            }
            if ($null -eq $visibleAt) {
                $exe=Join-Path $selected 'current/Tsugi.exe'
                $apps=@(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $OldPid -and $_.Path -and (Same-Path $_.Path $exe) })
                if ($apps.Count -gt 1) { throw 'Multiple exact candidate app processes' }
                if ($apps.Count -eq 1) {
                    $p=$apps[0];$p.Refresh()
                    if (-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero -and [TsugiAcceptanceWin]::IsWindowVisible($p.MainWindowHandle) -and [TsugiAcceptanceWin]::ClassName($p.MainWindowHandle) -cne '#32770' -and $p.MainWindowTitle -match '^(?i:TSUGI)$') {
                        $visibleAt=[Diagnostics.Stopwatch]::GetTimestamp()
                        $visibleProcess=$p
                    }
                }
            }
        } elseif ($j.active.commit -cne $PriorCommit) { throw 'Unexpected journal selection during actual fast outcome' }
        if ($visibleAt -and $committedAt) {
            $visibleProcess.Refresh()
            if ($visibleProcess.HasExited) { throw 'Candidate exited before durable commit was observed' }
            Assert-Hash $visibleProcess.Path $Target.Files['current/Tsugi.exe']
            return [pscustomobject]@{Root=$selected;Process=$visibleProcess;VisibleAt=$visibleAt;CommittedAt=$committedAt}
        }
        Start-Sleep -Milliseconds 20
    } while ($clock.ElapsedMilliseconds -lt 45000)
    throw 'Exact candidate visible window or durable committed journal absent'
}
function Assert-OldVisible($Old) {
    $Old.Refresh()
    if ($Old.HasExited -or $Old.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($Old.MainWindowHandle)) { throw 'Old app unavailable during preparation' }
    $null=Assert-Committed $root $A -Legacy
}
try {
    if ($Lane -eq 'portable') {
        [IO.Compression.ZipFile]::ExtractToDirectory($A.Path,$root)
        Assert-Payload $root $A -Portable
        Assert-LegacyScope
        Assert-AppId $legacyExe
        $start=Start-Process -FilePath $legacyExe -WorkingDirectory (Split-Path -Parent $legacyExe) -PassThru
        $old=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe']
        $profile=New-ProfileWitness (Join-Path $root 'data') $id
        # Even the diagnostic build cannot bypass portable layout admission.
        $denied=New-Controller $legacyExe $old $B
        Assert-Denied $denied $old -NoJournal
        Assert-Profile $profile
        Close-ExactApp $old $legacyExe
        Assert-Payload $root $A -Portable
        Assert-LegacyScope
        if ((Test-Path -LiteralPath $script:UserReg) -or (Test-Path -LiteralPath $script:MachineReg) -or (Test-Path -LiteralPath $data)) { throw 'Portable changed installed scope/profile' }
        Pass 'portable actual launch and isolated profile; versioned mode refused'
    } elseif ($Lane -eq 'staged-uninstall') {
        $null=Install-Verified $MigrationInstaller $MigrationInstallerSha $root
        Assert-Payload $root $A
        Assert-Registration $root $A.Version
        Assert-Links $root
        Assert-StableLayout
        $old=Start-Stable $root $A
        $profile=New-ProfileWitness $data $id
        $null=Assert-Committed $root $A -Legacy
        $normal=New-Controller $launcher $old $B
        Read-Ready $normal $B
        Assert-OldVisible $old
        $report.prepared_ms=[Math]::Round($normal.PreparedMs,1)
        $permitAt=[Diagnostics.Stopwatch]::GetTimestamp()
        Send-Permit $normal
        $closeAt=[Diagnostics.Stopwatch]::GetTimestamp()
        $oldId=$old.Id
        Write-Host 'Fixture permitted; requesting actual old window graceful close'
        Close-ExactApp $old $legacyExe
        Write-Host 'Fixture exact old process exited; observing actual new window and durable commit'
        $outcome=Wait-FastOutcome $A.Commit $B $oldId
        $chosen=$outcome.Root
        $new=$outcome.Process
        $newExe=Join-Path $chosen 'current/Tsugi.exe'
        $report.close_to_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($closeAt,$outcome.VisibleAt).TotalMilliseconds,1)
        $report.permit_to_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($permitAt,$outcome.VisibleAt).TotalMilliseconds,1)
        $report.close_to_committed_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($closeAt,$outcome.CommittedAt).TotalMilliseconds,1)
        Write-Host "FAST_CLOSE_TO_VISIBLE_MS=$($report.close_to_visible_ms) FAST_PERMIT_TO_VISIBLE_MS=$($report.permit_to_visible_ms) FAST_COMMITTED_MS=$($report.close_to_committed_ms) PREPARED_LOCAL_MS=$($report.prepared_ms) old=$oldId new=$($new.Id)"
        Await-Exit $normal
        $report.close_to_controller_exit_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($closeAt).TotalMilliseconds,1)
        $activeRoot=Assert-Committed $root $B
        if (-not (Same-Path $activeRoot $chosen)) { throw 'Active stage does not match exact visible B' }
        Assert-Payload $activeRoot $B
        Assert-Payload $root $A
        Assert-Registration $root $B.Version
        Assert-Links $root
        Assert-Profile $profile
        Close-ExactApp $new $newExe
        $unknownRoot=Join-Path $root "Unowned QA directory $id"
        New-Item -ItemType Directory -Path $unknownRoot | Out-Null
        $unknownFile=Join-Path $unknownRoot 'user-owned.txt'
        [IO.File]::WriteAllText($unknownFile,'Keep unrelated user files')
        $unknownHash=File-Sha $unknownFile
        Remove-VerifiedInstall $root
        Assert-Uninstalled
        Assert-Hash $unknownFile $unknownHash
        Assert-Profile $profile
        Pass 'actual staged active B directly uninstalled without manual repair: owned staged/legacy state removed; unrelated root/profile retained'
    } elseif ($Lane -eq 'failed-trial-close-to-tray') {
        $null=Install-Verified $MigrationInstaller $MigrationInstallerSha $root
        Assert-Payload $root $A
        Assert-Registration $root $A.Version
        Assert-Links $root
        Assert-StableLayout
        $old=Start-Stable $root $A
        $profile=New-ProfileWitness $data $id
        $null=Assert-Committed $root $A -Legacy
        # The old process started with default close-to-tray false. Persist the
        # setting now so the trial child and restored prior profile load true,
        # without making the already-running old process hide on ordinary close.
        $trayFile=Join-Path $data 'music-desktop.json'
        [IO.File]::WriteAllText($trayFile,'{"closeToTray":true}')
        $failed=New-Controller $launcher $old $B -Mode 'fail-child'
        Read-Ready $failed $B
        Assert-OldVisible $old
        Send-Permit $failed
        Write-Host 'Fixture rejected trial permitted; requesting old window graceful close'
        Close-ExactApp $old $legacyExe
        Write-Host 'Fixture exact old process exited; observing actual rejected trial child'
        $trialRoot=Wait-StageSelection $A.Commit $B
        $trialExe=Join-Path $trialRoot 'current/Tsugi.exe'
        $trialApp=Wait-ExactApp $trialExe $B.Files['current/Tsugi.exe'] $old.Id
        Write-Host "Observed actual rejected trial native window pid=$($trialApp.Id)"
        Await-Exit $failed -ExpectFailure
        $trialApp.Refresh()
        if (-not $trialApp.HasExited) { throw 'Rejected trial native child remained alive' }
        $restored=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe'] $old.Id
        $null=Assert-Committed $root $A -Legacy
        Assert-Payload $root $A
        Assert-Registration $root $A.Version
        Assert-Profile $profile
        $setting=Get-Content -LiteralPath $trayFile -Raw | ConvertFrom-Json
        if ($setting.closeToTray -ne $true) { throw 'Trial rollback changed user close-to-tray setting' }
        $restored.Refresh()
        if ($restored.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($restored.MainWindowHandle)) { throw 'Restored prior app not visible' }
        # The restored app itself loaded close-to-tray=true. Do not send an
        # ordinary close or kill it; the fresh disposable Windows runner ends.
        # All other lanes independently verify graceful repair/uninstall.
        Pass 'actual visible candidate with close-to-tray=true rejected before commit; force-close trial and real previous app restored with user setting/profile'
    } elseif ($Lane -in @('fresh-user','all-users')) {
        $all=$Lane -eq 'all-users'
        $null=Install-Verified $MigrationInstaller $MigrationInstallerSha $root -AllUsers:$all
        Assert-Payload $root $A
        Assert-Registration $root $A.Version -AllUsers:$all
        Assert-Links $root -AllUsers:$all
        Assert-AppId $legacyExe
        if ($all) {
            Assert-LegacyScope
            $start=Start-Process -FilePath $legacyExe -WorkingDirectory (Split-Path -Parent $legacyExe) -PassThru
            $old=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe']
            $denied=New-Controller $legacyExe $old $B
            Assert-Denied $denied $old -NoJournal
            Pass 'all-user fast mode refused; legacy path and machine registration intact'
        } else {
            Assert-StableLayout
            $old=Start-Stable $root $A
            $null=Assert-Committed $root $A -Legacy
            Pass 'fresh per-user stable launcher selected actual installed legacy payload'
        }
        $profile=New-ProfileWitness $data $id
        Close-ExactApp $old $legacyExe
        $null=Install-Verified $MigrationInstaller $MigrationInstallerSha $root -AllUsers:$all
        Assert-Payload $root $A
        Assert-Registration $root $A.Version -AllUsers:$all
        Assert-Links $root -AllUsers:$all
        Assert-Profile $profile
        Remove-VerifiedInstall $root -AllUsers:$all
        Assert-Uninstalled -AllUsers:$all
        Assert-Profile $profile
        Pass 'same-version manual repair and uninstall preserve native user profile'
    } else {
        $oldInstaller=Join-Path $lab 'official-v1.1.7.exe'
        curl.exe --fail --location --silent --show-error --retry 2 -o $oldInstaller 'https://github.com/G1NYU/TSUGI/releases/download/v1.1.7/Tsugi-windows-x64-setup.exe'
        if ($LASTEXITCODE -ne 0) { throw 'Official predecessor unavailable' }
        $null=Install-Verified $oldInstaller $script:OldDigest $root
        Assert-Registration $root $script:OldVersion
        Assert-Links $root -Legacy
        $info=Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json
        if ($info.repository -cne 'G1NYU/TSUGI' -or $info.commit -cne $script:OldCommit -or $info.releaseVersion -cne $script:OldVersion) { throw 'Wrong official starting build' }
        Assert-LegacyScope
        Assert-RendererInventoryAbsent
        $migrationSentinel=Join-Path $root "Unowned migration QA directory $id"
        New-Item -ItemType Directory -Path $migrationSentinel | Out-Null
        $migrationSentinelFile=Join-Path $migrationSentinel 'user-owned.txt'
        [IO.File]::WriteAllText($migrationSentinelFile,'Keep unrelated user files through actual migration')
        $migrationSentinelSha=File-Sha $migrationSentinelFile
        $oldSha=File-Sha $legacyExe
        $start=Start-Process -FilePath $legacyExe -WorkingDirectory (Split-Path -Parent $legacyExe) -PassThru
        $old=Wait-ExactApp $legacyExe $oldSha
        $profile=New-ProfileWitness $data $id
        $old=Invoke-PublishedHandoff $root $old $MigrationInstaller $MigrationInstallerSha $A
        Assert-Payload $root $A
        Assert-Registration $root $A.Version
        Assert-Links $root
        Assert-StableLayout
        Assert-AppId $legacyExe
        Assert-Profile $profile
        Assert-Hash $migrationSentinelFile $migrationSentinelSha
        Assert-RendererInventory $root $A
        Pass 'exact official v1.1.7 helper READY and migration Setup; exact current inventory, unknown root file, profile and stable shortcuts preserved'
        Close-ExactApp $old $legacyExe
        $old=Start-Stable $root $A $old.Id
        $null=Assert-Committed $root $A -Legacy
        Pass 'actual stable launcher reopens committed migration payload'

        # A corrupt ZIP must fail before permit, leave old visible, and not change journal.
        $bad=Join-Path $lab 'bit-flipped-next.zip'
        Copy-Item -LiteralPath $B.Path -Destination $bad
        $file=[IO.File]::Open($bad,'Open','ReadWrite','None')
        try {
            $file.Position=[Math]::Floor($file.Length/2)
            $at=$file.Position; $byte=$file.ReadByte()
            if ($byte -lt 0) { throw 'Invalid corruption fixture' }
            $file.Position=$at; $file.WriteByte([byte]($byte -bxor 1)); $file.Flush($true)
        } finally {$file.Dispose()}
        if ((File-Sha $bad) -ceq $B.Digest -or (Get-Item -LiteralPath $bad).Length -ne $B.Bytes) { throw 'Corruption fixture not constructed' }
        $journalHash=File-Sha $journalPath
        $denied=New-Controller $launcher $old $B -ZipOverride $bad
        Assert-Denied $denied $old
        Assert-Hash $journalPath $journalHash
        Assert-Profile $profile
        Pass 'same-length corrupted candidate refused before close; active journal unchanged'

        # Legitimate running old app itself holds the shared maintenance gate.
        # Prove it denies an external exclusive holder while visible, then test
        # an actually held external gate after graceful close and release.
        $blocked=$false
        try { $test=[IO.File]::Open($gate,'Open','ReadWrite','None'); $test.Dispose() } catch [IO.IOException] {$blocked=$true}
        if (-not $blocked) { throw 'Running committed app did not protect maintenance gate' }
        Assert-OldVisible $old
        Close-ExactApp $old $legacyExe
        $hold=[IO.File]::Open($gate,'Open','ReadWrite','None')
        try {
            $blockedLaunch=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
            Wait-DeniedLauncher $blockedLaunch $launcher
        } finally {$hold.Dispose()}
        $old=Start-Stable $root $A $old.Id
        Assert-Hash $journalPath $journalHash
        Assert-Profile $profile
        Pass 'actual externally held maintenance gate refuses launch; after release same committed old app visible'
        # EOF at verified READY represents canceled user approval.
        $cancel=New-Controller $launcher $old $B
        Read-Ready $cancel $B
        Assert-OldVisible $old
        $cancel.Process.StandardInput.Close()
        if (-not $cancel.Process.WaitForExit(90000)) { throw 'Canceled preparation did not return' }
        $cancel.Process.Dispose()
        Assert-OldVisible $old
        Assert-Profile $profile
        Pass 'verified stage canceled before permit; app did not close or promote'

        # The preparation lock is independent of normal-launch selection and
        # exists after prior attempted preparation. A real exclusive file
        # holder must deny another controller without closing the old app.
        $prepLock=Join-Path $root '.tsugi-versions/version-preparation.lock'
        if (-not (Test-Path -LiteralPath $prepLock -PathType Leaf)) { throw 'Native preparation lease file was not created' }
        $hold=[IO.File]::Open($prepLock,'Open','ReadWrite','None')
        try {
            $denied=New-Controller $launcher $old $B
            Assert-Denied $denied $old
        } finally {$hold.Dispose()}
        Assert-Hash $journalPath $journalHash
        Assert-Profile $profile
        Pass 'actual external preparation lock holder refuses stage admission; old committed app remains visible'


        # Ordinary app closure without permit must not strand launch selection
        # while a prepared controller still owns the separate preparation lease.
        $noPermit=New-Controller $launcher $old $B
        Read-Ready $noPermit $B
        Assert-OldVisible $old
        Close-ExactApp $old $legacyExe
        $selectionClock=[Diagnostics.Stopwatch]::StartNew()
        $old=Start-Stable $root $A $old.Id
        if ($selectionClock.ElapsedMilliseconds -gt 5000) { throw 'Ordinary stable reopen was blocked by unapproved preparation' }
        $noPermit.Process.StandardInput.Close()
        if (-not $noPermit.Process.WaitForExit(90000)) { throw 'No-permit controller did not return after old app closed/reopened' }
        $noPermit.Process.Dispose()
        $null=Assert-Committed $root $A -Legacy
        Assert-Profile $profile
        Pass 'ordinary app close without permit and subsequent stable reopen use committed prior version without preparation lock delay'

        # Crash only the exact disposable controller, while it is voluntarily paused
        # after a real pending journal trial and before starting any child.
        $pause=New-Controller $launcher $old $B -Mode 'pause-after-trial'
        Read-Ready $pause $B
        Assert-OldVisible $old
        Send-Permit $pause
        Close-ExactApp $old $legacyExe
        $line=Read-ControllerLine $pause
        if ($null -eq $line -or $line.phase -cne 'trial') { throw 'Expected actual journal trial pause' }
        $pending=Read-Journal $root
        if ($pending.active.commit -cne $A.Commit -or $null -eq $pending.trial -or $pending.trial.target.commit -cne $B.Commit -or $pending.trial.target.package_sha256 -cne $B.Digest) { throw 'Pending real trial changed committed identity or differs from trusted package' }
        $pendingRoot=Get-StageRoot $root $pending.trial.target
        Assert-Payload $pendingRoot $B
        $direct=Start-Process -FilePath $legacyExe -WorkingDirectory (Split-Path -Parent $legacyExe) -PassThru
        if (-not $direct.WaitForExit(10000) -or $direct.ExitCode -eq 0) { throw 'Direct old executable launch was not refused during authorized trial' }
        if (@(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and (Same-Path $_.Path $legacyExe) }).Count -ne 0) { throw 'Old native app launched during transaction lock' }
        $pause.Process.Refresh()
        if ($pause.Process.HasExited -or -not (Same-Path $pause.Process.MainModule.FileName $launcher)) { throw 'Refusing to terminate any process other than the exact paused fixture controller' }
        $pause.Process.Kill()
        if (-not $pause.Process.WaitForExit(10000)) { throw 'Paused fixture controller did not exit' }
        $pause.Process.Dispose()
        $old=Start-Stable $root $A $old.Id
        $null=Assert-Committed $root $A -Legacy -AllowTrial
        Assert-Profile $profile
        Pass 'interrupted real transaction before new startup recovered last committed visible version'

        # Start actual next binary but intentionally refuse/exit before readiness.
        $failed=New-Controller $launcher $old $B -Mode 'fail-child'
        Read-Ready $failed $B
        Assert-OldVisible $old
        Send-Permit $failed
        Close-ExactApp $old $legacyExe
        $trialRoot=Wait-StageSelection $A.Commit $B
        $trialExe=Join-Path $trialRoot 'current/Tsugi.exe'
        $trialApp=Wait-ExactApp $trialExe $B.Files['current/Tsugi.exe'] $old.Id
        Write-Host "Observed actual rejected trial native window pid=$($trialApp.Id)"
        Await-Exit $failed -ExpectFailure
        $trialApp.Refresh()
        if (-not $trialApp.HasExited) { throw 'Rejected trial native child remained alive' }
        $old=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe'] $old.Id
        $null=Assert-Committed $root $A -Legacy
        Assert-Profile $profile
        Pass 'failed real candidate startup/acknowledgment rolls back to visible prior binary'

        # Actual fast production controller flow, local pinned artifact only.
        $normal=New-Controller $launcher $old $B
        Read-Ready $normal $B
        Assert-OldVisible $old
        $report.prepared_ms=[Math]::Round($normal.PreparedMs,1)
        $permitAt=[Diagnostics.Stopwatch]::GetTimestamp()
        Send-Permit $normal
        $closeAt=[Diagnostics.Stopwatch]::GetTimestamp()
        $oldId=$old.Id
        Close-ExactApp $old $legacyExe
        $outcome=Wait-FastOutcome $A.Commit $B $oldId
        $chosen=$outcome.Root
        $new=$outcome.Process
        $newExe=Join-Path $chosen 'current/Tsugi.exe'
        $report.close_to_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($closeAt,$outcome.VisibleAt).TotalMilliseconds,1)
        $report.permit_to_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($permitAt,$outcome.VisibleAt).TotalMilliseconds,1)
        $report.close_to_committed_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($closeAt,$outcome.CommittedAt).TotalMilliseconds,1)
        Await-Exit $normal
        $report.close_to_controller_exit_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($closeAt).TotalMilliseconds,1)
        $activeRoot=Assert-Committed $root $B
        if (-not (Same-Path $activeRoot $chosen)) { throw 'Commited stage differs from exact visible process' }
        $j=Read-Journal $root
        if ($null -eq $j.previous -or $j.previous.commit -cne $A.Commit -or $j.previous.layout -cne 'legacy') { throw 'Previous verified legacy payload not retained for rollback' }
        Assert-Payload $activeRoot $B
        Assert-Payload $root $A
        Assert-RendererInventory $root $A
        Assert-Registration $root $B.Version
        Assert-Links $root
        Assert-StableLayout
        Assert-Profile $profile
        Write-Host "FAST_CLOSE_TO_VISIBLE_MS=$($report.close_to_visible_ms) FAST_PERMIT_TO_VISIBLE_MS=$($report.permit_to_visible_ms) FAST_COMMITTED_MS=$($report.close_to_committed_ms) CONTROLLER_EXIT_MS=$($report.close_to_controller_exit_ms) PREPARED_LOCAL_MS=$($report.prepared_ms) old=$oldId new=$($new.Id)"
        Pass 'actual verified staged native payload selected only after exact child readiness; profile/registry/shortcut preserved'
        # Prove a normal future shell shortcut uses committed B, not root/current A.
        Close-ExactApp $new $newExe
        $new=Start-Stable $activeRoot $B $new.Id
        Assert-Profile $profile
        Pass 'stable launcher starts committed staged exact native binary after normal close/reopen'

        # A real running staged process must block destructive Setup/uninstaller.
        $journalHash=File-Sha $journalPath
        $null=Install-Verified $NextInstaller $NextInstallerSha $root -ExpectFailure
        Assert-Hash $journalPath $journalHash
        Remove-VerifiedInstall $root -ExpectFailure
        Assert-Hash $journalPath $journalHash
        Assert-Payload $activeRoot $B
        $new.Refresh()
        if ($new.HasExited) { throw 'Blocked maintenance closed running staged app' }
        Pass 'running staged app blocks manual repair and uninstall without mutation'
        Close-ExactApp $new $newExe

        # A real named profile mutex, with no running TSUGI app or stage controller,
        # independently blocks maintenance. Release the exact external handle
        # before later manual repair; successful repair proves recovery.
        $mutexName=Get-ProfileMutexName $data
        $created=$false
        $mutex=[System.Threading.Mutex]::new($true,$mutexName,[ref]$created)
        if (-not $created) { $mutex.Dispose(); throw 'Profile mutex remains held by exited app; no maintenance allowed' }
        try {
            $null=Install-Verified $NextInstaller $NextInstallerSha $root -ExpectFailure
            Assert-Hash $journalPath $journalHash
            Remove-VerifiedInstall $root -ExpectFailure
            Assert-Hash $journalPath $journalHash
            Assert-Registration $root $B.Version
            Assert-Payload $activeRoot $B
            Assert-Profile $profile
        } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
        Pass 'actual external profile mutex holder prevents maintenance; released without altering committed payload'
        # No recursive/unknown deletion. First provoke unowned content in owned stage,
        # then remove only our exact test file and perform same-identity B repair.
        $unknownStage=Join-Path $activeRoot "qa-unowned-$id.txt"
        [IO.File]::WriteAllText($unknownStage,'Must never be deleted by updater')
        $unknownHash=File-Sha $unknownStage
        Remove-VerifiedInstall $root -ExpectFailure
        Assert-Hash $unknownStage $unknownHash
        Assert-Hash $journalPath $journalHash
        Assert-Registration $root $B.Version
        Assert-Payload $activeRoot $B
        Assert-Profile $profile
        Remove-Item -LiteralPath $unknownStage -Force
        Pass 'unrecognized staged file triggers fail-closed uninstall and remains untouched'
        $unknownRoot=Join-Path $root "Unowned QA directory $id"
        New-Item -ItemType Directory -Path $unknownRoot | Out-Null
        $unknownFile=Join-Path $unknownRoot 'user-owned.txt'
        [IO.File]::WriteAllText($unknownFile,'Keep unrelated user files')
        $unknownHash=File-Sha $unknownFile
        $null=Install-Verified $NextInstaller $NextInstallerSha $root
        Assert-Payload $root $B
        Assert-RendererInventory $root $B
        Assert-Hash $launcher $B.Files['current/Tsugi.exe']
        Assert-Registration $root $B.Version
        Assert-Links $root
        $A=$B
        $repaired=Start-Stable $root $B
        $null=Assert-Committed $root $B -Legacy
        Assert-Profile $profile
        Assert-Hash $unknownFile $unknownHash
        Close-ExactApp $repaired $legacyExe
        Pass 'same-version B manual repair reconciles staged state into exact legacy payload and preserves profile/unknown root data'
        Remove-VerifiedInstall $root
        Assert-Uninstalled
        Assert-Hash $unknownFile $unknownHash
        Assert-Profile $profile
        Pass 'complete versioned uninstall removes only owned paths; user profile/unknown directory survive'
    }
    if ($Lane -in @('migration','staged-uninstall') -and ($report.close_to_visible_ms -gt 5000 -or $report.close_to_committed_ms -gt 5000)) { throw 'Fast handoff exceeded the five-second visible/committed acceptance limit.' }
    $report.result='passed'
} catch {
    $report.result='failed'
    $report.error=$_.Exception.Message
    # Deliberately do not kill Setup or recursively delete arbitrary roots on failure.
    # This runner is disposable. Preserve evidence and fail the lane.
    throw
} finally {
    Save-Report
}
