# Disposable genuine standard-account local trusted archive acceptance.
# No live network OTA claim, no production CLI override, no fake public metadata.
param(
    [Parameter(Mandatory)][string]$OldInstaller,
    [Parameter(Mandatory)][string]$OldZip,
    [Parameter(Mandatory)][string]$NewZip,
    [Parameter(Mandatory)][string]$NewZipSha256,
    [Parameter(Mandatory)][string]$NewCommit,
    [Parameter(Mandatory)][string]$LocalHelper,
    [Parameter(Mandatory)][string]$HelperSha256,
    [Parameter(Mandatory)][string]$Evidence
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'versioned-acceptance-common.ps1')
$who=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($who.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Actual disposable standard account required'}
Assert-FreshAccount
$oldCommit='cae1d31e1a1321c03dc109e8d0db364d9d294e97'
$oldSetup='8d3da1c761134c744c440e25aa072d1eeb7681386623369c68bea7513c54a078'
$oldSha='8898f4b8e907861ef7f40b51345e67db2927bcd9cd0772b68f6d3ca60b2662a0'
$A=Get-ZipWitness $OldZip $oldSha $oldCommit '1.1.13'
$B=Get-ZipWitness $NewZip $NewZipSha256 $NewCommit '1.1.14'
Assert-Hash $OldInstaller $oldSetup
Assert-Hash $LocalHelper $HelperSha256
$lab=New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP "local-transition-$([Guid]::NewGuid().ToString('N'))")
$root=Join-Path $lab.FullName 'Custom TSUGI folder'
$launcher=Join-Path $root 'TsugiLauncher.exe'
$oldExe=Join-Path $root 'current/Tsugi.exe'
$profileData=Join-Path $env:LOCALAPPDATA 'TSUGI'
$report=[ordered]@{local_trusted_archive_acceptance=$true;real_public_ota_exercised=$false;candidate=$NewCommit;candidate_zip_sha256=$NewZipSha256;old_commit=$oldCommit;cancel=$null;rollback=$null;commit=$null;stable_reopen=$null}
function Start-Stable($Witness,[string]$Exe) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $start=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
    $app=Wait-ExactApp $Exe $Witness.Files['current/Tsugi.exe']
    $visible=$clock.ElapsedMilliseconds
    if (-not $start.WaitForExit(45000) -or $start.ExitCode -ne 0) {throw 'Actual prior stable launcher READY handshake failed'}
    return [pscustomobject]@{App=$app;Visible=$visible;Ready=$clock.ElapsedMilliseconds}
}
function Close-OldForTiming($Process) {
    $Process.Refresh()
    if ($Process.HasExited -or -not (Same-Path $Process.Path $oldExe) -or $Process.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($Process.MainWindowHandle)) {throw 'Exact old visible window required for timing'}
    Assert-Hash $Process.Path $A.Files['current/Tsugi.exe']
    $hwnd=$Process.MainWindowHandle
    $clock=[Diagnostics.Stopwatch]::StartNew()
    if (-not $Process.CloseMainWindow()) {throw 'Exact old application refused graceful close'}
    $gone=[long]0
    do {
        $Process.Refresh()
        if ($gone -eq 0 -and ($Process.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($hwnd))) {$gone=[Diagnostics.Stopwatch]::GetTimestamp()}
        if ($Process.HasExited) {break}
        if ($clock.ElapsedMilliseconds -gt 45000) {throw 'Old app did not exit gracefully; no force kill or permit'}
        Start-Sleep -Milliseconds 15
    } while ($true)
    if ($gone -eq 0) {throw 'No actual old window disappearance witness'}
    return $gone
}
function Read-Event($Process,[int]$TimeoutMs,$ErrorTask) {
    $task=$Process.StandardOutput.ReadLineAsync()
    if (-not $task.Wait($TimeoutMs) -or [string]::IsNullOrWhiteSpace($task.Result)) {
        # Preserve failure, but report the exact owned helper's reason instead
        # of replacing EOF with an opaque missing-event message.
        $Process.Refresh()
        if ($Process.HasExited) {
            $stderr=if($ErrorTask.Wait(2000)){$ErrorTask.Result}else{'<stderr still open>'}
            throw "Local exact stage controller exited $($Process.ExitCode) without required event: $stderr"
        }
        throw 'Local exact stage controller still live without required event; no competing launch or forced termination'
    }
    return $task.Result | ConvertFrom-Json
}
function Start-Local([string]$Mode) {
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=$LocalHelper
    $psi.UseShellExecute=$false
    $psi.RedirectStandardInput=$true;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
    foreach ($arg in @($root,$NewZip,[string]$B.Bytes,$NewZipSha256,$NewCommit,$Mode)) {$psi.ArgumentList.Add($arg)}
    $p=[Diagnostics.Process]::Start($psi)
    $stderr=$p.StandardError.ReadToEndAsync()
    $ready=Read-Event $p 180000 $stderr
    if ($ready.state -cne 'staged' -or $ready.commit -cne $NewCommit -or $ready.package_sha256 -cne $NewZipSha256) {throw 'Wrong actual prepared archive event'}
    # Exact stage under this disposable install only, never a foreign or user path.
    $path=[string]$ready.path
    if ($path.StartsWith('\\?\',[StringComparison]::Ordinal)) {$path=$path.Substring(4)}
    $stage=[IO.Path]::GetFullPath($path)
    if (-not $stage.StartsWith((Join-Path $root '.tsugi-versions')+'\',[StringComparison]::OrdinalIgnoreCase) -or -not $stage.EndsWith('\current\Tsugi.exe',[StringComparison]::OrdinalIgnoreCase)) {throw 'Unexpected staged candidate path'}
    Assert-Hash $stage $B.Files['current/Tsugi.exe']
    return [pscustomobject]@{Process=$p;Error=$stderr;Path=$stage;Stage=(Split-Path -Parent (Split-Path -Parent $stage))}
}
function Complete-Local($Controller,[string]$Expected) {
    $e=Read-Event $Controller.Process 90000 $Controller.Error
    if (-not $Controller.Process.WaitForExit(15000) -or $Controller.Process.ExitCode -ne 0 -or $e.state -cne $Expected) {
        $message=if($Controller.Error.IsCompleted){$Controller.Error.Result}else{'<stderr open>'}
        throw "Local controller rejected exact action: $message"
    }
    return $e
}
try {
    $null=Install-Verified $OldInstaller $oldSetup $root
    Assert-Registration $root '1.1.13'
    Assert-Payload $root $A
    Assert-Hash $launcher $A.Files['current/Tsugi.exe']
    $old=Start-Stable $A $oldExe
    $profile=New-ProfileWitness $profileData 'native-reader-local'
    # Cancel exact staging while the old visible process remains alive.
    $local=Start-Local cancel
    $old.App.Refresh()
    if ($old.App.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($old.App.MainWindowHandle)) {throw 'Old process did not remain visible during preparation'}
    $local.Process.StandardInput.Close()
    $cancelled=Complete-Local $local cancelled
    if ($cancelled.active -cne $oldCommit -or (Test-Path -LiteralPath $local.Stage)) {throw 'Cancel failed to retain exact old version'}
    Assert-Profile $profile
    $report.cancel=$true
    Write-Host 'PASS exact locally prepared candidate cancelled while old visible, original journal/profile unchanged.'
    # Reject actual renderer after real READY by withholding its real permit.
    $local=Start-Local reject
    Write-Host 'Exact reject candidate staged with old app still visible.'
    Close-ExactApp $old.App $oldExe
    $local.Process.StandardInput.BaseStream.WriteByte(1);$local.Process.StandardInput.BaseStream.Flush();$local.Process.StandardInput.Close()
    Write-Host 'Exact old app exited gracefully; private reject trial permit sent.'
    $rolled=Complete-Local $local 'rolled-back'
    if (-not $rolled.actual_renderer_ready -or $rolled.active -cne $oldCommit -or (Test-Path -LiteralPath $local.Stage)) {throw 'Actual candidate rejection did not roll back'}
    $old=Start-Stable $A $oldExe
    Assert-Registration $root '1.1.13'
    Assert-Profile $profile
    $report.rollback=@{actual_candidate_renderer_ready=$true;old_reopened=$true}
    # Commit only after exact candidate renderer READY, then actual user-visible
    # window and persisted old-launcher relaunch; no fake network OTA.
    $local=Start-Local commit
    $old.App.Refresh()
    if ($old.App.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($old.App.MainWindowHandle)) {throw 'Old window gone before authorized handoff'}
    $gone=Close-OldForTiming $old.App
    $local.Process.StandardInput.BaseStream.WriteByte(1);$local.Process.StandardInput.BaseStream.Flush();$local.Process.StandardInput.Close()
    $new=Wait-ExactApp $local.Path $B.Files['current/Tsugi.exe']
    $visible=[Diagnostics.Stopwatch]::GetElapsedTime($gone,$new.TsugiObservedAt).TotalMilliseconds
    $committed=Complete-Local $local committed
    $ready=[Diagnostics.Stopwatch]::GetElapsedTime($gone).TotalMilliseconds
    if ($committed.commit -cne $NewCommit -or $committed.pid -ne $new.Id -or -not $committed.actual_renderer_ready) {throw 'Wrong actual candidate READY/commit witness'}
    Assert-Profile $profile
    $journal=Read-Journal $root
    if ($journal.active.commit -cne $NewCommit -or $journal.previous.commit -cne $oldCommit -or $null -ne $journal.trial) {throw 'Commit/retained rollback journal identity mismatch'}
    Assert-Hash $launcher $A.Files['current/Tsugi.exe']
    $report.commit=@{close_to_actual_visible_ms=$visible;close_to_actual_committed_ready_ms=$ready;timing_boundary='observed old HWND gone through new exact HWND and renderer READY/commit (local trusted archive)';renderer_ready_internal_ms=$committed.ready_ms;old_launcher_bytes_unchanged=$true}
    Close-ExactApp $new $local.Path
    $again=Start-Stable $B $local.Path
    Assert-Registration $root '1.1.14'
    Assert-Profile $profile
    $report.stable_reopen=@{actual_visible_ms=$again.Visible;actual_renderer_ready_ms=$again.Ready}
    Close-ExactApp $again.App $local.Path
    Remove-VerifiedInstall $root
    Assert-Profile $profile
    $report.result='pass'
    Write-Host "PASS private trusted local archive staging/cancel/actual renderer reject rollback/commit/old stable launcher reopen. No live public OTA."
} finally {
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $Evidence 'private-local-transition.json') -Encoding utf8
}
