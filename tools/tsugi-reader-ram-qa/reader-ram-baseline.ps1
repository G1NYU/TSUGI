[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('benchmark')][string]$Mode,
  [Parameter(Mandatory)][string]$OldInstaller,
  [Parameter(Mandatory)][string]$OldZip,
  [Parameter(Mandatory)][string]$NodeExe,
  [Parameter(Mandatory)][string]$Evidence
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'versioned-acceptance-common.ps1')
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Real Reader benchmark requires ordinary user'}
Assert-FreshAccount
$setupSha='93939388ae71c6f7d071e4d176b858d181ca7f9e53ee55823db52d8f2b4af344'
$zipSha='1de20ea467a28428e3a9dc9422701f770a2861a2398d7aa1db381c10dee6f08d'
$A=Get-ZipWitness (Resolve-Path -LiteralPath $OldZip).Path $zipSha '8b79133b7e371519ff51ea87fbfff5c75145109b' '1.1.10'
Assert-Hash $OldInstaller $setupSha
$lab=Join-Path $env:RUNNER_TEMP ('reader-ram-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $lab | Out-Null
$root=Join-Path $lab 'TSUGI'
$launcher=Join-Path $root 'TsugiLauncher.exe'
$exe=Join-Path $root 'current/Tsugi.exe'
$data=Join-Path $env:LOCALAPPDATA 'TSUGI'
$java=Join-Path $data 'read-tools/jre/bin/java.exe'
$jar=Join-Path $data 'read-tools/bin/Suwayomi-Server.jar'
$key=Join-Path $data 'reading/.tsugi-read.key'
$report=[ordered]@{result='pending';error=$null;source_list=$null;runtime_disk_bytes=$null;commit=$A.Commit;version=$A.Version;setup_sha256=$setupSha;zip_sha256=$zipSha;timings=[ordered]@{};samples=@();summary=@();fixture='fresh disposable standard account; no installed third-party extensions or protected content';metrics='WorkingSet64 summed (shared pages may double-count); PrivateMemorySize64 summed (private committed bytes, not RSS)'}
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
function Stamp { [Diagnostics.Stopwatch]::GetTimestamp() }
function Ms([long]$Start,[long]$End=(Stamp)) { [Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($Start,$End).TotalMilliseconds,1) }
function Start-Ui([string]$Action,[string]$Name){
  $file=Join-Path $Evidence "ui-$Name.json"
  $p=[Diagnostics.ProcessStartInfo]::new()
  $p.FileName=$NodeExe;$p.WorkingDirectory=$PSScriptRoot;$p.UseShellExecute=$false;$p.CreateNoWindow=$true
  $p.RedirectStandardOutput=$true;$p.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'reader-ram-webview.mjs'),[string]$script:port,$Action,$file)){$p.ArgumentList.Add($arg)}
  $child=[Diagnostics.Process]::Start($p)
  return [pscustomobject]@{Process=$child;Out=$child.StandardOutput.ReadToEndAsync();Err=$child.StandardError.ReadToEndAsync();Evidence=$file}
}
function Await-Ui($Ui){
  if(-not $Ui.Process.WaitForExit(180000)){throw 'Real UI did not finish in bound'}
  if($Ui.Out.Wait(1000)){$Ui.Out.Result | Write-Host}
  if($Ui.Process.ExitCode -ne 0){$message=if($Ui.Err.Wait(1000)){$Ui.Err.Result}else{'No stderr'};throw "Real UI failed: $message"}
  $Ui.Process.Dispose()
  return Get-Content -LiteralPath $Ui.Evidence -Raw | ConvertFrom-Json
}
function Start-Actual([string]$Name){
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $listener.Start();$script:port=$listener.LocalEndpoint.Port;$listener.Stop()
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$script:port --remote-debugging-address=127.0.0.1"
  $t=Stamp
  $stable=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
  $app=Wait-ExactApp $exe $A.Files['current/Tsugi.exe']
  $visible=Ms $t $app.TsugiObservedAt
  if(-not $stable.WaitForExit(45000) -or $stable.ExitCode -ne 0){throw 'Exact stable launcher renderer-ready handshake failed'}
  $report.timings["$Name-visible-ms"]=$visible
  $report.timings["$Name-launcher-ready-ms"]=Ms $t
  Write-Host "READER_RAM_START $Name visible_ms=$visible ready_ms=$($report.timings["$Name-launcher-ready-ms"]) pid=$($app.Id)"
  $stable.Dispose()
  $null=$app.Handle
  return [pscustomobject]@{App=$app;Start=$t}
}
function Process-Tree($App){
  $App.Refresh()
  if($App.HasExited -or -not (Same-Path $App.Path $exe)){throw 'Actual exact app absent during measurement'}
  $rows=@(Get-CimInstance Win32_Process -Filter "SessionId=$($App.SessionId)" -Property ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate)
  $set=[Collections.Generic.HashSet[int]]::new()
  $null=$set.Add($App.Id)
  do {
    $changed=$false
    foreach($row in $rows){if($set.Contains([int]$row.ParentProcessId) -and $row.CreationDate -ge $App.StartTime.AddSeconds(-1) -and $set.Add([int]$row.ProcessId)){$changed=$true}}
  }while($changed)
  return @($rows|Where-Object {$set.Contains([int]$_.ProcessId)})
}
function Sample($App,[string]$Phase,[long]$PhaseStart){
  $groups=[ordered]@{native=@{count=0;ws=[long]0;private=[long]0};webview=@{count=0;ws=[long]0;private=[long]0};java=@{count=0;ws=[long]0;private=[long]0};other=@{count=0;ws=[long]0;private=[long]0}}
  $witness=@()
  foreach($row in (Process-Tree $App)){
    $p=Get-Process -Id $row.ProcessId -ErrorAction SilentlyContinue
    if(-not $p){continue}
    $name=$row.Name
    $group=if($p.Id -eq $App.Id){'native'}elseif($name -ieq 'msedgewebview2.exe'){'webview'}elseif($name -ieq 'java.exe' -or $name -ieq 'javaw.exe'){
      if(-not $row.ExecutablePath -or -not (Same-Path $row.ExecutablePath $java)){throw 'Unexpected Java child; refusing attribution'}
      'java'
    }else{'other'}
    $p.Refresh();if($p.HasExited){continue}
    $groups[$group]['count']++
    $groups[$group]['ws']+=[long]$p.WorkingSet64
    $groups[$group]['private']+=[long]$p.PrivateMemorySize64
    $witness+=@([ordered]@{pid=$p.Id;name=$name;category=$group;ws=[long]$p.WorkingSet64;private=[long]$p.PrivateMemorySize64})
    $p.Dispose()
  }
  $sample=[ordered]@{phase=$Phase;elapsed_ms=Ms $PhaseStart;categories=$groups;processes=$witness}
  $report.samples+=@($sample)
  if($groups.native.count -ne 1 -or $groups.webview.count -lt 1){throw 'Native/WebView process tree incomplete'}
  Write-Host "READER_RAM_SAMPLE $Phase elapsed_ms=$($sample.elapsed_ms) native_ws=$($groups.native.ws) native_private=$($groups.native.private) webview_count=$($groups.webview.count) webview_ws=$($groups.webview.ws) webview_private=$($groups.webview.private) java_count=$($groups.java.count) java_ws=$($groups.java.ws) java_private=$($groups.java.private) other_count=$($groups.other.count) other_ws=$($groups.other.ws) other_private=$($groups.other.private)"
  return $sample
}
function Measure-Idle($App,[string]$Phase,[bool]$ExpectJava){
  $t=Stamp
  foreach($seconds in @(0,10,20,30,40,50,60)){
    $remain=$seconds*1000-(Ms $t)
    if($remain -gt 0){Start-Sleep -Milliseconds ([int]$remain)}
    $s=Sample $App $Phase $t
    if($ExpectJava -and $s.categories.java.count -ne 1){throw "Expected exactly one actual Reader JVM idle during $Phase"}
    if(-not $ExpectJava -and $s.categories.java.count -ne 0){throw "Unexpected Reader Java process during $Phase"}
  }
}
function Await-Java($Actual){
  $app=$Actual.App
  $clock=[Diagnostics.Stopwatch]::StartNew()
  $spawn=$null
  $handler=[Net.Http.HttpClientHandler]::new()
  $handler.UseProxy=$false;$handler.AllowAutoRedirect=$false;$handler.UseCookies=$false
  $client=[Net.Http.HttpClient]::new($handler);$client.Timeout=[TimeSpan]::FromSeconds(2)
  try {
    do {
      $j=@(Process-Tree $app|Where-Object {$_.ExecutablePath -and (Same-Path $_.ExecutablePath $java)})
      if($j.Count -gt 1){throw 'Multiple exact JVM processes'}
      if($j.Count -eq 1){
        if($null -eq $spawn){$spawn=Ms $Actual.Start; $report.timings['prepared-home-first-java-observed-ms']=$spawn}
        $ports=@(Get-NetTCPConnection -OwningProcess $j[0].ProcessId -State Listen -ErrorAction SilentlyContinue)
        if(@($ports|Where-Object {$_.LocalAddress -notin @('127.0.0.1','::1')}).Count -gt 0){throw 'Reader JVM listener not exclusively loopback'}
        $v4=@($ports|Where-Object {$_.LocalAddress -eq '127.0.0.1'})
        if($v4.Count -eq 1 -and (Test-Path -LiteralPath $key -PathType Leaf)){
          # Only the disposable isolated benchmark account's short-lived
          # capability is read; never log it or include it in evidence.
          $password=[IO.File]::ReadAllText($key)
          if($password -notmatch '^[0-9a-f]{64}$'){throw 'Invalid disposable Reader key'}
          $req=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Post,"http://127.0.0.1:$($v4[0].LocalPort)/api/graphql")
          try {
            $auth=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("tsugi-read:$password"))
            $req.Headers.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Basic',$auth)
            $req.Content=[Net.Http.StringContent]::new('{"query":"query ReaderRamProbe { aboutServer { version } sources(first: 1) { nodes { id } } }"}',[Text.Encoding]::UTF8,'application/json')
            try {
              $res=$client.SendAsync($req).GetAwaiter().GetResult()
              try {
                if([int]$res.StatusCode -eq 200){
                  $json=$res.Content.ReadAsStringAsync().GetAwaiter().GetResult()|ConvertFrom-Json -AsHashtable
                  if(-not $json['errors'] -and $json['data']['aboutServer']['version'] -ceq 'v2.4.2373'){
                    $report.timings['prepared-home-java-authenticated-ready-ms']=Ms $Actual.Start
                    $report.timings['java-observed-to-authenticated-ready-ms']=[Math]::Round($report.timings['prepared-home-java-authenticated-ready-ms']-$spawn,1)
                    Write-Host "READER_RAM_JAVA_READY version=v2.4.2373 pid=$($j[0].ProcessId) launch_to_ready_ms=$($report.timings['prepared-home-java-authenticated-ready-ms']) observed_java_to_ready_ms=$($report.timings['java-observed-to-authenticated-ready-ms'])"
                    return
                  }
                }
              }finally{$res.Dispose()}
            }catch{# startup may not yet accept query; no raw failure details or credentials
            }
          }finally{$req.Dispose();$password=$null;$auth=$null}
        }
      }
      Start-Sleep -Milliseconds 250
    }while($clock.ElapsedMilliseconds -lt 100000)
    throw 'Actual prepared Home did not bring exact pinned JVM to authenticated readiness'
  }finally{$client.Dispose()}
}
function Close-Actual($Actual){
  Close-ExactApp $Actual.App $exe
  $deadline=[DateTime]::UtcNow.AddSeconds(25)
  do{
    $j=@(Get-Process -Name 'java','javaw' -ErrorAction SilentlyContinue | Where-Object {$_.Path -and (Same-Path $_.Path $java)})
    if(!$j.Count){return}
    Start-Sleep -Milliseconds 200
  }while([DateTime]::UtcNow -lt $deadline)
  throw 'Exact Reader JVM still alive after app graceful shutdown'
}
try{
  Remove-Item Env:GH_TOKEN,Env:GITHUB_TOKEN -ErrorAction SilentlyContinue
  $null=Install-Verified $OldInstaller $setupSha $root
  Assert-Payload $root $A
  Assert-Registration $root $A.Version
  Assert-Hash $launcher $A.Files['current/Tsugi.exe']
  if(Test-Path -LiteralPath (Join-Path $data 'read-tools')){throw 'Reader runtime must be absent on genuinely fresh installed profile'}
  $first=Start-Actual 'first-onboarding'
  $null=Await-Ui (Start-Ui 'onboard' 'onboard')
  Close-Actual $first
  # The independent initial 60-second unprepared Home benchmark already passed.
  # This follow-up concentrates on same-run prepared Home, Browse and leaving Reader.
  $t=Stamp
  $prep=Start-Process -FilePath $exe -ArgumentList '--prepare-reading' -WorkingDirectory (Split-Path -Parent $exe) -PassThru
  if(-not $prep.WaitForExit(1080000) -or $prep.ExitCode -ne 0){throw 'Exact normal package native preparation failed'}
  $report.timings['read-tools-prepare-ms']=Ms $t
  Assert-Hash $jar 'dd05d523cc785b7acf90c9feac0bc84c53d5fb3af5ab2a33653646e2076e5217'
  if(-not (Test-Path -LiteralPath $java -PathType Leaf)){throw 'Prepared exact normal package JRE missing'}
  $report.runtime_disk_bytes=(Get-ChildItem -LiteralPath (Join-Path $data 'read-tools') -File -Recurse|Measure-Object -Property Length -Sum).Sum
  Write-Host "READER_RAM_PREPARED exact_jvm_disk_bytes=$($report.runtime_disk_bytes) elapsed_ms=$($report.timings['read-tools-prepare-ms'])"
  $warm=Start-Actual 'prepared-home'
  $null=Await-Ui (Start-Ui 'home' 'prepared-home')
  Await-Java $warm
  Measure-Idle $warm.App 'home-runtime-ready' $true
  $sources=Await-Ui (Start-Ui 'browse' 'reader-browse')
  $report.timings['browse-installed-sources-ui-ms']=$sources.elapsed_ms
  $report.source_list=$sources.source_list
  Measure-Idle $warm.App 'reader-browse-idle' $true
  $null=Await-Ui (Start-Ui 'return-home' 'after-reader-home')
  Measure-Idle $warm.App 'home-after-reader' $true
  Close-Actual $warm
  Write-Host 'PASS actual exact Reader Java exited after ordinary application close'
  Remove-VerifiedInstall $root
  $report.result='passed'
}catch{$report.result='failed';$report.error=$_.Exception.Message;throw}
finally{
  foreach($phase in @($report.samples|ForEach-Object {$_.phase}|Sort-Object -Unique)){
    $rows=@($report.samples|Where-Object {$_.phase -ceq $phase -and $_.elapsed_ms -ge 29000})
    if($rows.Count -eq 0){continue}
    $med=[ordered]@{phase=$phase;samples=$rows.Count;groups=[ordered]@{}}
    foreach($cat in @('native','webview','java','other')){
      $summary=[ordered]@{}
      foreach($metric in @('count','ws','private')){
        $values=@($rows|ForEach-Object {$_['categories'][$cat][$metric]}|Sort-Object)
        $summary[$metric]=if($values.Count%2){$values[[int][Math]::Floor($values.Count/2)]}else{($values[$values.Count/2-1]+$values[$values.Count/2])/2}
      }
      $med.groups[$cat]=$summary
    }
    $report.summary+=@($med)
    Write-Host ("READER_RAM_MEDIAN "+($med|ConvertTo-Json -Compress -Depth 6))
  }
  $report|ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $Evidence 'reader-ram-baseline.json') -Encoding utf8
}
