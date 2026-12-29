# Production-only public OTA acceptance. No private diagnostic command is used
# except none at all here; all update requests come from the actual bundled UI.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('preflight','ota','cancel')][string]$Mode,
  [Parameter(Mandatory)][string]$OldInstaller,
  [Parameter(Mandatory)][string]$OldZip,
  [Parameter(Mandatory)][string]$NodeExe,
  [Parameter(Mandatory)][string]$Evidence,
  [string]$NewZip,
  [string]$NewCommit,
  [string]$NewZipSha256,
  [string]$NewSetupSha256
)
. (Join-Path $PSScriptRoot 'versioned-acceptance-common.ps1')
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Real per-user public OTA requires genuine standard account' }
if (-not $env:TSUGI_QA_PROGRAMS -or -not $env:TSUGI_QA_DESKTOP) { throw 'Validated disposable standard-account known folders required' }
Assert-FreshAccount
$publicCommit='75940ec1c64102354e8897980eda114d3730a72f'
$oldSetupSha='ddfd2d9015e9c25da2a7f7e8a4ca54d7cb7ac09b84df23a59ddf222719ad681b'
$oldZipSha='99c4f35c76b416e22b5efc66ef4ea32e0e96d24c49cbabf71315571aedcf73c9'
$A=Get-ZipWitness (Resolve-Path -LiteralPath $OldZip).Path $oldZipSha $publicCommit '1.1.8'
if ($A.Build.ref -cne 'refs/heads/research/tsugi-1.1.8-test') { throw 'Unexpected public v1.1.8 source ref' }
Assert-Hash $OldInstaller $oldSetupSha
$B=$null
if ($Mode -ne 'preflight') {
  if ($NewCommit -cnotmatch '^[0-9a-f]{40}$' -or $NewZipSha256 -cnotmatch '^[0-9a-f]{64}$' -or $NewSetupSha256 -cnotmatch '^[0-9a-f]{64}$') { throw 'Expected separately admitted exact public candidate pins' }
  $B=Get-ZipWitness (Resolve-Path -LiteralPath $NewZip).Path $NewZipSha256 $NewCommit '1.1.9'
  if ($B.Build.ref -cne 'refs/heads/research/tsugi-1.1.9-test' -or $B.Commit -ceq $A.Commit -or $B.Files['current/Tsugi.exe'] -ceq $A.Files['current/Tsugi.exe']) { throw 'Unexpected exact new source/payload identity' }
}
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
$id=[Guid]::NewGuid().ToString('N')
$lab=Join-Path $env:RUNNER_TEMP "public-ota-$Mode-$id"
New-Item -ItemType Directory -Path $lab | Out-Null
$root=Join-Path $lab 'Custom TSUGI folder'
$launcher=Join-Path $root 'TsugiLauncher.exe'
$legacyExe=Join-Path $root 'current/Tsugi.exe'
$gate=Join-Path $root '.tsugi-versioned-gate'
$journalPath=Join-Path $root '.tsugi-versions/active-version.json'
$data=Join-Path $env:LOCALAPPDATA 'TSUGI'
$report=[ordered]@{
  mode=$Mode; result='pending'; error=$null; real_public_ota_exercised=$false
  old_commit=$A.Commit; old_version=$A.Version; old_setup_sha256=$oldSetupSha; old_zip_sha256=$A.Digest
  new_commit=if($B){$B.Commit}else{$null}; new_version=if($B){$B.Version}else{$null}
  new_setup_sha256=if($B){$NewSetupSha256}else{$null}; new_zip_sha256=if($B){$B.Digest}else{$null}
  initial_visible_ms=$null; initial_renderer_ready_ms=$null; preparation_elapsed_ms=$null
  install_request_to_old_window_gone_ms=$null; old_window_gone_to_new_visible_ms=$null
  old_window_gone_to_committed_ready_ms=$null; old_exit_to_new_visible_ms=$null
  old_exit_to_committed_ready_ms=$null; old_window_gone_to_controller_exit_ms=$null
  old_pid=$null; new_pid=$null; controller_pid=$null; checks=@()
}
function Pass([string]$Message) { $report.checks+=@($Message); Write-Host "PASS $Message" }
function Assert-StableLayout {
  Assert-Marker (Join-Path $root '.tsugi-versioned-user') ("TSUGI-VERSIONED-USER-1" + [char]10)
  Assert-Hash $launcher $A.Files['current/Tsugi.exe']
  if (-not (Test-Path -LiteralPath $gate -PathType Leaf) -or (Get-Item -LiteralPath $gate).Length -ne 0) { throw 'Owned versioned installation gate missing/invalid' }
}
function Start-Stable($Witness,[string]$Payload,[int]$NotPid=0) {
  $startAt=[Diagnostics.Stopwatch]::GetTimestamp()
  $start=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
  $app=Wait-ExactApp (Join-Path $Payload 'current/Tsugi.exe') $Witness.Files['current/Tsugi.exe'] $NotPid
  $visible=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($startAt,$app.TsugiObservedAt).TotalMilliseconds,1)
  if (-not $start.WaitForExit(45000)) { throw 'Stable launcher did not complete real renderer-ready handshake' }
  $start.Refresh()
  if ($start.ExitCode -ne 0) { throw "Stable launcher readiness failed: $($start.ExitCode)" }
  $ready=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($startAt).TotalMilliseconds,1)
  $start.Dispose()
  $app.Refresh()
  if ($app.HasExited -or $app.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle)) { throw 'Exact child disappeared after startup handshake' }
  return [pscustomobject]@{App=$app;Visible=$visible;Ready=$ready}
}
function Assert-OldVisible($Old) {
  $Old.Refresh()
  if ($Old.HasExited -or $Old.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($Old.MainWindowHandle)) { throw 'Old app unavailable before explicit install approval' }
  $null=Assert-Committed $root $A -Legacy
}
function Start-Ui([string]$Action,$Current,$Latest,[string]$LatestSetupSha) {
  $output=Join-Path $Evidence "public-ui-$Action.json"
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe
  $psi.WorkingDirectory=$PSScriptRoot
  $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true
  $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'public-ota-webview.mjs'),[string]$port,$Action,$output,$Current.Version,$Current.Commit,$Latest.Version,$Latest.Commit,$LatestSetupSha)) { $psi.ArgumentList.Add($arg) }
  $p=[Diagnostics.Process]::Start($psi)
  return [pscustomobject]@{Process=$p;Output=$p.StandardOutput.ReadToEndAsync();Error=$p.StandardError.ReadToEndAsync();Evidence=$output}
}
function Await-Ui($Ui,[int]$TimeoutMs=90000) {
  if (-not $Ui.Process.WaitForExit($TimeoutMs)) { throw 'Actual WebView UI automation exceeded bounded timeout; leave disposable runner intact' }
  if ($Ui.Output.Wait(1000)) { $Ui.Output.Result | Write-Host }
  if ($Ui.Process.ExitCode -ne 0) {
    $why=if($Ui.Error.Wait(1000)){$Ui.Error.Result}else{'<stderr still open>'}
    throw "Actual WebView UI assertion failed: $why"
  }
  $Ui.Process.Dispose()
  return Get-Content -LiteralPath $Ui.Evidence -Raw | ConvertFrom-Json
}
function Get-ExactController($Old) {
  $processes=@(Get-Process -Name 'TsugiLauncher' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and (Same-Path $_.Path $launcher) })
  if ($processes.Count -ne 1) { throw 'Expected exact single public OTA controller while READY' }
  $p=$processes[0]
  $cim=Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)"
  if ($null -eq $cim -or [int]$cim.ParentProcessId -ne $Old.Id -or $cim.CommandLine -notmatch ('(?:^|\s)--versioned-prepare-update\s+"?' + [regex]::Escape([string]$Old.Id) + '"?\s*$') -or $cim.CommandLine -match 'fixture') { throw 'READY controller is not ordinary production app-parent invocation' }
  $null=$p.Handle
  return $p
}
function Observe-PublicHandoff($Old,$Controller,$Target,$Ui) {
  $requestedAt=[Diagnostics.Stopwatch]::GetTimestamp()
  $goneAt=$null;$exitAt=$null;$visibleAt=$null;$committedAt=$null;$controllerAt=$null;$selected=$null;$candidateProcess=$null
  $clock=[Diagnostics.Stopwatch]::StartNew()
  do {
    $now=[Diagnostics.Stopwatch]::GetTimestamp()
    $Old.Refresh()
    if ($Old.HasExited) { if($null -eq $exitAt){$exitAt=$now}; if($null -eq $goneAt){$goneAt=$now} }
    elseif ($null -eq $goneAt -and ($Old.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($Old.MainWindowHandle))) { $goneAt=$now }
    $Controller.Refresh(); if($Controller.HasExited -and $null -eq $controllerAt){$controllerAt=$now}
    $j=Read-Journal $root
    $candidate=if($j.active.commit -ceq $Target.Commit){$j.active}elseif($null -ne $j.trial -and $j.trial.target.commit -ceq $Target.Commit){$j.trial.target}else{$null}
    if($candidate){
      if($candidate.package_sha256 -cne $Target.Digest){throw 'Actual production controller selected different public ZIP digest'}
      $path=Get-StageRoot $root $candidate
      if($selected -and -not (Same-Path $selected $path)){throw 'Actual production candidate changed staged identity'}
      $selected=$path
      if($j.active.commit -ceq $Target.Commit -and $null -eq $j.trial -and $null -eq $committedAt){$committedAt=[Diagnostics.Stopwatch]::GetTimestamp()}
      if($null -eq $visibleAt){
        $exe=Join-Path $selected 'current/Tsugi.exe'
        $apps=@(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $Old.Id -and $_.Path -and (Same-Path $_.Path $exe) })
        if($apps.Count -gt 1){throw 'Multiple exact candidate app processes'}
        if($apps.Count -eq 1){$p=$apps[0];$p.Refresh();if(-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero -and [TsugiAcceptanceWin]::IsWindowVisible($p.MainWindowHandle) -and [TsugiAcceptanceWin]::ClassName($p.MainWindowHandle) -cne '#32770' -and $p.MainWindowTitle -match '^(?i:TSUGI)$'){
          $visibleAt=[Diagnostics.Stopwatch]::GetTimestamp();$candidateProcess=$p
        }}
      }
    } elseif($j.active.commit -cne $A.Commit){throw 'Unexpected active source during actual public OTA'}
    if($goneAt -and $exitAt -and $visibleAt -and $committedAt -and $controllerAt){
      $candidateProcess.Refresh()
      if($candidateProcess.HasExited -or $Controller.ExitCode -ne 0){throw 'New app or production controller failed after actual commit'}
      Assert-Hash $candidateProcess.Path $Target.Files['current/Tsugi.exe']
      return [pscustomobject]@{RequestedAt=$requestedAt;GoneAt=$goneAt;ExitAt=$exitAt;VisibleAt=$visibleAt;CommittedAt=$committedAt;ControllerAt=$controllerAt;Root=$selected;Process=$candidateProcess}
    }
    Start-Sleep -Milliseconds 20
  } while($clock.ElapsedMilliseconds -lt 90000)
  throw 'Actual public OTA exact old close/new visible/ready/commit/exit not all observed'
}
try {
  # Only the disposable child's environment gets WebView2 loopback debug.
  # It does not alter native release endpoints, app origin or updater trust.
  Remove-Item Env:GH_TOKEN,Env:GITHUB_TOKEN -ErrorAction SilentlyContinue
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop()
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$port --remote-debugging-address=127.0.0.1"
  $null=Install-Verified $OldInstaller $oldSetupSha $root
  Assert-Payload $root $A
  Assert-Registration $root $A.Version
  Assert-Links $root
  Assert-StableLayout
  Assert-AppId $legacyExe
  $start=Start-Stable $A $root
  $old=$start.App;$report.old_pid=$old.Id
  $report.initial_visible_ms=$start.Visible;$report.initial_renderer_ready_ms=$start.Ready
  $null=Assert-Committed $root $A -Legacy
  $profile=New-ProfileWitness $data $id
  $unknown=Join-Path $root "Unowned public OTA $id"
  New-Item -ItemType Directory -Path $unknown | Out-Null
  $unknownFile=Join-Path $unknown 'keep-user-file.txt'
  [IO.File]::WriteAllText($unknownFile,'Keep unrelated user files through update and removal')
  $unknownHash=File-Sha $unknownFile
  $binding=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
  if($binding.Count -eq 0 -or @($binding | Where-Object { $_.LocalAddress -notin @('127.0.0.1','::1') }).Count -ne 0){throw 'WebView2 diagnostic inspection did not bind exclusively to loopback'}
  if($Mode -eq 'preflight'){
    $u=Start-Ui 'preflight' $A $A $oldSetupSha
    $ui=Await-Ui $u
    if(-not $ui.actual_ui -or $ui.installed_commit -cne $A.Commit){throw 'Real same-build UI proof missing'}
    Assert-OldVisible $old;Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
    Close-ExactApp $old $legacyExe
    Remove-VerifiedInstall $root
    Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
    Pass 'public v1.1.8 real UI checks exact same-build metadata; no unpublished update or production endpoint override'
  } else {
    $journalHash=File-Sha $journalPath
    $u=Start-Ui 'prepare' $A $B $NewSetupSha256
    $ui=Await-Ui $u 660000
    if(-not $ui.actual_ui -or $ui.installed_commit -cne $A.Commit -or $ui.latest_commit -cne $B.Commit -or $ui.published_setup_sha256 -cne $NewSetupSha256){throw 'Actual production READY proof differs from separately pinned public release'}
    $report.preparation_elapsed_ms=$ui.prepared_elapsed_ms
    Assert-OldVisible $old
    Assert-Hash $journalPath $journalHash
    $controller=Get-ExactController $old
    $report.controller_pid=$controller.Id
    Pass 'ordinary production app-parent controller and real GitHub UI download/verification reached READY while original exact app and active journal remain unchanged'
    if($Mode -eq 'cancel'){
      $u=Start-Ui 'disable-background' $A $B $NewSetupSha256
      $ui=Await-Ui $u
      if(-not $ui.actual_ui -or -not $ui.ready_was_visible){throw 'Actual READY cancellation proof missing'}
      Assert-OldVisible $old
      $oldId=$old.Id
      Close-ExactApp $old $legacyExe
      if(-not $controller.WaitForExit(90000)){throw 'Ordinary canceled production controller remains alive'}
      $controller.Dispose()
      $reopened=Start-Stable $A $root $oldId
      $old=$reopened.App
      $null=Assert-Committed $root $A -Legacy
      Assert-Hash $journalPath $journalHash
      Assert-Payload $root $A
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      Close-ExactApp $old $legacyExe
      Remove-VerifiedInstall $root
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      Pass 'real production READY preparation canceled by ordinary close, exact original app reopened without any permit or staged promotion'
    } else {
      $u=Start-Ui 'install' $A $B $NewSetupSha256
      $out=Observe-PublicHandoff $old $controller $B $u
      $ui=Await-Ui $u
      if(-not $ui.actual_mouse_release_dispatched){throw 'Actual Install update mouse approval absent'}
      $report.real_public_ota_exercised=$true
      $report.new_pid=$out.Process.Id
      $report.install_request_to_old_window_gone_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.RequestedAt,$out.GoneAt).TotalMilliseconds,1)
      $report.old_window_gone_to_new_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.GoneAt,$out.VisibleAt).TotalMilliseconds,1)
      $report.old_window_gone_to_committed_ready_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.GoneAt,$out.CommittedAt).TotalMilliseconds,1)
      $report.old_exit_to_new_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.ExitAt,$out.VisibleAt).TotalMilliseconds,1)
      $report.old_exit_to_committed_ready_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.ExitAt,$out.CommittedAt).TotalMilliseconds,1)
      $report.old_window_gone_to_controller_exit_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.GoneAt,$out.ControllerAt).TotalMilliseconds,1)
      Write-Host "PUBLIC_OTA_WINDOW_GONE_TO_VISIBLE_MS=$($report.old_window_gone_to_new_visible_ms) PUBLIC_OTA_WINDOW_GONE_TO_COMMITTED_READY_MS=$($report.old_window_gone_to_committed_ready_ms) PUBLIC_OTA_WINDOW_GONE_TO_CONTROLLER_EXIT_MS=$($report.old_window_gone_to_controller_exit_ms) PREPARATION_MS=$($report.preparation_elapsed_ms)"
      $active=Assert-Committed $root $B
      if(-not (Same-Path $active $out.Root)){throw 'Committed public payload differs from actual visible process'}
      $j=Read-Journal $root
      if($null -eq $j.previous -or $j.previous.commit -cne $A.Commit -or $j.previous.layout -cne 'legacy'){throw 'Exact prior rollback payload not retained'}
      Assert-Payload $active $B
      Assert-Payload $root $A
      Assert-Registration $root $B.Version
      Assert-Links $root;Assert-StableLayout
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      $u=Start-Ui 'after' $B $B $NewSetupSha256
      $ui=Await-Ui $u
      if(-not $ui.actual_ui -or $ui.installed_commit -cne $B.Commit){throw 'Actual reopened renderer does not report exact new public build'}
      Pass 'real production public OTA selected exact new visible/ready app and retained exact old rollback payload, profile and registration'
      $newExe=Join-Path $active 'current/Tsugi.exe'
      Close-ExactApp $out.Process $newExe
      $controller.Dispose()
      $again=Start-Stable $B $active $out.Process.Id
      $null=Assert-Committed $root $B
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      Close-ExactApp $again.App $newExe
      Remove-VerifiedInstall $root
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      foreach($name in @('current/Tsugi.exe','TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')){if(Test-Path -LiteralPath (Join-Path $root $name)){throw 'Owned public OTA uninstall state remains'}}
      Pass 'actual stable launcher reopens exact committed public B and uninstall preserves unrelated profile/root'
      if($report.old_window_gone_to_new_visible_ms -gt 5000 -or $report.old_window_gone_to_committed_ready_ms -gt 5000){throw 'Actual public OTA exceeded five-second shutdown-to-visible/ready target'}
    }
  }
  $report.result='passed'
} catch {$report.result='failed';$report.error=$_.Exception.Message;throw}
finally {
  $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $Evidence "public-ota-$Mode.json") -Encoding utf8
}
  return $p
}
function Observe-PublicHandoff($Old,$Controller,$Target,$Ui) {
  $requestedAt=[Diagnostics.Stopwatch]::GetTimestamp()
  $goneAt=$null;$exitAt=$null;$visibleAt=$null;$committedAt=$null;$controllerAt=$null;$selected=$null;$candidateProcess=$null
  $clock=[Diagnostics.Stopwatch]::StartNew()
  do {
    $now=[Diagnostics.Stopwatch]::GetTimestamp()
    $Old.Refresh()
    if ($Old.HasExited) { if($null -eq $exitAt){$exitAt=$now}; if($null -eq $goneAt){$goneAt=$now} }
    elseif ($null -eq $goneAt -and ($Old.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($Old.MainWindowHandle))) { $goneAt=$now }
    $Controller.Refresh(); if($Controller.HasExited -and $null -eq $controllerAt){$controllerAt=$now}
    $j=Read-Journal $root
    $candidate=if($j.active.commit -ceq $Target.Commit){$j.active}elseif($null -ne $j.trial -and $j.trial.target.commit -ceq $Target.Commit){$j.trial.target}else{$null}
    if($candidate){
      if($candidate.package_sha256 -cne $Target.Digest){throw 'Actual production controller selected different public ZIP digest'}
      $path=Get-StageRoot $root $candidate
      if($selected -and -not (Same-Path $selected $path)){throw 'Actual production candidate changed staged identity'}
      $selected=$path
      if($j.active.commit -ceq $Target.Commit -and $null -eq $j.trial -and $null -eq $committedAt){$committedAt=[Diagnostics.Stopwatch]::GetTimestamp()}
      if($null -eq $visibleAt){
        $exe=Join-Path $selected 'current/Tsugi.exe'
        $apps=@(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $Old.Id -and $_.Path -and (Same-Path $_.Path $exe) })
        if($apps.Count -gt 1){throw 'Multiple exact candidate app processes'}
        if($apps.Count -eq 1){$p=$apps[0];$p.Refresh();if(-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero -and [TsugiAcceptanceWin]::IsWindowVisible($p.MainWindowHandle) -and [TsugiAcceptanceWin]::ClassName($p.MainWindowHandle) -cne '#32770' -and $p.MainWindowTitle -match '^(?i:TSUGI)$'){
          $visibleAt=[Diagnostics.Stopwatch]::GetTimestamp();$candidateProcess=$p
        }}
      }
    } elseif($j.active.commit -cne $A.Commit){throw 'Unexpected active source during actual public OTA'}
    if($goneAt -and $exitAt -and $visibleAt -and $committedAt -and $controllerAt){
      $candidateProcess.Refresh()
      if($candidateProcess.HasExited -or $Controller.ExitCode -ne 0){throw 'New app or production controller failed after actual commit'}
      Assert-Hash $candidateProcess.Path $Target.Files['current/Tsugi.exe']
      return [pscustomobject]@{RequestedAt=$requestedAt;GoneAt=$goneAt;ExitAt=$exitAt;VisibleAt=$visibleAt;CommittedAt=$committedAt;ControllerAt=$controllerAt;Root=$selected;Process=$candidateProcess}
    }
    Start-Sleep -Milliseconds 20
  } while($clock.ElapsedMilliseconds -lt 90000)
  throw 'Actual public OTA exact old close/new visible/ready/commit/exit not all observed'
}
try {
  # Only the disposable child's environment gets WebView2 loopback debug.
  # It does not alter native release endpoints, app origin or updater trust.
  Remove-Item Env:GH_TOKEN,Env:GITHUB_TOKEN -ErrorAction SilentlyContinue
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop()
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$port --remote-debugging-address=127.0.0.1"
  $null=Install-Verified $OldInstaller $oldSetupSha $root
  Assert-Payload $root $A
  Assert-Registration $root $A.Version
  Assert-Links $root
  Assert-StableLayout
  Assert-AppId $legacyExe
  $start=Start-Stable $A $root
  $old=$start.App;$report.old_pid=$old.Id
  $report.initial_visible_ms=$start.Visible;$report.initial_renderer_ready_ms=$start.Ready
  $null=Assert-Committed $root $A -Legacy
  $profile=New-ProfileWitness $data $id
  $unknown=Join-Path $root "Unowned public OTA $id"
  New-Item -ItemType Directory -Path $unknown | Out-Null
  $unknownFile=Join-Path $unknown 'keep-user-file.txt'
  [IO.File]::WriteAllText($unknownFile,'Keep unrelated user files through update and removal')
  $unknownHash=File-Sha $unknownFile
  $binding=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
  if($binding.Count -eq 0 -or @($binding | Where-Object { $_.LocalAddress -notin @('127.0.0.1','::1') }).Count -ne 0){throw 'WebView2 diagnostic inspection did not bind exclusively to loopback'}
  if($Mode -eq 'preflight'){
    $u=Start-Ui 'preflight' $A $A $oldSetupSha
    $ui=Await-Ui $u
    if(-not $ui.actual_ui -or $ui.installed_commit -cne $A.Commit){throw 'Real same-build UI proof missing'}
    Assert-OldVisible $old;Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
    Close-ExactApp $old $legacyExe
    Remove-VerifiedInstall $root
    Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
    Pass 'public v1.1.8 real UI checks exact same-build metadata; no unpublished update or production endpoint override'
  } else {
    $journalHash=File-Sha $journalPath
    $u=Start-Ui 'prepare' $A $B $NewSetupSha256
    $ui=Await-Ui $u 660000
    if(-not $ui.actual_ui -or $ui.installed_commit -cne $A.Commit -or $ui.latest_commit -cne $B.Commit -or $ui.published_setup_sha256 -cne $NewSetupSha256){throw 'Actual production READY proof differs from separately pinned public release'}
    $report.preparation_elapsed_ms=$ui.prepared_elapsed_ms
    Assert-OldVisible $old
    Assert-Hash $journalPath $journalHash
    $controller=Get-ExactController $old
    $report.controller_pid=$controller.Id
    Pass 'ordinary production app-parent controller and real GitHub UI download/verification reached READY while original exact app and active journal remain unchanged'
    if($Mode -eq 'cancel'){
      $u=Start-Ui 'disable-background' $A $B $NewSetupSha256
      $ui=Await-Ui $u
      if(-not $ui.actual_ui -or -not $ui.ready_was_visible){throw 'Actual READY cancellation proof missing'}
      Assert-OldVisible $old
      $oldId=$old.Id
      Close-ExactApp $old $legacyExe
      if(-not $controller.WaitForExit(90000)){throw 'Ordinary canceled production controller remains alive'}
      $controller.Dispose()
      $reopened=Start-Stable $A $root $oldId
      $old=$reopened.App
      $null=Assert-Committed $root $A -Legacy
      Assert-Hash $journalPath $journalHash
      Assert-Payload $root $A
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      Close-ExactApp $old $legacyExe
      Remove-VerifiedInstall $root
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      Pass 'real production READY preparation canceled by ordinary close, exact original app reopened without any permit or staged promotion'
    } else {
      $u=Start-Ui 'install' $A $B $NewSetupSha256
      $out=Observe-PublicHandoff $old $controller $B $u
      $ui=Await-Ui $u
      if(-not $ui.actual_mouse_release_dispatched){throw 'Actual Install update mouse approval absent'}
      $report.real_public_ota_exercised=$true
      $report.new_pid=$out.Process.Id
      $report.install_request_to_old_window_gone_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.RequestedAt,$out.GoneAt).TotalMilliseconds,1)
      $report.old_window_gone_to_new_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.GoneAt,$out.VisibleAt).TotalMilliseconds,1)
      $report.old_window_gone_to_committed_ready_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.GoneAt,$out.CommittedAt).TotalMilliseconds,1)
      $report.old_exit_to_new_visible_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.ExitAt,$out.VisibleAt).TotalMilliseconds,1)
      $report.old_exit_to_committed_ready_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.ExitAt,$out.CommittedAt).TotalMilliseconds,1)
      $report.old_window_gone_to_controller_exit_ms=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($out.GoneAt,$out.ControllerAt).TotalMilliseconds,1)
      Write-Host "PUBLIC_OTA_WINDOW_GONE_TO_VISIBLE_MS=$($report.old_window_gone_to_new_visible_ms) PUBLIC_OTA_WINDOW_GONE_TO_COMMITTED_READY_MS=$($report.old_window_gone_to_committed_ready_ms) PUBLIC_OTA_WINDOW_GONE_TO_CONTROLLER_EXIT_MS=$($report.old_window_gone_to_controller_exit_ms) PREPARATION_MS=$($report.preparation_elapsed_ms)"
      $active=Assert-Committed $root $B
      if(-not (Same-Path $active $out.Root)){throw 'Committed public payload differs from actual visible process'}
      $j=Read-Journal $root
      if($null -eq $j.previous -or $j.previous.commit -cne $A.Commit -or $j.previous.layout -cne 'legacy'){throw 'Exact prior rollback payload not retained'}
      Assert-Payload $active $B
      Assert-Payload $root $A
      Assert-Registration $root $B.Version
      Assert-Links $root;Assert-StableLayout
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      $u=Start-Ui 'after' $B $B $NewSetupSha256
      $ui=Await-Ui $u
      if(-not $ui.actual_ui -or $ui.installed_commit -cne $B.Commit){throw 'Actual reopened renderer does not report exact new public build'}
      Pass 'real production public OTA selected exact new visible/ready app and retained exact old rollback payload, profile and registration'
      $newExe=Join-Path $active 'current/Tsugi.exe'
      Close-ExactApp $out.Process $newExe
      $controller.Dispose()
      $again=Start-Stable $B $active $out.Process.Id
      $null=Assert-Committed $root $B
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      Close-ExactApp $again.App $newExe
      Remove-VerifiedInstall $root
      Assert-Profile $profile;Assert-Hash $unknownFile $unknownHash
      foreach($name in @('current/Tsugi.exe','TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')){if(Test-Path -LiteralPath (Join-Path $root $name)){throw 'Owned public OTA uninstall state remains'}}
      Pass 'actual stable launcher reopens exact committed public B and uninstall preserves unrelated profile/root'
      if($report.old_window_gone_to_new_visible_ms -gt 5000 -or $report.old_window_gone_to_committed_ready_ms -gt 5000){throw 'Actual public OTA exceeded five-second shutdown-to-visible/ready target'}
    }
  }
  $report.result='passed'
} catch {$report.result='failed';$report.error=$_.Exception.Message;throw}
finally {
  $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $Evidence "public-ota-$Mode.json") -Encoding utf8
}
