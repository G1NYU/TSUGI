# Disposable standard-account worker. Parent owns root, copied Java firewall and cleanup.
param([Parameter(Mandatory)][string]$InputFile)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
# Failure-only receipt: fixed stage labels and numeric diagnostics, never exception
# text, paths, child output, account identifiers or credentials.
$script:qaStage='input';$script:qaChildExit=$null;$diagnosticRoot=$null
try {
if (!$IsWindows) {throw 'Windows QA worker only'}
$c=Get-Content -LiteralPath $InputFile -Raw | ConvertFrom-Json
$root=[IO.Path]::GetFullPath([string]$c.root)
if($c.schema -ne 1 -or (Split-Path -Leaf $root) -cnotmatch '^TSUGI-REDO-QA-[0-9a-f]{32}$' -or [IO.Path]::GetFullPath($InputFile) -ine (Join-Path $root 'input.json')){throw 'Wrong disposable root'}
$diagnosticRoot=$root
$script:qaStage='token'
$id=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($id)
if($id.User.Value -cne $c.sid -or $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or [Diagnostics.Process]::GetCurrentProcess().SessionId -ne $c.parentSession){throw 'Wrong standard worker token'}
$script:qaStage='profile';$script:qaChildExit=$null
$profileKey="HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($id.User.Value)"
$profileRecord=Get-ItemProperty -LiteralPath $profileKey
$profilePath=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$profileRecord.ProfileImagePath))
if(!(Test-Path -LiteralPath $profilePath -PathType Container) -or [IO.Path]::GetFullPath([Environment]::GetFolderPath('UserProfile')) -ine $profilePath -or !(Test-Path -LiteralPath "Registry::HKEY_USERS\$($id.User.Value)")) {throw 'Actual standard profile not loaded'}

