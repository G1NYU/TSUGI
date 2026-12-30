[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('benchmark','seed-only')][string]$Mode,
  [Parameter(Mandatory)][string]$OldInstaller,
  [Parameter(Mandatory)][string]$OldZip,
  [Parameter(Mandatory)][string]$NodeExe,
  [string]$OverlayZip,
  [string]$OverlaySha,
  [string]$CandidateCommit,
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
$readRoot=Join-Path $data 'reading'
$cacheFile=Join-Path $readRoot '.tsugi-home-history-v1.json'
$dbFile=Join-Path $readRoot 'database.mv.db'
$script:actualExeHash=$A.Files['current/Tsugi.exe']
$report=[ordered]@{result='pending';error=$null;source_list=$null;runtime_disk_bytes=$null;commit=$A.Commit;version=$A.Version;setup_sha256=$setupSha;zip_sha256=$zipSha;timings=[ordered]@{};samples=@();summary=@();candidate_commit=$CandidateCommit;overlay_sha256=$OverlaySha;fixture='private exact candidate overlay of official public install; original local 3-page source fixture only; no third-party content';metrics='WorkingSet64 summed (shared pages may double-count); PrivateMemorySize64 summed (private committed bytes, not RSS)'}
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
  $app=Wait-ExactApp $exe $script:actualExeHash
  $visible=Ms $t $app.TsugiObservedAt
  if(-not $stable.WaitForExit(45000) -or $stable.ExitCode -ne 0){throw 'Exact stable launcher renderer-ready handshake failed'}
  $report.timings["$Name-visible-ms"]=$visible
  $report.timings["$Name-launcher-ready-ms"]=Ms $t
  Write-Host "READER_RAM_START $Name visible_ms=$visible ready_ms=$($report.timings["$Name-launcher-ready-ms"]) pid=$($app.Id)"
  $stable.Dispose()
  $null=$app.Handle
  return [pscustomobject]@{App=$app;Start=$t;Name=$Name}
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
function Await-Java($Actual,[long]$RequestStart=($Actual.Start)){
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
        if($null -eq $spawn){$spawn=Ms $RequestStart; $report.timings["$($Actual.Name)-first-java-observed-ms"]=$spawn}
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
                    $report.timings["$($Actual.Name)-java-authenticated-ready-ms"]=Ms $RequestStart
                    $report.timings["$($Actual.Name)-observed-java-to-authenticated-ready-ms"]=[Math]::Round($report.timings["$($Actual.Name)-java-authenticated-ready-ms"]-$spawn,1)
                    Write-Host "READER_RAM_JAVA_READY phase=$($Actual.Name) version=v2.4.2373 pid=$($j[0].ProcessId) request_to_ready_ms=$($report.timings["$($Actual.Name)-java-authenticated-ready-ms"]) observed_java_to_ready_ms=$($report.timings["$($Actual.Name)-observed-java-to-authenticated-ready-ms"])"
                    return [pscustomobject]@{Pid=[int]$j[0].ProcessId;Port=[int]$v4[0].LocalPort}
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

$overlay=Join-Path $lab 'candidate-overlay'
$original=Join-Path $lab 'original-runtime'
function Assert-Overlay {
  Assert-Hash $OverlayZip $OverlaySha
  Expand-Archive -LiteralPath $OverlayZip -DestinationPath $overlay
  $manifest=Get-Content -LiteralPath (Join-Path $overlay 'OVERLAY.json') -Raw | ConvertFrom-Json -AsHashtable
  if($manifest['source_commit'] -cne $CandidateCommit -or $manifest['format'] -ne 1 -or $manifest['private_overlay_only'] -ne $true){throw 'Wrong immutable candidate overlay provenance'}
  $files=@(Get-ChildItem -LiteralPath $overlay -Recurse -File | Where-Object {$_.FullName -cne (Join-Path $overlay 'OVERLAY.json')})
  if($files.Count -ne $manifest['files'].Count){throw 'Overlay inventory count mismatch'}
  foreach($file in $files){
    $rel=[IO.Path]::GetRelativePath($overlay,$file.FullName).Replace('\','/')
    if(-not $manifest['files'].Contains($rel) -or $rel -notmatch '^(Tsugi\.exe|web/.+|SOURCE-PROOF\.json)$' -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Unexpected private overlay file $rel"}
    Assert-Hash $file.FullName $manifest['files'][$rel]
  }
  $script:overlayManifest=$manifest
  $report['candidate_exe_sha256']=$manifest['files']['Tsugi.exe']
  $report['candidate_renderer_file_count']=@($files|Where-Object {$_.FullName.StartsWith((Join-Path $overlay 'web')+'\',[StringComparison]::OrdinalIgnoreCase)}).Count
  if(-not (Test-Path -LiteralPath (Join-Path $overlay 'web/index.html') -PathType Leaf)){throw 'Candidate renderer index missing'}
}
function Apply-Overlay {
  if(Test-Path -LiteralPath $original){throw 'Overlay already applied'}
  Assert-Payload $root $A
  New-Item -ItemType Directory -Path $original | Out-Null
  Move-Item -LiteralPath $exe -Destination (Join-Path $original 'Tsugi.exe')
  Move-Item -LiteralPath (Join-Path $root 'current/web') -Destination (Join-Path $original 'web')
  Copy-Item -LiteralPath (Join-Path $overlay 'Tsugi.exe') -Destination $exe
  Copy-Item -LiteralPath (Join-Path $overlay 'web') -Destination (Join-Path $root 'current/web') -Recurse
  $script:actualExeHash=$script:overlayManifest['files']['Tsugi.exe']
  Assert-Hash $exe $script:actualExeHash
  foreach($rel in @($script:overlayManifest['files'].Keys|Where-Object {$_ -like 'web/*'})){
    Assert-Hash (Join-Path $root "current/$rel") $script:overlayManifest['files'][$rel]
  }
  Write-Host "PASS private source-bound candidate overlay $CandidateCommit, exact EXE and renderer; official launcher/other tools retained"
}
function Restore-Public {
  Assert-Hash $exe $script:actualExeHash
  Remove-Item -LiteralPath $exe
  Remove-Item -LiteralPath (Join-Path $root 'current/web') -Recurse
  Move-Item -LiteralPath (Join-Path $original 'Tsugi.exe') -Destination $exe
  Move-Item -LiteralPath (Join-Path $original 'web') -Destination (Join-Path $root 'current/web')
  Remove-Item -LiteralPath $original
  $script:actualExeHash=$A.Files['current/Tsugi.exe']
  Assert-Payload $root $A
}
function GraphQL([int]$JavaPid,[int]$Port,[string]$Document,[hashtable]$Variables,[string]$Field){
  $j=@(Get-Process -Id $JavaPid -ErrorAction Stop)
  if($j.Count -ne 1 -or -not (Same-Path $j[0].Path $java)){throw 'Disposable GraphQL requires exact pinned live JVM'}
  $listeners=@(Get-NetTCPConnection -OwningProcess $JavaPid -State Listen -ErrorAction Stop)
  if(@($listeners|Where-Object {$_.LocalAddress -notin @('127.0.0.1','::1')}).Count -or @($listeners|Where-Object {$_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq $Port}).Count -ne 1){throw 'Exact JVM is not loopback-only'}
  $secret=[IO.File]::ReadAllText($key)
  if($secret -notmatch '^[0-9a-f]{64}$'){throw 'Invalid disposable key'}
  $handler=[Net.Http.HttpClientHandler]::new()
  $handler.UseProxy=$false;$handler.AllowAutoRedirect=$false;$handler.UseCookies=$false
  $client=[Net.Http.HttpClient]::new($handler)
  $client.Timeout=[TimeSpan]::FromSeconds(30)
  try {
    $request=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Post,"http://127.0.0.1:$Port/api/graphql")
    try{
      $auth=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("tsugi-read:$secret"))
      $request.Headers.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Basic',$auth)
      $request.Content=[Net.Http.StringContent]::new((@{query=$Document;variables=$Variables}|ConvertTo-Json -Compress -Depth 10),[Text.Encoding]::UTF8,'application/json')
      $response=$client.SendAsync($request).GetAwaiter().GetResult()
      try{
        if([int]$response.StatusCode -ne 200){throw "Disposable GraphQL $Field HTTP rejected"}
        $body=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()|ConvertFrom-Json -AsHashtable
        if($body['errors'] -or !$body['data'].Contains($Field) -or $null -eq $body['data'][$Field]){throw "Disposable GraphQL $Field failed"}
        return $body['data'][$Field]
      }finally{$response.Dispose()}
    }finally{$request.Dispose();$secret=$null;$auth=$null}
  }finally{$client.Dispose()}
}
function Seed-OriginalLibrary($Witness) {
  $fixture=Join-Path $readRoot 'local/TSUGI Local QA/Chapter 01'
  if(Test-Path -LiteralPath $fixture){throw 'Disposable local fixture unexpectedly exists'}
  New-Item -ItemType Directory -Path $fixture -Force | Out-Null
  $png=[Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=')
  foreach($leaf in @('001.png','002.png','003.png')){[IO.File]::WriteAllBytes((Join-Path $fixture $leaf),$png)}
  [IO.File]::WriteAllBytes((Join-Path (Split-Path -Parent $fixture) 'cover.png'),$png)
  $catalog=GraphQL $Witness.Pid $Witness.Port 'mutation($input:FetchSourceMangaInput!){fetchSourceManga(input:$input){mangas{id sourceId title url}}}' @{input=@{source='0';page=1;type='SEARCH';query='TSUGI Local QA'}} 'fetchSourceManga'
  $manga=@($catalog['mangas']|Where-Object {$_['title'] -ceq 'TSUGI Local QA' -and [string]$_['sourceId'] -ceq '0'})
  if($manga.Count -ne 1){throw 'Genuine local source did not return exact original title'}
  $mid=[int]$manga[0]['id']
  $details=GraphQL $Witness.Pid $Witness.Port 'mutation($input:FetchMangaAndChaptersInput!){fetchMangaAndChapters(input:$input){manga{id title} chapters{id name mangaId pageCount isRead lastPageRead}}}' @{input=@{id=$mid;fetchManga=$true;fetchChapters=$true}} 'fetchMangaAndChapters'
  $chapters=@($details['chapters'])
  if($chapters.Count -ne 1 -or $chapters[0]['name'] -cne 'Chapter 01'){throw 'Exact original chapter absent'}
  $cid=[int]$chapters[0]['id']
  $library=GraphQL $Witness.Pid $Witness.Port 'mutation($input:UpdateMangaInput!){updateManga(input:$input){manga{id inLibrary}}}' @{input=@{id=$mid;patch=@{inLibrary=$true}}} 'updateManga'
  if(!$library['manga']['inLibrary']){throw 'Actual source local library add not confirmed'}
  $pages=GraphQL $Witness.Pid $Witness.Port 'mutation($input:FetchChapterPagesInput!){fetchChapterPages(input:$input){pages chapter{id pageCount lastPageRead isRead}}}' @{input=@{chapterId=$cid}} 'fetchChapterPages'
  if($pages['pages'].Count -ne 3 -or $pages['chapter']['pageCount'] -ne 3){throw 'Actual local chapter 3-page manifest mismatch'}
  $progress=GraphQL $Witness.Pid $Witness.Port 'mutation($input:UpdateChapterInput!){updateChapter(input:$input){chapter{id isRead lastPageRead}}}' @{input=@{id=$cid;patch=@{lastPageRead=1}}} 'updateChapter'
  if($progress['chapter']['id'] -ne $cid -or $progress['chapter']['lastPageRead'] -ne 1 -or $progress['chapter']['isRead'] -ne $false){throw 'Actual exact partial page not saved'}
  $history=GraphQL $Witness.Pid $Witness.Port 'query{chapters(filter:{lastReadAt:{greaterThan:"0"}},order:[{by:LAST_READ_AT,byType:DESC}],first:100){nodes{id name lastReadAt lastPageRead pageCount isRead manga{id title}}}}' @{} 'chapters'
  $rows=@($history['nodes']|Where-Object {$_['id'] -eq $cid -and $_['manga']['id'] -eq $mid})
  if($rows.Count -ne 1 -or $rows[0]['lastPageRead'] -ne 1 -or $rows[0]['pageCount'] -ne 3 -or $rows[0]['isRead'] -ne $false){throw 'Actual persisted partial local history not returned'}
  $report['fixture_identity']=[ordered]@{manga_id=$mid;chapter_id=$cid;page_zero_based=1;page_count=3;title='TSUGI Local QA';chapter='Chapter 01'}
  Write-Host "PASS real public pinned Reader local chapter $cid exact manga $mid partial page 2/3 persisted"
}
function Probe-Storage([string]$Label) {
  $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
  foreach($name in @('', '.tsugi-read.lock','.tsugi-read.key','database.mv.db','.tsugi-home-history-v1.json','extension-recovery/pending')){
    $path=if($name){Join-Path $readRoot $name}else{$readRoot}
    if(!(Test-Path -LiteralPath $path)){
      Write-Host "READER_RAM_STORAGE $Label name=$name present=false"
      continue
    }
    $item=Get-Item -LiteralPath $path -Force
    $acl=Get-Acl -LiteralPath $path
    $owner=$acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ceq $identity.User.Value
    $size=if($item.PSIsContainer){0}else{$item.Length}
    Write-Host "READER_RAM_STORAGE $Label name=$name present=true owner_is_current=$owner acl_protected=$($acl.AreAccessRulesProtected) size=$size reparse=$([bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint))"
  }
}
function Assert-ExactCache {
  if(!(Test-Path -LiteralPath $cacheFile -PathType Leaf)){throw 'No actual candidate durable history cache'}
  $c=Get-Content -LiteralPath $cacheFile -Raw | ConvertFrom-Json -AsHashtable
  $identity=$report['fixture_identity']
  if($c['version'] -ne 1 -or $c['database'] -cne (File-Sha $dbFile)){throw 'Candidate clean cache does not match exact closed DB bytes'}
  $rows=@($c['history']['nodes']|Where-Object {$_['id'] -eq $identity.chapter_id -and $_['manga']['id'] -eq $identity.manga_id})
  if($rows.Count -ne 1 -or $rows[0]['name'] -cne $identity.chapter -or $rows[0]['manga']['title'] -cne $identity.title -or $rows[0]['lastPageRead'] -ne 1 -or $rows[0]['pageCount'] -ne 3 -or $rows[0]['isRead'] -ne $false){throw 'Candidate cache lost exact chapter/page identity'}
  return File-Sha $cacheFile
}
function Watch-HomeCache($Actual,$Ui,[bool]$ExpectFallback){
  $seen=$false;$firstObserved=$null;$deadline=[DateTime]::UtcNow.AddSeconds(150)
  do{
    $j=@(Process-Tree $Actual.App | Where-Object {$_.ExecutablePath -and (Same-Path $_.ExecutablePath $java)})
    if($j.Count -gt 1){throw 'Multiple Reader JVMs during Home resume'}
    if($j.Count -eq 1){if(!$seen){$firstObserved=Ms $Actual.Start};$seen=$true;if(-not $ExpectFallback){throw 'Cached Home unexpectedly spawned heavyweight JVM'}}
    if($Ui.Process.HasExited -and $j.Count -eq 0 -and (Test-Path -LiteralPath $cacheFile -PathType Leaf)){break}
    Start-Sleep -Milliseconds 150
  }while([DateTime]::UtcNow -lt $deadline)
  $null=Await-Ui $Ui
  $hash=Assert-ExactCache
  if($ExpectFallback -and !$seen){throw 'First established profile fallback JVM not observed'}
  if(!$ExpectFallback -and $seen){throw 'Subsequent cache hit woke JVM'}
  $report.timings["$($Actual.Name)-cache-visible-ready-ms"]=Ms $Actual.Start
  $report.timings["$($Actual.Name)-first-java-observed-ms"]=$firstObserved
  Write-Host "PASS actual Home cache source exact, observed fallback JVM=$seen ready_ms=$($report.timings["$($Actual.Name)-cache-visible-ready-ms"])"
  return $hash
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
  if($Mode -ceq 'seed-only'){
    $old=Start-Actual 'legacy-public-home'
    $null=Await-Ui (Start-Ui 'home' 'legacy-public-home')
    $legacy=Await-Java $old
    Seed-OriginalLibrary $legacy
    Close-Actual $old
    if(Test-Path -LiteralPath $cacheFile){throw 'Legacy public binary unexpectedly produced candidate cache'}
    if(!(Test-Path -LiteralPath $dbFile -PathType Leaf)){throw 'Authentic persisted public Reader DB absent'}
    $report['legacy_database_sha256']=File-Sha $dbFile
    Write-Host 'PASS actual legacy source0 local reading progress and durable DB'
    Remove-VerifiedInstall $root
    $report.result='passed'
    return
  }

  Assert-Overlay
  # The independent exact same overlay already proved fresh clean Home JVM0,
  # explicit Browse starts and return Home retains active Reader. This rerun
  # isolates established-profile behavior without another three idle minutes.
  $old=Start-Actual 'legacy-public-home'
  $null=Await-Ui (Start-Ui 'home' 'legacy-public-home')
  $legacy=Await-Java $old
  Seed-OriginalLibrary $legacy
  Close-Actual $old
  if(Test-Path -LiteralPath $cacheFile){throw 'Legacy public binary unexpectedly produced candidate cache'}
  if(!(Test-Path -LiteralPath $dbFile -PathType Leaf)){throw 'Actual persisted public Reader DB absent'}
  $report['legacy_database_sha256']=File-Sha $dbFile
  Apply-Overlay
  $fallback=Start-Actual 'candidate-established-fallback'

  # Avoid the Up next button until the native Home history request has
  # settled; it is a separate actual UI exposure, not a synthetic bridge.
  $null=Await-Ui (Start-Ui 'home' 'candidate-established-fallback')
  $seen=$false;$jp=$null;$watch=Stamp
  do{
    $j=@(Process-Tree $fallback.App|Where-Object {$_.ExecutablePath -and (Same-Path $_.ExecutablePath $java)})
    if($j.Count -gt 1){throw 'Unexpected duplicate pinned JVM'}
    if($j.Count -eq 1){$seen=$true;$jp=[int]$j[0].ProcessId}
    $exists=Test-Path -LiteralPath $cacheFile -PathType Leaf
    Write-Host "READER_RAM_FALLBACK_PROBE elapsed_ms=$(Ms $watch) java_count=$($j.Count) java_pid=$jp cache=$exists"
    if($exists -and $j.Count -eq 0){break}
    Start-Sleep -Seconds 2
  }while((Ms $watch) -lt 25000)
  Probe-Storage 'before-ui'
  $report['first_home_fallback_observed_java']=$seen
  $report['first_home_fallback_cache_before_ui']=$exists
  if($j.Count -eq 1){
    $ports=@(Get-NetTCPConnection -OwningProcess $jp -State Listen | Where-Object {$_.LocalAddress -eq '127.0.0.1'})
    if($ports.Count -ne 1){throw 'Expected actual pinned loopback listener for fallback probe'}
    $status=GraphQL $jp $ports[0].LocalPort 'query{downloadStatus{state queue{state}}}' @{} 'downloadStatus'
    $update=GraphQL $jp $ports[0].LocalPort 'query{libraryUpdateStatus{jobsInfo{isRunning totalJobs finishedJobs skippedMangasCount}}}' @{} 'libraryUpdateStatus'
    $report['first_home_download_status']=$status
    $report['first_home_library_update_status']=$update
    Write-Host ("READER_RAM_FALLBACK_RETAINED_STATUS "+(@{download=$status;library=$update}|ConvertTo-Json -Compress -Depth 6))
  }
  $fallbackUi=Start-Ui 'home-resume' 'candidate-established-visible-row'
  $null=Await-Ui $fallbackUi
  $report['first_home_row_actual_visible']=$true
  $beforeCloseCache=Test-Path -LiteralPath $cacheFile -PathType Leaf
  $report['first_home_cache_before_close']=$beforeCloseCache
  if($beforeCloseCache){
    $firstCache=Assert-ExactCache
    Measure-Idle $fallback.App 'candidate-established-home-stopped' $false
  }
  # Even if the first fallback conservatively retained JVM, the true
  # application close must produce the exact clean idle projection.
  Close-Actual $fallback
  Probe-Storage 'after-close'
  $report['first_home_cache_after_close']=Test-Path -LiteralPath $cacheFile -PathType Leaf
  foreach($log in Get-ChildItem -LiteralPath (Join-Path $data 'logs') -File -ErrorAction SilentlyContinue){
    Get-Content -LiteralPath $log.FullName | Select-String -Pattern 'Automatic tracking store unavailable|Reading shutdown|Home reading history cache|reader.*runtime|reading section=' | ForEach-Object { Write-Host ("READER_RAM_APP_LOG "+$_.Line) }
  }
  $firstCache=Assert-ExactCache
  Write-Host "PASS exact cache persisted after actual Home app graceful close; cache before close=$beforeCloseCache"
  $next=Start-Actual 'candidate-cached-restart'
  $nextUi=Start-Ui 'home-resume' 'candidate-cached-restart'
  $secondCache=Watch-HomeCache $next $nextUi $false
  if($secondCache -cne $firstCache){throw 'Cache hit unexpectedly rewrote exact durable Home snapshot'}
  Measure-Idle $next.App 'candidate-cached-home-restart' $false
  $requestStart=Stamp
  $resumeUi=Start-Ui 'resume' 'candidate-exact-resume'
  $resumed=Await-Java $next $requestStart
  $ui=Await-Ui $resumeUi
  if($ui.index -ne 1 -or $ui.count -ne 3 -or $ui.chapter -cne 'Chapter 01'){throw 'Actual Reader resume UI did not restore exact page/chapter'}
  if(Test-Path -LiteralPath $cacheFile){throw 'Active candidate Reader did not invalidate clean cache'}
  $report['resume_actual_ui']=$ui
  $report['resume_actual_jvm_pid']=$resumed.Pid
  # The only local source and chapter are authored lab files. The real
  # Suwayomi job may finish before Home is shown; report that honestly.
  $update=GraphQL $resumed.Pid $resumed.Port 'mutation($input:UpdateLibraryInput!){updateLibrary(input:$input){updateStatus{jobsInfo{isRunning totalJobs finishedJobs skippedMangasCount}}}}' @{input=@{categories=$null}} 'updateLibrary'
  $report['background_update_start']=$update['updateStatus']['jobsInfo']
  $leaving=Start-Ui 'leave-reader-home' 'candidate-active-reader-return-home'
  $activeDuringReturn=$false
  $deadline=[DateTime]::UtcNow.AddSeconds(90)
  do{
    $j=@(Process-Tree $next.App | Where-Object {$_.ExecutablePath -and (Same-Path $_.ExecutablePath $java)})
    if($j.Count -ne 1 -or $j[0].ProcessId -ne $resumed.Pid){throw 'Explicit Reader JVM interrupted while leaving for Home'}
    $status=GraphQL $resumed.Pid $resumed.Port 'query{libraryUpdateStatus{jobsInfo{isRunning totalJobs finishedJobs skippedMangasCount}}}' @{} 'libraryUpdateStatus'
    if($status['jobsInfo']['isRunning']){$activeDuringReturn=$true}
    if($leaving.Process.HasExited -and !($status['jobsInfo']['isRunning'])){break}
    Start-Sleep -Milliseconds 100
  }while([DateTime]::UtcNow -lt $deadline)
  $null=Await-Ui $leaving
  $report['background_update_running_during_return']=$activeDuringReturn
  $report['background_update_end']=$status['jobsInfo']
  if($status['jobsInfo']['isRunning']){throw 'Local source background update remained active beyond test bound'}
  Write-Host "PASS exact same explicit Reader JVM across Home return/local update; actual active overlap=$activeDuringReturn"
  Measure-Idle $next.App 'candidate-established-explicit-after-home' $true
  Close-Actual $next
  Restore-Public
  Remove-VerifiedInstall $root
  if(!$beforeCloseCache){throw 'First idle established Home still needed app close to persist cache; retained exact independently verified cached restart and resume results'}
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
