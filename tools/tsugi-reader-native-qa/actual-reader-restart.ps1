# Actual Windows native Reader entry point acceptance. Run only inside the
# already-established, disposable standard-account worker. No registry/profile
# migration, fixture activation or production installer occurs here.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$AppRoot,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ExeSha256,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$CandidateCommit,
  [Parameter(Mandatory)][string]$FixtureManifest,
  [Parameter(Mandatory)][string]$HostBundle,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$HostManifestSha256,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$FixtureSha256,
  [Parameter(Mandatory)][string]$NodeExe,
  [Parameter(Mandatory)][string]$Evidence,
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
$AppRoot=Under $AppRoot $workerTemp
$FixtureManifest=Under $FixtureManifest $lab
$HostBundle=Under $HostBundle $lab
$hostManifest=Join-Path $HostBundle 'manifest.json'
if(!(Test-Path -LiteralPath $hostManifest -PathType Leaf)){throw 'Real host manifest absent'}
$NodeExe=Under $NodeExe $lab
$CommonScript=Under $CommonScript $lab
$Evidence=Under $Evidence $lab
$exe=Join-Path $AppRoot 'Tsugi.exe'
if((Get-Item -LiteralPath $exe).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link in exact fixture executable'}
if((Get-FileHash -LiteralPath $CommonScript -Algorithm SHA256).Hash.ToLowerInvariant() -cne $CommonSha256){throw 'Wrong pinned previously proven process utility'}
. $CommonScript
Assert-Hash $exe $ExeSha256
Assert-Hash $FixtureManifest $FixtureSha256
Assert-Hash $hostManifest $HostManifestSha256
if(!(Test-Path -LiteralPath (Join-Path $AppRoot 'web/index.html') -PathType Leaf)){throw 'Actual bundled renderer missing'}
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
if(@(Get-Process -Name Tsugi -ErrorAction SilentlyContinue|Where-Object {$_.Path -and (Same-Path $_.Path $exe)}).Count){throw 'Fixture app already running'}
$data=Join-Path $workerTemp ('TSUGI-native-reader-fixture-'+[Guid]::NewGuid().ToString('N'))
if(Test-Path -LiteralPath $data){throw 'Private Reader profile already exists'}
New-Item -ItemType Directory -Path $data | Out-Null
[IO.File]::WriteAllText((Join-Path $data '.tsugi-native-reader-fixture'),"TSUGI NATIVE READER FIXTURE 1`n",[Text.UTF8Encoding]::new($false))
$env:TSUGI_NATIVE_READER_FIXTURE_PROFILE=$data
$env:TSUGI_NATIVE_READER_FIXTURE_BUNDLE=$HostBundle
$report=[ordered]@{result='pending';candidate_commit=$CandidateCommit;exe_sha256=$ExeSha256;fixture_sha256=$FixtureSha256;host_manifest_sha256=$HostManifestSha256;real_standard_account=$true;iterations=@()}
$app=$null
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
function Assert-NoLegacyRuntime([Diagnostics.Process]$App,[switch]$RequireState) {
  # The replacement may run a bounded Java extension host. Only the original
  # Suwayomi-server process/database is prohibited, not every JVM.
  $App.Refresh()
  if($App.HasExited){throw 'Exact Reader app disappeared'}
  $rows=@(Get-CimInstance Win32_Process -Filter "SessionId=$($App.SessionId)" -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate)
  $desc=[Collections.Generic.HashSet[int]]::new()
  $null=$desc.Add($App.Id)
  do {
    $changed=$false
    foreach($row in $rows) {
      if($desc.Contains([int]$row.ParentProcessId) -and $row.CreationDate -ge $App.StartTime.AddSeconds(-1) -and $desc.Add([int]$row.ProcessId)){$changed=$true}
    }
  }while($changed)
  $actual=@($rows|Where-Object {$desc.Contains([int]$_.ProcessId)})
  foreach($java in @($actual|Where-Object {$_.Name -match '^(?i:javaw?\.exe)
  if(@($actual|Where-Object {$_.CommandLine -match '(?i)Suwayomi-Server\.jar|suwayomi\.tachidesk'}).Count){throw 'Legacy heavy Reader server started'}
  if((Test-Path -LiteralPath (Join-Path $data 'reading/database.mv.db')) -or (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'TSUGI/reading/database.mv.db'))){throw 'Legacy heavy database appeared in fresh native Reader profile'}
  if($RequireState -and !(Test-Path -LiteralPath (Join-Path $data 'native-reader-fixture-v1') -PathType Container)){throw 'Actual native profile state absent'}
  if(@($actual|Where-Object {$_.Name -ieq 'msedgewebview2.exe'}).Count -lt 1){throw 'Actual bundled app WebView2 process missing'}
  return @($actual|ForEach-Object {@{pid=[int]$_.ProcessId;name=$_.Name}})
}
function Assert-HomeLocal([Diagnostics.Process]$App) {
  $tree=@()
  # A Home-only read must not wake the host. Observe after actual Home/Up next
  # readiness, without mutating state or connecting to a provider.
  for($i=0;$i -lt 3;$i++){
    $tree=@(Assert-NoLegacyRuntime $App)
    if(@($tree|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count){throw 'Home-only history unexpectedly woke the extension JVM'}
    Start-Sleep -Seconds 1
  }
  return $tree
}
function Start-Actual {
  $l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $l.Start()
  try{$script:port=$l.LocalEndpoint.Port}finally{$l.Stop()}
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$script:port --remote-debugging-address=127.0.0.1"
  $p=Start-Process -FilePath $exe -WorkingDirectory $AppRoot -PassThru
  $visible=Wait-ExactApp $exe $ExeSha256 0 90000
  if($p.Id -ne $visible.Id -or $p.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Actual portable app did not own expected window/session'}
  return $visible
}
function Invoke-ActualUi([string]$Mode,[string]$Output,[string]$Prior=''){
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe
  $psi.UseShellExecute=$false
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$script:port,$Mode,$FixtureManifest,$Output)){ $psi.ArgumentList.Add($arg) }
  if($Prior){$psi.ArgumentList.Add($Prior)}
  $p=[Diagnostics.Process]::Start($psi)
  $out=$p.StandardOutput.ReadToEndAsync()
  $err=$p.StandardError.ReadToEndAsync()
  try{
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $hostObserved=$false
    while(!$p.WaitForExit(250)){
      if(!$hostObserved -and $Mode -cin @('first','resume') -and (Test-Path -LiteralPath "$Output.page-ready" -PathType Leaf)){
        $actual=@(Assert-NoLegacyRuntime $app -RequireState)
        if(@($actual|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count -ne 1){throw 'Expected exactly one actual owned extension JVM during chapter read'}
        [IO.File]::WriteAllText("$Output.host-verified",'verified')
        $hostObserved=$true
      }
      if($clock.ElapsedMilliseconds -gt 8*60*1000){throw 'Actual UI acceptance timed out'}
    }
    if($p.ExitCode -eq 0 -and $Mode -cin @('first','resume') -and !$hostObserved){throw 'Actual chapter host lifecycle witness absent'}
    if($out.Wait(1000)){Write-Host $out.Result}
    if($p.ExitCode -ne 0){throw ('Actual UI failed: '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
    if(!(Test-Path -LiteralPath $Output -PathType Leaf)){throw 'Actual UI witness file absent'}
    return Get-Content -LiteralPath $Output -Raw | ConvertFrom-Json
  }finally{$p.Dispose()}
}
try{
  if(Test-Path -LiteralPath (Join-Path $data 'reading/database.mv.db')){throw 'Expected fresh test profile without legacy data'}
  $firstOutput=Join-Path $Evidence 'first.json'
  $resumeOutput=Join-Path $Evidence 'resume.json'
  $app=Start-Actual
  $firstPID=$app.Id
  $firstStarted=$app.StartTime
  $home=Invoke-ActualUi 'home-first' (Join-Path $Evidence 'home-first.json')
  $localTree=@(Assert-HomeLocal $app)
  $report.iterations+=@(@{phase='home-first';pid=$firstPID;actual_ui=$home;processes=$localTree})
  $first=Invoke-ActualUi 'first' $firstOutput
  $tree=Assert-NoLegacyRuntime $app -RequireState
  $report.iterations+=@(@{phase='first';pid=$firstPID;actual_ui=$first;processes=$tree})
  if(!$first.phases.cover_verified){throw 'Source cover not proven'}
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  # Reopen the exact unchanged candidate after a real process exit.
  Assert-Hash $exe $ExeSha256
  $app=Start-Actual
  if($app.Id -eq $firstPID -or $app.StartTime -le $firstStarted){throw 'Reopen did not create an independent process'}
  $home=Invoke-ActualUi 'home-restart' (Join-Path $Evidence 'home-restart.json')
  $localTree=@(Assert-HomeLocal $app)
  $report.iterations+=@(@{phase='home-restart';pid=$app.Id;actual_ui=$home;processes=$localTree})
  $resume=Invoke-ActualUi 'resume' $resumeOutput $firstOutput
  if($resume.chapter_id -cne $first.chapter_id -or $resume.phases.restarted_partial.index -ne 1 -or $resume.phases.restarted_partial.sha256 -cne $first.phases.partial.sha256){throw 'Native resume identity or decoded bytes changed after restart'}
  $tree=Assert-NoLegacyRuntime $app -RequireState
  $report.iterations+=@(@{phase='restarted';pid=$app.Id;actual_ui=$resume;processes=$tree})
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $report.result='passed'
  Write-Host 'PASS actual native Reader catalogue, detail, library, distinct page bytes, partial progress, real process restart and exact Home resume.'
}catch{
  $report.result='failed'
  $report.error=$_.Exception.Message
  throw
}finally{
  if($app -and !$app.HasExited){Close-ExactApp $app $exe}
  Remove-Item Env:TSUGI_NATIVE_READER_FIXTURE_PROFILE,Env:TSUGI_NATIVE_READER_FIXTURE_BUNDLE -ErrorAction SilentlyContinue
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'actual-reader.json') -Encoding utf8
}
})){
    if(!$java.ExecutablePath -or !(Same-Path $java.ExecutablePath (Join-Path $HostBundle 'jre/bin/java.exe'))){throw 'Unexpected extension JVM executable'}
  }
  if(@($actual|Where-Object {$_.CommandLine -match '(?i)Suwayomi-Server\.jar|suwayomi\.tachidesk'}).Count){throw 'Legacy heavy Reader server started'}
  if((Test-Path -LiteralPath (Join-Path $data 'reading/database.mv.db')) -or (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'TSUGI/reading/database.mv.db'))){throw 'Legacy heavy database appeared in fresh native Reader profile'}
  if($RequireState -and !(Test-Path -LiteralPath (Join-Path $data 'native-reader-fixture-v1') -PathType Container)){throw 'Actual native profile state absent'}
  if(@($actual|Where-Object {$_.Name -ieq 'msedgewebview2.exe'}).Count -lt 1){throw 'Actual bundled app WebView2 process missing'}
  return @($actual|ForEach-Object {@{pid=[int]$_.ProcessId;name=$_.Name}})
}
function Assert-HomeLocal([Diagnostics.Process]$App) {
  $tree=@()
  # A Home-only read must not wake the host. Observe after actual Home/Up next
  # readiness, without mutating state or connecting to a provider.
  for($i=0;$i -lt 3;$i++){
    $tree=@(Assert-NoLegacyRuntime $App)
    if(@($tree|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count){throw 'Home-only history unexpectedly woke the extension JVM'}
    Start-Sleep -Seconds 1
  }
  return $tree
}
function Start-Actual {
  $l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $l.Start()
  try{$script:port=$l.LocalEndpoint.Port}finally{$l.Stop()}
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$script:port --remote-debugging-address=127.0.0.1"
  $p=Start-Process -FilePath $exe -WorkingDirectory $AppRoot -PassThru
  $visible=Wait-ExactApp $exe $ExeSha256 0 90000
  if($p.Id -ne $visible.Id -or $p.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Actual portable app did not own expected window/session'}
  return $visible
}
function Invoke-ActualUi([string]$Mode,[string]$Output,[string]$Prior=''){
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe
  $psi.UseShellExecute=$false
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$script:port,$Mode,$FixtureManifest,$Output)){ $psi.ArgumentList.Add($arg) }
  if($Prior){$psi.ArgumentList.Add($Prior)}
  $p=[Diagnostics.Process]::Start($psi)
  $out=$p.StandardOutput.ReadToEndAsync()
  $err=$p.StandardError.ReadToEndAsync()
  try{
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $hostObserved=$false
    while(!$p.WaitForExit(250)){
      if(!$hostObserved -and $Mode -cin @('first','resume') -and (Test-Path -LiteralPath "$Output.page-ready" -PathType Leaf)){
        $actual=@(Assert-NoLegacyRuntime $app -RequireState)
        if(@($actual|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count -ne 1){throw 'Expected exactly one actual owned extension JVM during chapter read'}
        [IO.File]::WriteAllText("$Output.host-verified",'verified')
        $hostObserved=$true
      }
      if($clock.ElapsedMilliseconds -gt 8*60*1000){throw 'Actual UI acceptance timed out'}
    }
    if($p.ExitCode -eq 0 -and $Mode -cin @('first','resume') -and !$hostObserved){throw 'Actual chapter host lifecycle witness absent'}
    if($out.Wait(1000)){Write-Host $out.Result}
    if($p.ExitCode -ne 0){throw ('Actual UI failed: '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
    if(!(Test-Path -LiteralPath $Output -PathType Leaf)){throw 'Actual UI witness file absent'}
    return Get-Content -LiteralPath $Output -Raw | ConvertFrom-Json
  }finally{$p.Dispose()}
}
try{
  if(Test-Path -LiteralPath (Join-Path $data 'reading/database.mv.db')){throw 'Expected fresh test profile without legacy data'}
  $firstOutput=Join-Path $Evidence 'first.json'
  $resumeOutput=Join-Path $Evidence 'resume.json'
  $app=Start-Actual
  $firstPID=$app.Id
  $firstStarted=$app.StartTime
  $home=Invoke-ActualUi 'home-first' (Join-Path $Evidence 'home-first.json')
  $localTree=@(Assert-HomeLocal $app)
  $report.iterations+=@(@{phase='home-first';pid=$firstPID;actual_ui=$home;processes=$localTree})
  $first=Invoke-ActualUi 'first' $firstOutput
  $tree=Assert-NoLegacyRuntime $app -RequireState
  $report.iterations+=@(@{phase='first';pid=$firstPID;actual_ui=$first;processes=$tree})
  if(!$first.phases.cover_verified){throw 'Source cover not proven'}
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  # Reopen the exact unchanged candidate after a real process exit.
  Assert-Hash $exe $ExeSha256
  $app=Start-Actual
  if($app.Id -eq $firstPID -or $app.StartTime -le $firstStarted){throw 'Reopen did not create an independent process'}
  $home=Invoke-ActualUi 'home-restart' (Join-Path $Evidence 'home-restart.json')
  $localTree=@(Assert-HomeLocal $app)
  $report.iterations+=@(@{phase='home-restart';pid=$app.Id;actual_ui=$home;processes=$localTree})
  $resume=Invoke-ActualUi 'resume' $resumeOutput $firstOutput
  if($resume.chapter_id -cne $first.chapter_id -or $resume.phases.restarted_partial.index -ne 1 -or $resume.phases.restarted_partial.sha256 -cne $first.phases.partial.sha256){throw 'Native resume identity or decoded bytes changed after restart'}
  $tree=Assert-NoLegacyRuntime $app -RequireState
  $report.iterations+=@(@{phase='restarted';pid=$app.Id;actual_ui=$resume;processes=$tree})
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $report.result='passed'
  Write-Host 'PASS actual native Reader catalogue, detail, library, distinct page bytes, partial progress, real process restart and exact Home resume.'
}catch{
  $report.result='failed'
  $report.error=$_.Exception.Message
  throw
}finally{
  if($app -and !$app.HasExited){Close-ExactApp $app $exe}
  Remove-Item Env:TSUGI_NATIVE_READER_FIXTURE_PROFILE,Env:TSUGI_NATIVE_READER_FIXTURE_BUNDLE -ErrorAction SilentlyContinue
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'actual-reader.json') -Encoding utf8
}