$script:qaStage='environment';$script:qaChildExit=$null
$env:USERPROFILE=$profilePath;$env:USERNAME=($id.Name -split '\\')[-1]
$env:HOMEDRIVE=[IO.Path]::GetPathRoot($profilePath).TrimEnd('\');$env:HOMEPATH=$profilePath.Substring($env:HOMEDRIVE.Length)
$env:LOCALAPPDATA=Join-Path $profilePath 'AppData/Local';$env:APPDATA=Join-Path $profilePath 'AppData/Roaming'
$env:TEMP=Join-Path $root 'worker-temp';$env:TMP=$env:TEMP
$stage=Join-Path $root 'split';$evidence=Join-Path $root 'worker-evidence'
$java=Join-Path $root 'jre/bin/java.exe';$exe=Join-Path $root 'native-tests.exe'
$script:qaStage='immutable-hashes';$script:qaChildExit=$null
if((Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant() -cne $c.testSha256 -or (Get-FileHash -LiteralPath $java).Hash.ToLowerInvariant() -cne $c.javaSha256 -or (Get-FileHash -LiteralPath "$stage/stage-receipt.json").Hash.ToLowerInvariant() -cne $c.stageReceiptSha256){throw 'Exact worker inputs required'}
$script:qaStage='stage-identity';$script:qaChildExit=$null
$r=Get-Content -LiteralPath "$stage/stage-receipt.json" -Raw | ConvertFrom-Json
if($r.kind -cne 'QA-only-derived-host' -or $r.pack.platform -cne 'win32' -or $r.classpath.Count -ne 14 -or $r.pack.bundleSha256 -cne '835bfb9b72e2e898743efdacb797f80036821d986a569370eda18e9b7d148f10'){throw 'Exact detached Windows stage required'}
$script:qaStage='classpath';$script:qaChildExit=$null
$cp=@(foreach($row in $r.classpath){
  $path=(Resolve-Path -LiteralPath (Join-Path $stage $row.path)).Path
  if (!(Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -ne $row.bytes -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $row.sha256){throw 'Detached classpath identity changed'}
  $path
})
if($cp.Count -ne 14 -or @($cp|Select-Object -Unique).Count -ne 14){throw 'Explicit classpath mismatch'}
$script:qaStage='immutable-access';$script:qaChildExit=$null
foreach($immutable in @($java,$exe,"$stage/stage-receipt.json")+$cp){
  try{
    $stream=[IO.File]::Open($immutable,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::ReadWrite)
    $stream.Dispose();throw 'Standard worker can open immutable asset for writing'
  }catch [System.UnauthorizedAccessException] {}
}

$script:qaStage='fixture-hashes';$script:qaChildExit=$null
$classes=Join-Path $root 'qa-classes'
foreach($row in $c.fixtureClasses){$file=Join-Path $classes $row.path;if((Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant() -cne $row.sha256){throw 'Authored QA class changed'}}
$script:qaStage='contained-inputs';$script:qaChildExit=$null
$proxy=Join-Path $root 'redo-contained.exe'
$validator=Join-Path $root 'contained-receipt-validator.ps1'
$containedManifest=Join-Path $root 'contained-manifest.tsv'
if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $c.containedProxySha256 -or (Get-FileHash -LiteralPath $validator).Hash.ToLowerInvariant() -cne $c.containedValidatorSha256 -or (Get-FileHash -LiteralPath $containedManifest).Hash.ToLowerInvariant() -cne $c.containedManifestSha256 -or (Get-FileHash -LiteralPath "$root/contained-stage/jre/bin/java.exe").Hash.ToLowerInvariant() -cne $c.javaSha256){throw 'Exact contained worker inputs required'}
. $validator
$env:TSUGI_REDO_CONTAINED_PROXY=$proxy;$env:TSUGI_REDO_CONTAINED_MANIFEST_SHA256=$c.containedManifestSha256
function Profile-Action([ValidateSet('create-profile','remove-profile')][string]$Mode){
  $p=Start-Process -FilePath $proxy -ArgumentList @($Mode) -WorkingDirectory $evidence -PassThru -NoNewWindow
  if(!$p.WaitForExit(30000)){$p.Kill();if(!$p.WaitForExit(10000)){throw 'Profile action failed to reap'};throw 'Profile action timed out'}
  $script:qaChildExit=[int]$p.ExitCode
  if($p.ExitCode -ne 0){throw 'Exact contained profile action failed'}
}
$script:qaStage='contained-profile-create';$script:qaChildExit=$null
Profile-Action 'create-profile'
$script:qaStage='fixture-classpath';$script:qaChildExit=$null
$classPath=(@($classes)+$cp) -join ';'
$cpFile=Join-Path $evidence 'qa-classpath.txt';[IO.File]::WriteAllText($cpFile,$classPath,[Text.UTF8Encoding]::new($false))
$script:qaStage='jvm-environment';$script:qaChildExit=$null
foreach($name in @('JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS','CLASSPATH')){Remove-Item "Env:$name" -ErrorAction SilentlyContinue}
function Probe([string]$Name,[string]$InputFile,[string]$OutputFile,[int]$Exit){
  $err=Join-Path $evidence ($Name+'.stderr.log')
  if($Name -cnotin @('link','inventory-denied','inventory')){throw 'Exact standalone contained mode'}
  $p=Start-Process -FilePath $proxy -ArgumentList @($Name) -WorkingDirectory $evidence -RedirectStandardInput $InputFile -RedirectStandardOutput $OutputFile -RedirectStandardError $err -PassThru -NoNewWindow
  if(!$p.WaitForExit(60000)){$p.Kill();if(!$p.WaitForExit(10000)){throw 'Probe failed to reap'};throw 'Probe timeout'}
  $script:qaChildExit=[int]$p.ExitCode
  if($p.ExitCode -ne $Exit){throw "Exact probe exit mismatch: $Name"}
}
$script:qaStage='probe-setup';$script:qaChildExit=$null
$empty=Join-Path $evidence 'empty.in';[IO.File]::WriteAllBytes($empty,[byte[]]@())
$gate=Join-Path $evidence 'gate.in';[IO.File]::WriteAllBytes($gate,[byte[]]@(1))
$script:qaStage='probe-link';$script:qaChildExit=$null
$link=Join-Path $evidence 'link.stdout.log';Probe 'link' $empty $link 0
if((Get-Content -LiteralPath $link -Raw).Trim() -cne 'Production Redo host types linked without the test classpath.'){throw 'Actual link witness absent'}
$script:qaStage='probe-denied';$script:qaChildExit=$null
$denied=Join-Path $evidence 'inventory-denied.stdout.log';Probe 'inventory-denied' $empty $denied 2
if((Get-Item -LiteralPath $denied).Length -ne 0){throw 'Gate refused but emitted data'}
$script:qaStage='probe-inventory';$script:qaChildExit=$null
$inventory=Join-Path $evidence 'inventory.json';Probe 'inventory' $gate $inventory 0
$script:qaStage='inventory-validation';$script:qaChildExit=$null
$raw=Get-Item -LiteralPath $inventory
if($raw.Length -lt 1 -or $raw.Length -gt (8*1024*1024+1)){throw 'Bounded inventory output required'}
$v=Get-Content -LiteralPath $inventory -Raw|ConvertFrom-Json
if($v.engine -cne 'kotatsu-redo' -or $v.apiVersion -ne 2 -or $v.revision -cne '84b9c53dc8' -or !$v.complete -or $v.totalCount -ne 1408 -or $v.nodes.Count -ne 1408 -or @($v.nodes|Where-Object upstreamBroken).Count -ne 390){throw 'Exact detached inventory identity required'}
$script:qaStage='contained-standalone-receipts';$script:qaChildExit=$null
$null=Assert-ContainedReceipts $root 3
$script:qaStage='native-environment';$script:qaChildExit=$null
$env:TSUGI_REDO_HOST_JAVA=$java;$env:TSUGI_REDO_HOST_CLASSPATH_FILE=$cpFile;$env:TSUGI_REDO_DETACHED_INVENTORY_FILE=$inventory
function Run-Test([string]$Name,[string]$Filter,[bool]$Ignored,[bool]$Exact){
  $out=Join-Path $evidence ($Name+'.stdout.log');$err=Join-Path $evidence ($Name+'.stderr.log')
  $arguments=@($Filter,'--test-threads=1','--nocapture')
  if($Ignored){$arguments+='--ignored'};if($Exact){$arguments+='--exact'}
  $p=Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $env:TEMP -RedirectStandardOutput $out -RedirectStandardError $err -PassThru -NoNewWindow
  if(!$p.WaitForExit(120000)){$p.Kill();if(!$p.WaitForExit(10000)){throw 'Native test process not reaped'};throw 'Native test timeout'}
  $script:qaChildExit=[int]$p.ExitCode
  $lines=@(Get-Content -LiteralPath $out)
  $lines|Write-Host
  Get-Content -LiteralPath $err|Write-Host
  if($p.ExitCode -ne 0 -or !($lines -match '^test result: ok\. [1-9][0-9]* passed; 0 failed;')){throw "Exact test did not pass: $Name"}
  if($Exact -and (!($lines -match ('^test '+[regex]::Escape($Filter)+' \.\.\. ok$')) -or !($lines -match '^test result: ok\. 1 passed; 0 failed;'))){throw 'Exact native test witness absent'}
}
$script:qaStage='test-baseline';$script:qaChildExit=$null
Run-Test 'baseline-registry' 'read_engines::tests::' $false $false
$script:qaStage='test-registry';$script:qaChildExit=$null
Run-Test 'actual-registry' 'read_engines::tests::actual_detached_pack_registry_matches_approved_identity' $true $true
$script:qaStage='test-session';$script:qaChildExit=$null
Run-Test 'actual-session' 'read_redo_session::tests::detached_pack_authored_decode_resume_and_reap' $true $true
$script:qaStage='contained-final-receipts';$script:qaChildExit=$null
$null=Assert-ContainedReceipts $root 5
$script:qaStage='contained-profile-remove';$script:qaChildExit=$null
Profile-Action 'remove-profile'
$script:qaStage='temp-reap';$script:qaChildExit=$null
if(@(Get-ChildItem -LiteralPath $env:TEMP -Force).Count -ne 0){throw 'Disposable worker temp not empty after native reaping'}
$script:qaStage='success-receipt';$script:qaChildExit=$null
@{schema=1;purpose='detached Redo authored-only Windows native QA';sid=$id.User.Value;admin=$false;actualProfile=$profilePath;profileLoaded=$true;pack=$r.pack;testSha256=$c.testSha256;stageReceiptSha256=$c.stageReceiptSha256;javaSha256=$c.javaSha256;inventorySha256=(Get-FileHash -LiteralPath $inventory).Hash.ToLowerInvariant();inventoryCount=1408;brokenCount=390;nativeRegistry=$true;nativeAuthoredDecodeResume=$true;containedProfileRemoved=$true;containedReceiptCount=5;workerTempEmpty=$true;liveProviderRequests=$false;productionActivation=$false}|ConvertTo-Json -Depth 10|Set-Content -LiteralPath "$evidence/qa-receipt.json" -Encoding utf8

} catch {
  $failure=$_
  if($diagnosticRoot){
    try {
      $dir=Get-Item -LiteralPath (Join-Path $diagnosticRoot 'worker-evidence') -Force
      if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe failure directory'}
      $line=[Math]::Max(0,[Math]::Min(10000,[int]$failure.InvocationInfo.ScriptLineNumber))
      $json=@{schema=1;stage=$script:qaStage;scriptLine=$line;childExit=$script:qaChildExit}|ConvertTo-Json -Compress
      $bytes=[Text.UTF8Encoding]::new($false).GetBytes($json)
      $stream=[IO.File]::Open((Join-Path $dir.FullName 'failure-diagnostic.json'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
      try {$stream.Write($bytes,0,$bytes.Length)} finally {$stream.Dispose()}
    }catch {} # Root/account/firewall still retained on any failure.
  }
  throw $failure
}
