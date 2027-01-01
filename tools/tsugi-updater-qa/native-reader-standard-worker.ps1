# Hosted-only standard-account wrapper for actual installed source-selection QA.
# Never use on a person's computer.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][hashtable]$Settings
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or -not $IsWindows -or [string]::IsNullOrWhiteSpace($env:RUNNER_TEMP)) { throw 'Disposable hosted Windows CI only' }
if (-not $Settings -or $Settings.CandidateCommit -cnotmatch '^[0-9a-f]{40}$') { throw 'Standard worker requires exact candidate source' }
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Actual standard-account creation requires elevated disposable CI parent' }
. (Join-Path $PSScriptRoot 'versioned-acceptance-common.ps1')
$id=[Guid]::NewGuid().ToString('N')
$name='tsugiq' + $id.Substring(0,12)
# Random ephemeral account credential, never emitted to logs or source/artifacts.
$password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N')) + 'aA!9') -AsPlainText -Force
$user=New-LocalUser -Name $name -Password $password -Description 'Disposable TSUGI native acceptance fixture'
$sid=$user.SID.Value
$usersSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
if (@(Get-LocalGroupMember -SID $usersSid | Where-Object { $_.SID.Value -ceq $sid }).Count -eq 0) { Add-LocalGroupMember -SID $usersSid -Member $user }
$adminsSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
if (@(Get-LocalGroupMember -SID $adminsSid | Where-Object { $_.SID.Value -ceq $sid }).Count -ne 0) { throw 'Worker account unexpectedly administrative' }
$credential=[System.Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name",$password)
$root=Join-Path $env:SystemDrive "TSUGI-QA-$id"
if (Test-Path -LiteralPath $root) { throw 'Disposable root unexpectedly exists' }
New-Item -ItemType Directory -Path $root | Out-Null
# Read/execute for the standard worker at the parent-owned fixture root;
# write permission ONLY in explicit worker-owned temporary/evidence subdirs.
& icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($sid):(OI)(CI)RX" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not isolate standard-worker fixture root' }
foreach ($name in @('scripts','worker-temp','worker-evidence')) {
    New-Item -ItemType Directory -Path (Join-Path $root $name) | Out-Null
}
foreach ($name in @('worker-temp','worker-evidence')) {
    & icacls.exe (Join-Path $root $name) /grant:r "*$($sid):(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not grant private worker data directory' }
}
foreach ($name in @('actual-reader-restart.ps1','versioned-acceptance-common.ps1','actual-reader-webview.mjs','native-reader-standard-entry.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $root "scripts/$name")
}
$targetSettings=@{}
foreach ($key in $Settings.Keys) { $targetSettings[$key]=$Settings[$key] }
$targetSettings['Evidence']=Join-Path $root 'worker-evidence'
$targetSettings['WorkerStage']='install'
$setup=(Resolve-Path -LiteralPath $Settings.Setup).Path
Assert-Hash $setup $Settings.SetupSha256
$copy=Join-Path $root 'worker-temp/Tsugi-windows-x64-setup.exe'
Copy-Item -LiteralPath $setup -Destination $copy
Assert-Hash $copy $Settings.SetupSha256
$targetSettings.Setup=$copy
$descriptor=(Resolve-Path -LiteralPath $Settings.DescriptorFile).Path
Assert-Hash $descriptor $Settings.DescriptorSha256
$targetSettings.DescriptorFile=Join-Path $root 'scripts/descriptors.json'
Copy-Item -LiteralPath $descriptor -Destination $targetSettings.DescriptorFile
Assert-Hash $targetSettings.DescriptorFile $Settings.DescriptorSha256
$targetSettings.CommonScript=Join-Path $root 'scripts/versioned-acceptance-common.ps1'
Assert-Hash $targetSettings.CommonScript $Settings.CommonSha256
$node=(Resolve-Path -LiteralPath $Settings.NodeExe).Path
$nodeHash=File-Sha $node
$nodeCopy=Join-Path $root 'scripts/node.exe'
Copy-Item -LiteralPath $node -Destination $nodeCopy
Assert-Hash $nodeCopy $nodeHash
$targetSettings.NodeExe=$nodeCopy
$inputPath=Join-Path $root 'worker-input.json'
$parent=[Diagnostics.Process]::GetCurrentProcess()
$inputConfig=@{
    format=1; fixture_only=$true; root=$root; workerSid=$sid; parentSession=$parent.SessionId
    probeOnly=$false; settings=$targetSettings
}
$inputConfig | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $inputPath -Encoding utf8

$entry=Join-Path $root 'scripts/native-reader-standard-entry.ps1'
$pwsh=(Get-Command pwsh).Source
$install=Join-Path $root 'worker-temp/installed'
$java=Join-Path $install 'current/reader-runtime/jre/bin/java.exe'
# Use only the disposable user's SID; program-specific exact paths are an
# additional deny even if the child uses a different token. No global firewall
# settings or host/certificate/resolver alterations.
$programs=@((Join-Path $install 'TsugiLauncher.exe'),(Join-Path $install 'current/Tsugi.exe'),$java,(Join-Path $install 'current/reader-runtime/jre/bin/javaw.exe'))
$webview=@(foreach($baseDir in (@(${env:ProgramFiles(x86)},$env:ProgramFiles)|Select-Object -Unique)){
 if(!$baseDir){continue}
 $application=Join-Path $baseDir 'Microsoft/EdgeWebView/Application'
 if(Test-Path -LiteralPath $application){Get-ChildItem -LiteralPath $application -Directory | ForEach-Object {
  $candidate=Join-Path $_.FullName 'msedgewebview2.exe'
  if(Test-Path -LiteralPath $candidate -PathType Leaf){$candidate}
 }}
})
if(!$webview.Count){throw 'No installed system WebView2 program found for exact outbound deny'}
$programs+=@($webview|Select-Object -Unique)
$remote=@('0.0.0.0-126.255.255.255','128.0.0.0-255.255.255.255','::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')
$userSddl="D:(A;;CC;;;$sid)"
$ruleNames=[Collections.Generic.List[string]]::new()
$rules=[Collections.Generic.List[object]]::new()
$starts=[Collections.Generic.List[object]]::new()
$stops=[Collections.Generic.List[object]]::new()
$owned=[Collections.Generic.HashSet[int]]::new()
$sampled=@{};$cdpWitness=@{};$worker=$null;$workerBorn=$null;$monitorError=$null;$sampleTimes=[Collections.Generic.List[long]]::new()
$processHandles=@{};$setupWorker=$null;$setupHandle=$null;$barrier=$null;$observerArmed=$false
# Use SYNCHRONIZE + PROCESS_QUERY_LIMITED_INFORMATION only. Retaining the
# exact kernel handle prevents PID reuse from being mistaken for process exit.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
public static class TsugiSourceProcessHandle {
    [StructLayout(LayoutKind.Sequential)] struct FT { public uint low, high; public long Value => ((long)high << 32) | low; }
    [DllImport("kernel32.dll", SetLastError=true)] static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(SafeProcessHandle h,out FT create,out FT exit,out FT kernel,out FT user);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(SafeProcessHandle h,uint ms);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(SafeProcessHandle h,uint flags,StringBuilder name,ref uint length);
    public static string ImagePath(SafeProcessHandle h) {
        uint length=32768;
        var name=new StringBuilder((int)length);
        if(!QueryFullProcessImageName(h,0,name,ref length)||length==0) throw new Win32Exception(Marshal.GetLastWin32Error());
        return name.ToString();
    }
    public static long[] Witness(SafeProcessHandle h) {
        uint state=WaitForSingleObject(h,0);
        if(state!=0 && state!=258) throw new Win32Exception(Marshal.GetLastWin32Error());
        if(!GetProcessTimes(h,out FT c,out FT e,out FT k,out FT u)) throw new Win32Exception(Marshal.GetLastWin32Error());
        if(c.Value<=0 || (state==0 && e.Value<=c.Value)) throw new InvalidOperationException("Invalid real kernel process FILETIME");
        return new long[]{c.Value,e.Value,state==0 ? 1L : 0L};
    }
    public static SafeProcessHandle Capture(int pid,long expectedCreation) {
        SafeProcessHandle h=OpenProcess(0x00101000,false,pid);
        if(h.IsInvalid){int err=Marshal.GetLastWin32Error();h.Dispose();throw new Win32Exception(err);}
        try {
            var w=Witness(h);
            if(Math.Abs(w[0]-expectedCreation)>10)throw new InvalidOperationException("PID reused before native handle capture");
            return h;
        }catch{h.Dispose();throw;}
    }
}
'@

$startName="TSUGI-source-save-start-$id";$stopName="TSUGI-source-save-stop-$id"
$evidence=$Settings.Evidence
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
function Add-Deny([string]$Program,[string]$LocalUser) {
 $ruleName="TSUGI-source-save-$id-$($ruleNames.Count)"
 $ruleNames.Add($ruleName)
 $options=@{Name=$ruleName;DisplayName=$ruleName;Direction='Outbound';Action='Block';Enabled='True';Profile='Any';RemoteAddress=$remote;Protocol='Any';ErrorAction='Stop'}
 if($Program){$options.Program=$Program}
 if($LocalUser){$options.LocalUser=$LocalUser}
 $null=New-NetFirewallRule @options
 $active=Get-NetFirewallRule -PolicyStore ActiveStore -Name $ruleName
 if($active.Enabled -ne 'True' -or $active.Direction -ne 'Outbound' -or $active.Action -ne 'Block' -or $active.Profile -ne 'Any'){throw 'Exact outbound denial not active'}
 $addresses=@(($active|Get-NetFirewallAddressFilter).RemoteAddress)
 if(@(Compare-Object ($remote|Sort-Object) ($addresses|Sort-Object)).Count){throw "Unexpected active outbound address filter: $($addresses -join ',')"}
 if($Program -and !(Same-Path ($active|Get-NetFirewallApplicationFilter).Program $Program)){throw 'Unexpected active outbound program filter'}
 if($LocalUser -and ($active|Get-NetFirewallSecurityFilter).LocalUser -cne $LocalUser){throw 'Unexpected active outbound worker SID filter'}
 $rules.Add(@{name=$ruleName;program=$Program;local_user=$LocalUser;remote=$addresses;active=$true;action='Block'})
}
function Drain-Trace {
 foreach($name in @($startName,$stopName)){
  foreach($event in @(Get-Event -SourceIdentifier $name -ErrorAction SilentlyContinue)){
   $row=$event.SourceEventArgs.NewEvent
   if($row.SessionID -eq $parent.SessionId){
    if($name -ceq $startName){$starts.Add(@{pid=[int]$row.ProcessID;parent=[int]$row.ParentProcessID;name=[string]$row.ProcessName;tick=[long]$row.TIME_CREATED})}
    else{$stops.Add(@{pid=[int]$row.ProcessID;name=[string]$row.ProcessName;tick=[long]$row.TIME_CREATED})}
   }
   Remove-Event -EventIdentifier $event.EventIdentifier
  }
 }
 if(!$worker){return}
 $null=$owned.Add($worker.Id)
 do{
  $changed=$false
  foreach($row in $starts){
   if($owned.Contains($row.parent) -and $owned.Add($row.pid)){$changed=$true}
  }
 }while($changed)
}
function Sample-Owned {
 $sampleTimes.Add([Diagnostics.Stopwatch]::GetTimestamp())
 Drain-Trace
 $rows=@(Get-CimInstance Win32_Process -Filter "SessionId=$($parent.SessionId)" -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate)
 $seenAt=[DateTime]::UtcNow.ToFileTimeUtc()
 $liveByPid=@{};$liveOwned=[Collections.Generic.HashSet[int]]::new()
 foreach($r in $rows){
  $pidKey=[int]$r.ProcessId
  $born=$r.CreationDate.ToUniversalTime().ToFileTimeUtc()
  $key="$pidKey/$born"
  $liveByPid[$pidKey]=$r
  if(($worker -and $pidKey -eq $worker.Id -and [Math]::Abs($born-$workerBorn) -le 10) -or ($sampled.ContainsKey($key) -and $sampled[$key].scope_owned)){$null=$liveOwned.Add($pidKey)}
  if($r.ExecutablePath -and $r.ExecutablePath.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){$null=$liveOwned.Add($pidKey)}
 }
 do{
  $changed=$false
  foreach($r in $rows){
   $parentId=[int]$r.ParentProcessId
   if($liveOwned.Contains($parentId) -and $liveByPid.ContainsKey($parentId) -and $liveByPid[$parentId].CreationDate -le $r.CreationDate -and $liveOwned.Add([int]$r.ProcessId)){$changed=$true}
  }
 }while($changed)
 foreach($pidKey in $liveOwned){$null=$owned.Add($pidKey)}
 foreach($r in ($rows|Where-Object {$owned.Contains([int]$_.ProcessId)})){
  $pidKey=[int]$r.ProcessId
  $born=$r.CreationDate.ToUniversalTime().ToFileTimeUtc();$key="$pidKey/$born"
  if($sampled.ContainsKey($key)){
   $sampled[$key].last_tick=$seenAt
   if($liveOwned.Contains($pidKey)){$sampled[$key].scope_owned=$true}
   continue
  }
  $class='other';$hashVerified=$false
  # Persist the sample before opening: even a failed handle capture remains
  # evidence; incomplete owned lifetimes can never become accepted.
  $sampled[$key]=@{pid=$pidKey;parent=[int]$r.ParentProcessId;name=$r.Name;path=$r.ExecutablePath;created_tick=$born;first_tick=$seenAt;last_tick=$seenAt;scope_owned=$liveOwned.Contains($pidKey);classification='unverified';hash_verified=$false;handle_created_tick=0;handle_exit_tick=0;handle_signaled=$false}
  try{$processHandles[$key]=[TsugiSourceProcessHandle]::Capture($pidKey,$born)}catch{
   $sampled[$key].handle_error=$_.Exception.Message
   if($liveOwned.Contains($pidKey)){throw 'Exact owned process native handle capture failed'}
   continue
  }
  $verifiedPath=$r.ExecutablePath
  # Early WebView2 startup can return a null CIM ExecutablePath. The same
  # creation-verified retained native handle supplies the actual full Win32
  # image path instead; never infer identity from a process name or parent.
  if($r.Name -match '^(?i:javaw?\.exe|msedgewebview2\.exe|Tsugi\.exe|TsugiLauncher\.exe)$'){
   try{
    $verifiedPath=[TsugiSourceProcessHandle]::ImagePath($processHandles[$key])
    if(!$verifiedPath -or ($r.ExecutablePath -and !(Same-Path $r.ExecutablePath $verifiedPath))){throw 'Native process image and CIM executable disagree'}
    $sampled[$key].cim_path=$r.ExecutablePath;$sampled[$key].path=$verifiedPath;$sampled[$key].native_image_verified=$true
   }catch{
    $sampled[$key].image_error=$_.Exception.Message
    if($liveOwned.Contains($pidKey)){throw 'Exact owned process native image validation failed'}
    continue
   }
  }
  if($r.Name -match '^(?i:javaw?\.exe)$'){
   if(!$verifiedPath -or !(Same-Path $verifiedPath $java) -or $r.CommandLine -cnotmatch 'org\.tsugi\.reader\.redo\.InventoryGate"?\s*$'){$class='forbidden'}
   elseif((File-Sha $verifiedPath) -cne $Settings.JavaSha256){$class='forbidden'}
   else{$class='inventory';$hashVerified=$true}
  }elseif($r.CommandLine -match '(?i:RedoSessionMain|org\.tsugi\.reader\.redo\.SessionGate|MihonExtensionHost|Suwayomi-Server\.jar|suwayomi\.tachidesk)'){$class='forbidden'}
  elseif($r.Name -ieq 'msedgewebview2.exe'){
   if(!$verifiedPath -or !@($webview|Where-Object {Same-Path $_ $verifiedPath}).Count){$class='forbidden'}else{$class='webview'}
  }elseif($r.Name -ieq 'Tsugi.exe'){
   if(!$verifiedPath -or !(Same-Path $verifiedPath (Join-Path $install 'current/Tsugi.exe'))){$class='forbidden'}else{$class='app'}
  }
  $sampled[$key].classification=$class;$sampled[$key].hash_verified=$hashVerified
  if($class -ceq 'forbidden' -and $liveOwned.Contains($pidKey)){throw 'Unexpected exact owned runtime or unverified executable'}
 }
 foreach($phase in @('add','remove','survivor')){
  if($cdpWitness.ContainsKey($phase)){continue}
  $file=Join-Path $root "worker-evidence/launch-$phase.json"
  if(!(Test-Path -LiteralPath $file)){continue}
  try{$launch=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json}catch{continue}
  $appMatches=@($sampled.Values|Where-Object {$_.pid -eq $launch.app_pid -and [Math]::Abs($_.created_tick-[long]$launch.app_created_tick) -le 10 -and $_.classification -ceq 'app'})
  if($appMatches.Count -gt 1){throw 'Ambiguous sampled app creation epoch'}
  if($appMatches.Count -ne 1){continue}
  $listeners=@(Get-NetTCPConnection -LocalPort ([int]$launch.port) -State Listen -ErrorAction SilentlyContinue)
  if(!$listeners.Count){continue}
  $listenerProof=@(foreach($socket in $listeners){
   $pidKey=[int]$socket.OwningProcess
   if(!$liveByPid.ContainsKey($pidKey)){throw 'Unobserved CDP listener process'}
   $born=$liveByPid[$pidKey].CreationDate.ToUniversalTime().ToFileTimeUtc()
   $key="$pidKey/$born"
   if($socket.LocalAddress -cnotin @('127.0.0.1','::1') -or !$sampled.ContainsKey($key) -or $sampled[$key].classification -cne 'webview'){throw 'CDP listener not exact owned loopback WebView2'}
   @{pid=$pidKey;created_tick=$born}
  })
  $cdpWitness[$phase]=@{port=[int]$launch.port;listeners=$listenerProof;loopback_only=$true;tick=[DateTime]::UtcNow.ToFileTimeUtc()}
 }
}
function Get-LiveOwned {
 @(Get-CimInstance Win32_Process -Filter "SessionId=$($parent.SessionId)" -Property ProcessId,CreationDate,Name,ExecutablePath | Where-Object {
  $pidKey=[int]$_.ProcessId
  if(!$owned.Contains($pidKey) -and !($_.ExecutablePath -and $_.ExecutablePath.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase))){return $false}
  $born=$_.CreationDate.ToUniversalTime().ToFileTimeUtc();$key="$pidKey/$born"
  if($sampled.ContainsKey($key) -and $sampled[$key].scope_owned){return $true}
  $owner=Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid -ErrorAction SilentlyContinue
  return $owner -and $owner.ReturnValue -eq 0 -and $owner.Sid -ceq $sid
 })
}
# Whole disposable-account and exact lab-path baseline, independently of
# the post-install WMI ancestry set. A relevant image with unavailable owner
# is not accepted as a clean baseline.
function Get-DisposableLive {
 @(Get-CimInstance Win32_Process -Filter "SessionId=$($parent.SessionId)" -Property ProcessId,Name,ExecutablePath,CommandLine,CreationDate | ForEach-Object {
  $r=$_
  if($r.ExecutablePath -and $r.ExecutablePath.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){return $r}
  $owner=Invoke-CimMethod -InputObject $r -MethodName GetOwnerSid -ErrorAction SilentlyContinue
  if($owner -and $owner.ReturnValue -eq 0){if($owner.Sid -ceq $sid){return $r}}
  elseif($r.Name -match '(?i:tsugi|java|suwayomi|mihon|redosession|msedgewebview2)' -or $r.CommandLine -match '(?i:tsugi|suwayomi|mihon|redosession)'){throw 'Cannot prove ownership of relevant live runtime at setup boundary'}
 })
}
function Start-StandardWorker {
 Start-Process -FilePath $pwsh -ArgumentList @('-NoLogo','-NoProfile','-File',('"' + $entry + '"'),'-InputFile',('"' + $inputPath + '"')) -Credential $credential -LoadUserProfile -WorkingDirectory (Join-Path $root 'scripts') -PassThru
}
function Write-TraceEvidence {
 $maxGapMs=0
 for($i=1;$i -lt $sampleTimes.Count;$i++){$maxGapMs=[Math]::Max($maxGapMs,1000.0*($sampleTimes[$i]-$sampleTimes[$i-1])/[Diagnostics.Stopwatch]::Frequency)}
 $phases=@()
 $reportFile=Join-Path $root 'worker-evidence/installed-source-save-result.json'
 if(Test-Path -LiteralPath $reportFile){try{$phases=@((Get-Content -LiteralPath $reportFile -Raw|ConvertFrom-Json).phases)}catch{}}
 foreach($key in $processHandles.Keys){
  try{
   $w=[TsugiSourceProcessHandle]::Witness($processHandles[$key])
   $sampled[$key].handle_created_tick=$w[0];$sampled[$key].handle_exit_tick=$w[1];$sampled[$key].handle_signaled=$w[2] -eq 1
  }catch{$sampled[$key].handle_error=$_.Exception.Message}
 }
 $rootWorker=if($worker){@{pid=$worker.Id;created=$workerBorn}}else{@{pid=0;created=0}}
 $liveIds=@(-1)
 try{$liveIds=@(Get-LiveOwned|ForEach-Object {[int]$_.ProcessId})}catch{}
 @{starts=@($starts|Where-Object {$owned.Contains($_.pid)});stops=@($stops|Where-Object {$owned.Contains($_.pid)});sampled=@($sampled.Values);cdp=$cdpWitness;worker=$rootWorker;phases=$phases;expected_java=$java;expected_exe=(Join-Path $install 'current/Tsugi.exe');expected_webviews=$webview;final_tick=[DateTime]::UtcNow.ToFileTimeUtc();live_owned_after_worker=$liveIds;actual_sample_count=$sampleTimes.Count;actual_max_sample_gap_ms=$maxGapMs;monitor_error=$monitorError;postinstall_barrier=$barrier;exit_witness='retained_exact_kernel_handle_FILETIME_and_signal'}|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $evidence 'raw-process-lifecycles.json') -Encoding utf8
}
function Copy-Evidence{
 foreach($item in Get-ChildItem -LiteralPath (Join-Path $root 'worker-evidence') -File){Copy-Item -LiteralPath $item.FullName -Destination $evidence -Force}
}
try {
 $profiles=@(Get-NetFirewallProfile -PolicyStore ActiveStore)
 if(!$profiles.Count -or @($profiles|Where-Object {$_.Enabled -ne 'True'}).Count){throw 'Firewall active profiles must all be enabled'}
 Add-Deny '' $userSddl
 # The WebView rules remain SID scoped to avoid affecting any other runner
 # process. App/JRE/launcher paths are unique to this lab and can be denied
 # regardless of token.
 foreach($program in $programs){
  if($program -in $webview){Add-Deny $program $userSddl}else{Add-Deny $program ''}
 }
 $rules|ConvertTo-Json -Depth 10|Set-Content -LiteralPath (Join-Path $evidence 'outbound-denials.json') -Encoding utf8
 # The installer-only ordinary worker is separately authenticated, under
 # the same disposable SID and continuous outbound firewall. Its process
 # tree must be vacant before the source observer is armed. No historical
 # installer StartTrace is dropped or substituted into the source trace.
 $setupWorker=Start-StandardWorker
 $setupBorn=$setupWorker.StartTime.ToUniversalTime().ToFileTimeUtc()
 $setupHandle=[TsugiSourceProcessHandle]::Capture($setupWorker.Id,$setupBorn)
 if(!$setupWorker.WaitForExit(300000)){throw 'Exact standard-user installation worker timed out'}
 if($setupWorker.ExitCode -ne 0){throw 'Exact standard-user installation worker failed'}
 $setupLife=[TsugiSourceProcessHandle]::Witness($setupHandle)
 if($setupLife[2] -ne 1 -or $setupLife[1] -le $setupLife[0]){throw 'Installer worker has no exact signaled exit witness'}
 $installReceipt=Join-Path $root 'worker-evidence/install-ready.json'
 $receipt=Get-Content -LiteralPath $installReceipt -Raw|ConvertFrom-Json
 $installToken=Get-Content -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Raw|ConvertFrom-Json
 if($installToken.admin -or $installToken.sid -cne $sid -or $installToken.session -ne $parent.SessionId -or $installToken.station -cne 'WinSta0' -or $installToken.desktop -cne 'Default' -or $receipt.result -cne 'installed' -or $receipt.setup_exit -ne 0 -or $receipt.sid -cne $sid -or $receipt.profile -cne $installToken.profile -or $receipt.session -ne $parent.SessionId -or !(Same-Path $receipt.install $install) -or $receipt.candidate_commit -cne $Settings.CandidateCommit -or $receipt.setup_sha256 -cne $Settings.SetupSha256 -or $receipt.exe_sha256 -cne $Settings.ExeSha256 -or $receipt.launcher_sha256 -cne $Settings.LauncherSha256 -or $receipt.java_sha256 -cne $Settings.JavaSha256 -or $receipt.receipt_tick -le $setupLife[0] -or $receipt.receipt_tick -gt $setupLife[1]){throw 'Exact standard installer/token receipt differs'}
 Assert-Hash (Join-Path $install 'current/Tsugi.exe') $Settings.ExeSha256
 Assert-Hash (Join-Path $install 'TsugiLauncher.exe') $Settings.LauncherSha256
 Assert-Hash $java $Settings.JavaSha256
 Copy-Item -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Destination (Join-Path $evidence 'install-token.json')
 Copy-Item -LiteralPath (Join-Path $root 'worker-evidence/standard-worker.log') -Destination (Join-Path $evidence 'install-worker.log')
 $vacantClock=[Diagnostics.Stopwatch]::StartNew()
 do{$baseline=@(Get-DisposableLive);if(!$baseline.Count){break};Start-Sleep -Milliseconds 100}while($vacantClock.ElapsedMilliseconds -lt 10000)
 if($baseline.Count){throw 'Installer left disposable process alive before source observer'}
 $baselineTick=[DateTime]::UtcNow.ToFileTimeUtc()
 foreach($name in $ruleNames){$active=Get-NetFirewallRule -PolicyStore ActiveStore -Name $name;if($active.Enabled -ne 'True' -or $active.Direction -ne 'Outbound' -or $active.Action -ne 'Block'){throw 'Outbound deny ceased before source observer'}}
 $null=Register-CimIndicationEvent -Query "SELECT * FROM Win32_ProcessStartTrace WHERE SessionID=$($parent.SessionId)" -SourceIdentifier $startName
 $null=Register-CimIndicationEvent -Query "SELECT * FROM Win32_ProcessStopTrace WHERE SessionID=$($parent.SessionId)" -SourceIdentifier $stopName
 $observerArmed=$true
 $armedTick=[DateTime]::UtcNow.ToFileTimeUtc()
 $barrier=@{result='armed';sid=$sid;profile=$installToken.profile;session=$parent.SessionId;candidate_commit=$Settings.CandidateCommit;setup_sha256=$Settings.SetupSha256;exe_sha256=$Settings.ExeSha256;launcher_sha256=$Settings.LauncherSha256;java_sha256=$Settings.JavaSha256;install_receipt_sha256=(File-Sha $installReceipt);install_worker_pid=$setupWorker.Id;install_worker_created_tick=$setupLife[0];install_worker_exit_tick=$setupLife[1];install_worker_signaled=$true;install_worker_exit=0;live_before_source=@();baseline_tick=$baselineTick;observer_armed_tick=$armedTick;continuous_firewall_rules=$ruleNames.Count}
 $barrier|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $root 'source-barrier.json') -Encoding utf8
 Copy-Item -LiteralPath (Join-Path $root 'source-barrier.json') -Destination (Join-Path $evidence 'source-barrier.json')
 $inputConfig.settings.WorkerStage='source'
 $inputConfig|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $inputPath -Encoding utf8
 $worker=Start-StandardWorker
 $workerBorn=$worker.StartTime.ToUniversalTime().ToFileTimeUtc()
 $clock=[Diagnostics.Stopwatch]::StartNew()
 do{
  Sample-Owned
  if($clock.ElapsedMilliseconds -gt 25*60*1000){throw 'Actual source-save worker timed out'}
  if($worker.HasExited){break}
  Start-Sleep -Milliseconds 100
 }while($true)
 Start-Sleep -Milliseconds 1200
 Sample-Owned
 Copy-Evidence
 if($worker.ExitCode -ne 0){throw "Actual ordinary worker returned $($worker.ExitCode)"}
 $proof=Get-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Raw|ConvertFrom-Json
 if($proof.admin -or $proof.sid -cne $sid -or $proof.session -ne $parent.SessionId -or $proof.station -cne 'WinSta0' -or $proof.desktop -cne 'Default' -or $proof.profile -cne $installToken.profile -or $proof.localAppData -cne $installToken.localAppData){throw 'Wrong actual worker token/desktop/profile'}
 $report=Get-Content -LiteralPath (Join-Path $evidence 'installed-source-save-result.json') -Raw|ConvertFrom-Json
 if($report.result -cne 'passed' -or $report.package_commit -cne $Settings.CandidateCommit -or $report.setup_sha256 -cne $Settings.SetupSha256 -or $report.exe_sha256 -cne $Settings.ExeSha256 -or $report.launcher_sha256 -cne $Settings.LauncherSha256 -or $report.java_sha256 -cne $Settings.JavaSha256 -or $report.descriptor_sha256 -cne $Settings.DescriptorSha256 -or ($report.phases.phase -join ',') -cne 'add,remove,survivor' -or $report.phases.Count -ne 3 -or $cdpWitness.Count -ne 3){throw 'Missing exact three phase/package/window/loopback witnesses'}
 foreach($name in $ruleNames){
  $active=Get-NetFirewallRule -PolicyStore ActiveStore -Name $name
  if($active.Enabled -ne 'True' -or $active.Direction -ne 'Outbound' -or $active.Action -ne 'Block'){throw 'Outbound denial ceased to be active during acceptance'}
 }
 if(@(Get-DisposableLive).Count){throw 'Disposable process remains after actual source worker'}
 Write-TraceEvidence
 $python=(Get-Command python.exe).Source
 & $python (Join-Path $PSScriptRoot 'verify-source-save-lifetimes.py') --self-test
 if($LASTEXITCODE -ne 0){throw 'QA lifecycle negative tests failed'}
 & $python (Join-Path $PSScriptRoot 'verify-source-save-lifetimes.py') (Join-Path $evidence 'raw-process-lifecycles.json') (Join-Path $evidence 'owned-process-witness.json')
 if($LASTEXITCODE -ne 0){throw 'Actual timestamped process-lifetime evidence validation failed'}
 Write-Host 'PASS scoped outbound denies, exact WMI starts + retained native handle exits, pinned passive inventory and three loopback CDP witnesses.'
}catch{$monitorError=$_.Exception.Message;throw}
finally{
 # Failure cleanup is limited to verified disposable-owned processes, never
 # a name-wide kill. Preserve firewall denies if process cleanup cannot be
 # proven, then discard the hosted runner.
 if($worker){
  try{Sample-Owned}catch{Write-Host "Cleanup monitor: $($_.Exception.Message)"}
  $live=@(Get-LiveOwned)
  if($monitorError){
   foreach($r in $live){
    $pidKey=[int]$r.ProcessId
    if($sampled.ContainsKey("$pidKey/$($r.CreationDate.ToUniversalTime().ToFileTimeUtc())")){
     $owner=Invoke-CimMethod -InputObject $r -MethodName GetOwnerSid -ErrorAction SilentlyContinue
     if($owner -and $owner.ReturnValue -eq 0 -and $owner.Sid -ceq $sid){Stop-Process -Id $pidKey -Force -ErrorAction SilentlyContinue}
    }
   }
  }
  $cleanupClock=[Diagnostics.Stopwatch]::StartNew()
  do{
   $live=@(Get-LiveOwned)
   if(!$live.Count){break}
   Start-Sleep -Milliseconds 100
  }while($cleanupClock.ElapsedMilliseconds -lt 10000)
 }else{$live=@(Get-DisposableLive)}
 if($monitorError){try{Drain-Trace;Write-TraceEvidence}catch{Write-Host "Raw trace serialization failed: $($_.Exception.Message)"}}
 foreach($name in @($startName,$stopName)){Unregister-Event -SourceIdentifier $name -ErrorAction SilentlyContinue;Get-Event -SourceIdentifier $name -ErrorAction SilentlyContinue|Remove-Event}
 Copy-Evidence
 $escaped=@(Get-CimInstance Win32_Process -Filter "SessionId=$($parent.SessionId)" -Property ExecutablePath | Where-Object {$_.ExecutablePath -and $_.ExecutablePath.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)})
 foreach($handle in $processHandles.Values){$handle.Dispose()}
 if($setupHandle){$setupHandle.Dispose()}
 if($live.Count -or $escaped.Count -or @(Get-DisposableLive).Count){throw 'Disposable owned or exact lab processes remain. Keep denies active; discard hosted runner.'}
 foreach($name in $ruleNames){Remove-NetFirewallRule -Name $name -ErrorAction SilentlyContinue}
 if(@(foreach($name in $ruleNames){Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue}).Count){throw 'Scoped firewall deny cleanup not confirmed; discard runner'}
 'PASS exact temporary outbound denial rules removed after owned processes reaped.'|Set-Content -LiteralPath (Join-Path $evidence 'firewall-cleanup.txt') -Encoding utf8
}
