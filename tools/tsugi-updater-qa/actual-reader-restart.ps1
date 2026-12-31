# Actual Windows native Reader entry point acceptance. Run only inside the
# already-established, disposable standard-account worker. No registry/profile
# migration, fixture activation or production installer occurs here.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Setup,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$SetupSha256,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ExeSha256,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$CandidateCommit,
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

$Setup=Under $Setup $workerTemp
$NodeExe=Under $NodeExe $lab
$CommonScript=Under $CommonScript $lab
$Evidence=Under $Evidence $lab
if((Get-FileHash -LiteralPath $CommonScript -Algorithm SHA256).Hash.ToLowerInvariant() -cne $CommonSha256){throw 'Wrong pinned process utility'}
. $CommonScript
Assert-FreshAccount
Assert-Hash $Setup $SetupSha256
foreach($name in @('TSUGI_NATIVE_READER_FIXTURE_PROFILE','TSUGI_NATIVE_READER_FIXTURE_BUNDLE')){if(Test-Path ('Env:'+$name)){throw 'Unexpected fixture activation in genuine production route'}}
$install=Join-Path $workerTemp 'installed'
$null=Install-Verified $Setup $SetupSha256 $install
Assert-Registration $install '1.1.13'
$launcher=Join-Path $install 'TsugiLauncher.exe'
$exe=Join-Path $install 'current/Tsugi.exe'
Assert-Hash $exe $ExeSha256
if(!(Test-Path -LiteralPath $launcher -PathType Leaf)){throw 'Stable installed launcher absent'}
$data=Join-Path $env:LOCALAPPDATA 'TSUGI'
$legacy=Join-Path $data 'reading'
$sentinel=Join-Path $legacy 'authored-old-reader-sentinel.dat'
if(Test-Path -LiteralPath $legacy){throw 'Expected fresh test profile'}
New-Item -ItemType Directory -Path $legacy | Out-Null
[IO.File]::WriteAllBytes($sentinel,[Text.Encoding]::UTF8.GetBytes('TSUGI authored legacy preservation witness for installed Web Sources'))
$sentinelSha=File-Sha $sentinel
function Assert-Legacy {
  Assert-Hash $sentinel $sentinelSha
  $items=@(Get-ChildItem -LiteralPath $legacy -Force -Recurse)
  if($items.Count -ne 1 -or $items[0].FullName -cne $sentinel){throw 'Legacy reading profile changed'}
}
function Assert-NoJava([Diagnostics.Process]$App){
  $App.Refresh()
  if($App.HasExited){throw 'Actual installed Reader app disappeared'}
  $rows=@(Get-CimInstance Win32_Process -Filter "SessionId=$($App.SessionId)" -Property ProcessId,ParentProcessId,Name,CommandLine,CreationDate)
  $desc=[Collections.Generic.HashSet[int]]::new()
  $null=$desc.Add($App.Id)
  do {
    $changed=$false
    foreach($row in $rows) {
      if($desc.Contains([int]$row.ParentProcessId) -and $row.CreationDate -ge $App.StartTime.AddSeconds(-1) -and $desc.Add([int]$row.ProcessId)){$changed=$true}
    }
  }while($changed)
  $actual=@($rows|Where-Object {$desc.Contains([int]$_.ProcessId)})
  if(@($actual|Where-Object {$_.Name -match '^(?i:javaw?\.exe)$' -or $_.CommandLine -match '(?i)Suwayomi-Server\.jar|suwayomi\.tachidesk'}).Count){throw 'Independent Web Sources woke a Java or legacy Reader process'}
  if(@($actual|Where-Object {$_.Name -ieq 'msedgewebview2.exe'}).Count -lt 1){throw 'Actual Windows app WebView2 absent'}
  Assert-Legacy
  return @($actual|ForEach-Object {@{pid=[int]$_.ProcessId;name=$_.Name}})
}
$certFile=Join-Path $workerTemp 'fixture-cert.pem'
$keyFile=Join-Path $workerTemp 'fixture-private-key.pem'
$log=Join-Path $workerTemp 'fixture-https-requests.jsonl'
$ready=Join-Path $workerTemp 'fixture-tls-ready.json'
# Ephemeral certificate; no import to Windows trust store. The elevated
# parent scoped one authored fixture hostname to loopback and restores it.
$rsa=[Security.Cryptography.RSA]::Create(2048)
try{
  $request=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=fixture.example.com',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $san.AddDnsName('fixture.example.com')
  $request.CertificateExtensions.Add($san.Build())
  $cert=$request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5),[DateTimeOffset]::UtcNow.AddHours(1))
  try{
    [IO.File]::WriteAllText($certFile,$cert.ExportCertificatePem())
    [IO.File]::WriteAllText($keyFile,$rsa.ExportPkcs8PrivateKeyPem())
    $spki=[Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData($rsa.ExportSubjectPublicKeyInfo()))
  }finally{$cert.Dispose()}
}finally{$rsa.Dispose()}
$server=$null;$app=$null;$fixtureProcess=$null
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$resolver=@([Net.Dns]::GetHostAddresses('fixture.example.com')|ForEach-Object {$_.ToString()})
if($resolver.Count -ne 1 -or $resolver[0] -cne '127.0.0.1'){throw 'Ordinary worker did not resolve solely to private loopback'}
$report=[ordered]@{native_fixture_resolver=$resolver;result='pending';installed=$true;real_standard_account=$true;package_commit=$CandidateCommit;exe_sha256=$ExeSha256;setup_sha256=$SetupSha256;legacy_sentinel_sha256=$sentinelSha}
try{
  $serverStart=[Diagnostics.ProcessStartInfo]::new()
  $serverStart.FileName=$NodeExe;$serverStart.UseShellExecute=$false
  foreach($arg in @((Join-Path $PSScriptRoot 'web-sources-fixture.mjs'),$certFile,$keyFile,$log,$ready)){$serverStart.ArgumentList.Add($arg)}
  $server=[Diagnostics.Process]::Start($serverStart)
  $clock=[Diagnostics.Stopwatch]::StartNew()
  while(!(Test-Path -LiteralPath $ready)){
    if($server.HasExited -or $clock.ElapsedMilliseconds -gt 15000){throw 'Authored loopback HTTPS fixture did not bind port443'}
    Start-Sleep -Milliseconds 100
  }
  $tls=Get-Content -LiteralPath $ready -Raw|ConvertFrom-Json
  if($tls.host -cne '127.0.0.1' -or $tls.port -ne 443 -or $tls.spki -cne $spki){throw 'Fixture TLS identity mismatch'}
  $l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $l.Start()
  try{$port=$l.LocalEndpoint.Port}finally{$l.Stop()}
  # Only this disposable child inherits these arguments. Map exactly one
  # RFC-reserved fixture hostname to loopback, deny other browser DNS and
  # allow exactly one ephemeral fixture certificate SPKI. No broad TLS bypass.
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port={0} --remote-debugging-address=127.0.0.1 --host-resolver-rules="MAP fixture.example.com 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE aiostreams.localhost" --ignore-certificate-errors-spki-list={1} --no-proxy-server' -f $port,$spki
  $null=Start-Process -FilePath $launcher -WorkingDirectory $install -PassThru
  $app=Wait-ExactApp $exe $ExeSha256 0 90000
  if($app.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Actual app not on worker desktop'}
  $report.initial_processes=@(Assert-NoJava $app)
  $uiFile=Join-Path $Evidence 'actual-web-sources.json'
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe;$psi.UseShellExecute=$false;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$port,$log,$uiFile,[string]$app.Id,(Join-Path $PSScriptRoot 'capture-consent.ps1'),(Get-Command pwsh).Source)){$psi.ArgumentList.Add($arg)}
  $fixtureProcess=[Diagnostics.Process]::Start($psi)
  $out=$fixtureProcess.StandardOutput.ReadToEndAsync();$err=$fixtureProcess.StandardError.ReadToEndAsync()
  $elapsed=[Diagnostics.Stopwatch]::StartNew()
  while(!$fixtureProcess.WaitForExit(1000)){
    $null=Assert-NoJava $app
    if($server.HasExited -or $elapsed.ElapsedMilliseconds -gt 8*60*1000){throw 'Actual Web Sources fixture timed out'}
  }
  if($out.Wait(1000)){Write-Host $out.Result}
  if($fixtureProcess.ExitCode -ne 0){throw ('Actual Web Sources failed: '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
  $report.actual_ui=Get-Content -LiteralPath $uiFile -Raw|ConvertFrom-Json
  $report.final_processes=@(Assert-NoJava $app)
  $profiles=Join-Path $data 'web-source-profiles'
  $dirs=@(Get-ChildItem -LiteralPath $profiles -Directory -Force)
  if($dirs.Count -ne 1 -or $dirs[0].Name -cnotmatch '^[0-9a-f]{64}$' -or ($dirs[0].Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Actual isolated website profile missing or unexpected'}
  $report.isolated_website_profile_count=$dirs.Count
  Close-ExactApp $app $exe;$app.Dispose();$app=$null
  Assert-Legacy
  Assert-Hash $exe $ExeSha256
  $report.result='passed'
  Write-Host 'PASS actual installed independent Web Sources open/capture/review/select/save/cancel/close using authored same-origin HTTPS; no legacy Reader or Java.'
}catch{$report.result='failed';$report.error=$_.Exception.Message;throw}
finally{
  if($fixtureProcess -and !$fixtureProcess.HasExited){$fixtureProcess.Kill()}
  if($app -and !$app.HasExited){Close-ExactApp $app $exe}
  if($server -and !$server.HasExited){$server.Kill()}
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  if(Test-Path -LiteralPath $log){Copy-Item -LiteralPath $log -Destination (Join-Path $Evidence 'authored-https-requests.jsonl')}
  $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'installed-web-source-result.json') -Encoding utf8
}
