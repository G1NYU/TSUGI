# Actual installed Windows source selection via disposable ordinary worker.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Setup,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$SetupSha256,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ExeSha256,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$LauncherSha256,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$JavaSha256,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$CandidateCommit,
 [Parameter(Mandatory)][string]$DescriptorFile,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$DescriptorSha256,
 [Parameter(Mandatory)][string]$NodeExe,
 [Parameter(Mandatory)][string]$Evidence,
 [Parameter(Mandatory)][ValidateSet('install','source')][string]$WorkerStage,
 [Parameter(Mandatory)][string]$CommonScript,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$CommonSha256
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true'){throw 'Disposable hosted Windows CI worker only'}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Actual Reader must run as ordinary user'}
$workerTemp=[IO.Path]::GetFullPath($env:RUNNER_TEMP)
$lab=Split-Path -Parent $workerTemp
if((Split-Path -Leaf $workerTemp) -cne 'worker-temp' -or (Split-Path -Leaf $lab) -cnotmatch '^TSUGI-QA-[0-9a-f]{32}$' -or
   (Split-Path -Parent $lab) -cne ($env:SystemDrive+'\')){throw 'Wrong disposable standard-worker root'}
$profile=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string](Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($identity.User.Value)").ProfileImagePath))
if(!$env:LOCALAPPDATA.StartsWith($profile+'\',[StringComparison]::OrdinalIgnoreCase) -or $env:USERPROFILE -cne $profile){throw 'Wrong loaded standard-user profile'}
function Under([string]$Path,[string]$Root) {
  $full=[IO.Path]::GetFullPath($Path)
  if(!$full.StartsWith($Root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Fixture path escaped isolated worker'}
  $full
}

$Setup=Under $Setup $workerTemp
$NodeExe=Under $NodeExe $lab
$CommonScript=Under $CommonScript $lab
$Evidence=Under $Evidence $lab
if((Get-FileHash -LiteralPath $CommonScript -Algorithm SHA256).Hash.ToLowerInvariant() -cne $CommonSha256){throw 'Wrong pinned process utility'}
. $CommonScript
Assert-Hash $Setup $SetupSha256
foreach($name in @('TSUGI_NATIVE_READER_FIXTURE_PROFILE','TSUGI_NATIVE_READER_FIXTURE_BUNDLE')){if(Test-Path ('Env:'+$name)){throw 'Unexpected fixture activation in genuine production route'}}
$install=Join-Path $workerTemp 'installed'
if($WorkerStage -ceq 'install'){
 Assert-FreshAccount
 $setupExit=Install-Verified $Setup $SetupSha256 $install
 if($setupExit -ne 0){throw 'Exact installation failed'}
}
Assert-Registration $install '1.1.14'
$launcher=Join-Path $install 'TsugiLauncher.exe'
$exe=Join-Path $install 'current/Tsugi.exe'
Assert-Hash $exe $ExeSha256
if(!(Test-Path -LiteralPath $launcher -PathType Leaf)){throw 'Stable installed launcher absent'}
$java=Join-Path $install 'current/reader-runtime/jre/bin/java.exe'
Assert-Hash $launcher $LauncherSha256
Assert-Hash $java $JavaSha256
if($WorkerStage -ceq 'install'){
 @{result='installed';setup_exit=$setupExit;candidate_commit=$CandidateCommit;setup_sha256=$SetupSha256;exe_sha256=$ExeSha256;launcher_sha256=$LauncherSha256;java_sha256=$JavaSha256;sid=$identity.User.Value;profile=$profile;session=[Diagnostics.Process]::GetCurrentProcess().SessionId;install=$install;receipt_tick=[DateTime]::UtcNow.ToFileTimeUtc()}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Evidence 'install-ready.json') -Encoding utf8
 return
}
# Only the parent can write this barrier in the worker's read-only lab root.
# The second genuine standard worker does not install or activate anything
# until the exact installer receipt and parent acknowledgement match.
$barrier=Get-Content -LiteralPath (Join-Path $lab 'source-barrier.json') -Raw|ConvertFrom-Json
if($barrier.result -cne 'armed' -or $barrier.sid -cne $identity.User.Value -or $barrier.profile -cne $profile -or $barrier.session -ne [Diagnostics.Process]::GetCurrentProcess().SessionId -or $barrier.candidate_commit -cne $CandidateCommit -or $barrier.setup_sha256 -cne $SetupSha256 -or $barrier.exe_sha256 -cne $ExeSha256 -or $barrier.launcher_sha256 -cne $LauncherSha256 -or $barrier.java_sha256 -cne $JavaSha256 -or $barrier.install_worker_exit -ne 0 -or !$barrier.install_worker_signaled -or @($barrier.live_before_source).Count -ne 0 -or $barrier.observer_armed_tick -ge [Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime().ToFileTimeUtc()){throw 'Missing exact post-install parent acknowledgement'}
Assert-Hash (Join-Path $Evidence 'install-ready.json') $barrier.install_receipt_sha256

$data=Join-Path $env:LOCALAPPDATA 'TSUGI'
$legacy=Join-Path $data 'reading'
$sentinel=Join-Path $legacy 'authored-old-reader-sentinel.dat'
if(Test-Path -LiteralPath $legacy){throw 'Expected fresh test profile'}
New-Item -ItemType Directory -Path $legacy | Out-Null
[IO.File]::WriteAllBytes($sentinel,[Text.Encoding]::UTF8.GetBytes('TSUGI authored legacy preservation witness for installed source selection'))
$sentinelSha=File-Sha $sentinel
function Assert-Legacy {
  Assert-Hash $sentinel $sentinelSha
  $items=@(Get-ChildItem -LiteralPath $legacy -Force -Recurse)
  if($items.Count -ne 1 -or $items[0].FullName -cne $sentinel){throw 'Legacy reading profile changed'}
}

$DescriptorFile=Under $DescriptorFile $lab
Assert-Hash $DescriptorFile $DescriptorSha256
$java=Join-Path $install 'current/reader-runtime/jre/bin/java.exe'
Assert-Hash $launcher $LauncherSha256
Assert-Hash $java $JavaSha256
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$report=[ordered]@{result='pending';installed=$true;real_standard_account=$true;package_commit=$CandidateCommit;exe_sha256=$ExeSha256;setup_sha256=$SetupSha256;launcher_sha256=$LauncherSha256;java_sha256=$JavaSha256;descriptor_sha256=$DescriptorSha256;legacy_sentinel_sha256=$sentinelSha;phases=@()}
$app=$null;$fixtureProcess=$null
function OwnedInventoryProcesses {
 @(Get-CimInstance Win32_Process -Filter "SessionId=$([Diagnostics.Process]::GetCurrentProcess().SessionId)" -Property ProcessId,Name,ExecutablePath,CommandLine | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath.StartsWith($install+'\',[StringComparison]::OrdinalIgnoreCase) -and $_.Name -match '^(?i:javaw?\.exe)$'
 })
}
function Assert-Reaped {
 $clock=[Diagnostics.Stopwatch]::StartNew()
 do {
  $javaRows=@(OwnedInventoryProcesses)
  foreach($row in $javaRows) {
   if(!(Same-Path $row.ExecutablePath $java) -or $row.CommandLine -cnotmatch 'org\.tsugi\.reader\.redo\.InventoryGate"?\s*$'){throw 'Unexpected installed Java command (not passive InventoryGate)'}
  }
  if($javaRows.Count -eq 0){return}
  Start-Sleep -Milliseconds 100
 }while($clock.ElapsedMilliseconds -lt 10000)
 throw 'Passive inventory process did not reap within ten seconds'
}
try {
 Assert-Reaped
 foreach($phase in @('add','remove','survivor')){
  Assert-Legacy
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $listener.Start()
  try{$port=$listener.LocalEndpoint.Port}finally{$listener.Stop()}
  # No host resolver, certificate, proxy, bridge, runtime or provider overrides.
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port={0} --remote-debugging-address=127.0.0.1' -f $port
  $null=Start-Process -FilePath $launcher -WorkingDirectory $install -PassThru
  $app=Wait-ExactApp $exe $ExeSha256 0 90000
  if($app.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Wrong actual app desktop'}
  $launch=[ordered]@{phase=$phase;app_pid=$app.Id;app_created_tick=$app.StartTime.ToUniversalTime().ToFileTimeUtc();hwnd=$app.MainWindowHandle.ToInt64();port=$port;session=$app.SessionId}
  $launch|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Evidence "launch-$phase.json") -Encoding utf8
  $uiFile=Join-Path $Evidence "actual-source-$phase.json"
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe;$psi.UseShellExecute=$false;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$port,$phase,$uiFile,$DescriptorFile)){$psi.ArgumentList.Add($arg)}
  $fixtureProcess=[Diagnostics.Process]::Start($psi)
  $out=$fixtureProcess.StandardOutput.ReadToEndAsync();$err=$fixtureProcess.StandardError.ReadToEndAsync()
  $clock=[Diagnostics.Stopwatch]::StartNew()
  while(!$fixtureProcess.WaitForExit(150)){
   $app.Refresh();if($app.HasExited){throw 'Actual app exited during source selection'}
   foreach($row in @(OwnedInventoryProcesses)) {
    if(!(Same-Path $row.ExecutablePath $java) -or $row.CommandLine -cnotmatch 'org\.tsugi\.reader\.redo\.InventoryGate"?\s*$'){throw 'Unexpected Java process during source selection'}
   }
   if($clock.ElapsedMilliseconds -gt 6*60*1000){throw 'Actual selection phase timed out'}
  }
  if($out.Wait(1000)){Write-Host $out.Result}
  if($fixtureProcess.ExitCode -ne 0){throw ('Actual source selection failed: '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
  $ui=Get-Content -LiteralPath $uiFile -Raw|ConvertFrom-Json
  $ids=@($ui.rows|ForEach-Object {$_.id})
  $want=if($phase -ceq 'add'){@('WEEBCENTRAL','MANGAGEKO')}else{@('MANGAGEKO')}
  if($ui.result -cne 'pass' -or $ui.phase -cne $phase -or $ui.actual_ui -ne $true -or @($ui.providerRequests).Count -ne 0 -or ($ids -join ',') -cne ($want -join ',')){throw 'Invalid actual phase evidence'}
  Assert-Reaped
  $report.phases+=@{phase=$phase;launch=$launch;rows=$ids;inventory_reaped_before_close=$true;external_webview_requests_blockable_count=$ui.externalRequestCount}
  Close-ExactApp $app $exe;$app.Dispose();$app=$null
  Assert-Reaped
  $report.phases[-1].graceful_hwnd_close=$true
  $report.phases[-1].inventory_reaped_after_close=$true
  Assert-Legacy
  Assert-Hash $exe $ExeSha256
  Assert-Hash $launcher $LauncherSha256
  Assert-Hash $java $JavaSha256
  $fixtureProcess.Dispose();$fixtureProcess=$null
 }
 $report.result='passed'
 Write-Host 'PASS actual installed source-selection, restart both, remove one, restart survivor (three real HWND sessions).'
}catch{$report.result='failed';$report.error=$_.Exception.Message;throw}
finally{
 if($fixtureProcess -and !$fixtureProcess.HasExited){$fixtureProcess.Kill();$null=$fixtureProcess.WaitForExit(10000)}
 if($app -and !$app.HasExited){Close-ExactApp $app $exe}
 if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
 $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'installed-source-save-result.json') -Encoding utf8
}
