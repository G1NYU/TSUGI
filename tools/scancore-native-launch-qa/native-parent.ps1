# Disposable hosted actual native Scancore launcher. Fixture only.
param([Parameter(Mandatory)][string]$Prepared,[Parameter(Mandatory)][string]$Output,
[Parameter(Mandatory)][string]$TestBinary,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$TestSha256,
[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ProbeSha256)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Disposable hosted Windows CI only'}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Elevated hosted parent required'}
$prepared=(Resolve-Path -LiteralPath $Prepared).Path
if((Get-FileHash -LiteralPath $TestBinary).Hash.ToLowerInvariant() -cne $TestSha256){throw 'Exact same-run core test binary required'}
if(Test-Path -LiteralPath $Output){throw 'Fresh evidence root required'};New-Item -ItemType Directory -Path $Output|Out-Null
$entropy=[Guid]::NewGuid().ToString('N');$name='tsugisc'+$entropy.Substring(0,10)
$root=Join-Path $env:SystemDrive "TSUGI-QA-$entropy"
$worker=$null;$user=$null;$rules=@();$success=$false;$terminal=$null;$listener=$null
$runtimeSha='9b5e33eb11c39f3e5831608028db8b52d347605ccf4b6063df956e48ba64513e'
$fixtureSha='79df49719f31f9b169fdec0eb4274f97a7c677ebf2dccfcd17bb67ec8c50f9e3'
$generation='g-tnpdh2yryopt4wbrmcacrw4lkljuoyc4z5fway67svxeroteke7a'
if($ProbeSha256 -cne '78deda4192dab873d268b8bd2131d7079f3fcce1348dcfef3805606875c52d31'){throw 'Exact signed negative probe required'}
function Test-UnrestrictedTransportField($Value) {
  $values=@($Value)
  return ($values.Count -eq 0 -or ($values.Count -eq 1 -and ($null -eq $values[0] -or ($values[0] -is [string] -and ($values[0] -ceq '' -or $values[0] -ieq 'Any')))))
}
function Assert-AnyFirewallField([string]$Field,$Value) {
  $values=@($Value)
  if($values.Count -ne 1 -or $values[0] -isnot [string] -or $values[0] -ine 'Any'){throw "Active firewall scope mismatch: $Field (expected single Any, count=$($values.Count))"}
}
# NetSecurity's InterfaceType parameter is an enum (Any/Wired/Wireless/
# RemoteAccess). Its CIM adapter may return the actual generated enum rather
# than a literal string. Compare the exact installed NetSecurity parameter
# type, never coerce a numeric value, boolean, arbitrary enum or object.
function Assert-AnyFirewallInterfaceType($Value) {
  $values=@($Value)
  if($values.Count -ne 1 -or $null -eq $values[0]){throw "Active firewall scope mismatch: InterfaceType.InterfaceType (expected single Any, count=$($values.Count))"}
  $item=$values[0]
  if($item -is [string] -and $item -ceq 'Any'){return}
  $actual=$item.GetType()
  if(!$actual.IsEnum){throw "Active firewall scope mismatch: InterfaceType.InterfaceType (type=$($actual.FullName), not literal Any)"}
  $commands=@(Get-Command -Name Get-NetFirewallInterfaceTypeFilter -Module NetSecurity -ErrorAction Stop)
  if($commands.Count -ne 1 -or !$commands[0].Parameters.ContainsKey('InterfaceType')){throw 'Could not verify actual NetSecurity InterfaceType enum'}
  $expected=$commands[0].Parameters['InterfaceType'].ParameterType
  if($expected.IsArray){$expected=$expected.GetElementType()}
  if(!$expected.IsEnum -or $expected.Name -cne 'InterfaceType' -or @(Compare-Object @('Any','Wired','Wireless','RemoteAccess') @([Enum]::GetNames($expected)) -CaseSensitive).Count -ne 0){throw "Could not verify NetSecurity InterfaceType enum metadata (type=$($expected.FullName))"}
  if($actual -ne $expected){throw "Active firewall scope mismatch: InterfaceType.InterfaceType (received enum=$($actual.FullName), expected=$($expected.FullName))"}
  $name=$item.ToString()
  if($name -cne 'Any'){
    $safeName=if($name -cin @('Wired','Wireless','RemoteAccess')){$name}else{'unrecognized'}
    throw "Active firewall scope mismatch: InterfaceType.InterfaceType (enum=$($actual.FullName), member=$safeName)"
  }
  Write-Host "Active firewall InterfaceType.InterfaceType: exact NetSecurity enum $($actual.FullName).Any"
}
function Assert-ActiveFirewall {
  if($rules.Count -ne 5){throw "Exact five active program blocks required"}
  $profiles=@(Get-NetFirewallProfile -PolicyStore ActiveStore -ErrorAction Stop)
  if($profiles.Count -ne 3 -or @(Compare-Object @("Domain","Private","Public") @($profiles.Name)).Count -ne 0 -or @($profiles|Where-Object {$_.Enabled -ne "True"}).Count -ne 0){throw "Hosted active firewall profile not enabled"}
  foreach($entry in $rules){
    $matches=@(Get-NetFirewallRule -PolicyStore ActiveStore -Name $entry.name -ErrorAction Stop)
    if($matches.Count -ne 1){throw 'Expected one active exact program block'}
    $rule=$matches[0]
    if($rule.Enabled -ne 'True' -or $rule.Action -ne 'Block' -or $rule.Direction -ne 'Outbound' -or $rule.Profile -ne 'Any'){throw 'Active firewall scope mismatch'}
    $app=@(Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $rule)
    $addr=@(Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $rule)
    $port=@(Get-NetFirewallPortFilter -AssociatedNetFirewallRule $rule)
    $service=@(Get-NetFirewallServiceFilter -AssociatedNetFirewallRule $rule)
    $interface=@(Get-NetFirewallInterfaceFilter -AssociatedNetFirewallRule $rule)
    $ifaceType=@(Get-NetFirewallInterfaceTypeFilter -AssociatedNetFirewallRule $rule)
    foreach($filter in @(@{name='Application';count=$app.Count},@{name='Address';count=$addr.Count},@{name='Port';count=$port.Count},@{name='Service';count=$service.Count},@{name='Interface';count=$interface.Count},@{name='InterfaceType';count=$ifaceType.Count})){
      if($filter.count -ne 1){throw "Active firewall filter count mismatch: $($filter.name)=$($filter.count)"}
    }
    if($app[0].Program -ine $entry.path){throw 'Active firewall scope mismatch: Application.Program'}
    # Package is an optional Store package SID; this exact desktop Program was verified above.
    if(!(Test-UnrestrictedTransportField $app[0].Package)){throw 'Active firewall scope mismatch: Application.Package (expected empty or single Any)'}
    Assert-AnyFirewallField 'Address.LocalAddress' $addr[0].LocalAddress
    Assert-AnyFirewallField 'Address.RemoteAddress' $addr[0].RemoteAddress
    Assert-AnyFirewallField 'Port.Protocol' $port[0].Protocol
    foreach($field in @(@{name='Port.LocalPort';value=$port[0].LocalPort},@{name='Port.RemotePort';value=$port[0].RemotePort},@{name='Port.IcmpType';value=$port[0].IcmpType})){
      if(!(Test-UnrestrictedTransportField $field.value)){throw "Active firewall scope mismatch: $($field.name)"}
      if(@($field.value).Count -ne 1 -or $field.value -ine 'Any'){Write-Host "Active firewall $($field.name): absent under exact Protocol=Any (documented inapplicable condition)"}
    }
    Assert-AnyFirewallField 'Service.Service' $service[0].Service
    Assert-AnyFirewallField 'Interface.InterfaceAlias' $interface[0].InterfaceAlias
    Assert-AnyFirewallInterfaceType $ifaceType[0].InterfaceType
  }
}
function Assert-OwnedTreePlain([string]$OwnedRoot,[switch]$AllowExactPrivateLeaf) {
  # The sole temporarily inaccessible leaf belongs to the exact disposable
  # standard user. Never relax its ACL or skip the rest of worker-temp.
  $privateLeaf=[IO.Path]::GetFullPath((Join-Path $OwnedRoot 'worker-temp/scancore-native-owned'))
  $privateSeen=0
  $stack=[Collections.Generic.Stack[string]]::new();$stack.Push($OwnedRoot)
  while($stack.Count -gt 0){
    $dir=Get-Item -LiteralPath ($stack.Pop()) -Force -ErrorAction Stop
    if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Owned cleanup directory is a reparse point/non-directory'}
    foreach($item in (Get-ChildItem -LiteralPath $dir.FullName -Force -ErrorAction Stop)){
      if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Owned cleanup tree has a reparse point'}
      if($AllowExactPrivateLeaf -and [string]::Equals($item.FullName,$privateLeaf,[StringComparison]::OrdinalIgnoreCase)){
        if(!$item.PSIsContainer -or $item.Name -cne 'scancore-native-owned'){throw 'Exact private native leaf is not a plain case-exact directory'}
        $privateSeen++;if($privateSeen -ne 1){throw 'Duplicate exact native private leaf'};continue
      }
      if($item.PSIsContainer){$stack.Push($item.FullName);continue}
      $links=@(& fsutil.exe hardlink list $item.FullName)
      if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Owned cleanup file has unknown or multiple hardlinks'}
    }
  }
  if($AllowExactPrivateLeaf -and $privateSeen -ne 1){throw 'Exact private native leaf was not independently enumerated'}
}
function Assert-PrivateLeafAbsent([string]$OwnedRoot) {
  $temp=Get-Item -LiteralPath (Join-Path $OwnedRoot 'worker-temp') -Force -ErrorAction Stop
  if(!$temp.PSIsContainer -or ($temp.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Exact worker-temp is not a plain directory'}
  # Do not use Test-Path, which can return false for an inaccessible leaf.
  $rows=@(Get-ChildItem -LiteralPath $temp.FullName -Force -ErrorAction Stop)
  if(@($rows|Where-Object {$_.Name -ieq 'scancore-native-owned'}).Count){throw 'Exact private native leaf still present'}
}

function Assert-NoOwnedProcesses([string]$Account,[string]$ExpectedSid,[string]$OwnedRoot) {
 $byName=@(Get-Process -IncludeUserName -ErrorAction Stop)
 if(@($byName|Where-Object {$_.UserName -ieq $Account}).Count){throw 'Exact disposable account owns a process'}
 $session=[Diagnostics.Process]::GetCurrentProcess().SessionId
 $relevantNames=@('java.exe','javaw.exe','jrunscript.exe','keytool.exe','core-test.exe','pwsh.exe','powershell.exe')
 foreach($p in @(Get-CimInstance Win32_Process -ErrorAction Stop)){
  if([long]$p.ProcessId -eq $PID){continue} # exact elevated parent itself, not a worker
  $path=[string]$p.ExecutablePath;$command=[string]$p.CommandLine
  $ownedPath=$path.StartsWith(($OwnedRoot+'\'),[StringComparison]::OrdinalIgnoreCase)
  $ownedCommand=$command.IndexOf($OwnedRoot,[StringComparison]::OrdinalIgnoreCase) -ge 0
  if($ownedPath -or $ownedCommand){throw 'Exact disposable lab path or command survived'}
  $sameSession=($null -eq $p.SessionId -or [int]$p.SessionId -eq $session)
  $relevant=$sameSession -and ([string]$p.Name -iin $relevantNames)
  # Query every record where possible, to catch exact SID even if executable
  # and commandline unavailable. Unknown relevant process is not absence.
  $owner=$null
  try{$owner=Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction Stop}catch{if($relevant){throw 'Cannot prove ownership of relevant same-session process'}}
  if($null -eq $owner -or $owner.ReturnValue -ne 0 -or [string]::IsNullOrWhiteSpace([string]$owner.Sid)){
   if($relevant){throw 'Unknown relevant process owner; retain exact disposable lab'}
   continue # unrelated protected global process, not a relevant program/path/session
  }
  if($owner.Sid -ceq $ExpectedSid){throw 'Exact disposable SID still owns a process'}
 }
}
function Assert-File([string]$Path,[string]$Sha,[long]$Length=-1) {
 $file=Get-Item -LiteralPath $Path -Force
 if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($Length -ge 0 -and $file.Length -ne $Length) -or (Get-FileHash -LiteralPath $Path).Hash.ToLowerInvariant() -cne $Sha){throw 'Exact prepared/evidence file mismatch'}
 $links=@(& fsutil.exe hardlink list $file.FullName)
 if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Exact file must have one link'}
}
function Assert-Stage([string]$Directory) {
 $runtime=Join-Path $Directory 'reader-scancore-runtime'
 Assert-OwnedTreePlain $runtime
 $mf=Join-Path $runtime 'manifest.json';Assert-File $mf $runtimeSha 36193
 $m=Get-Content -LiteralPath $mf -Raw|ConvertFrom-Json
 if(@($m.files).Count -ne 247 -or @($m.classpath).Count -ne 62 -or $m.mainClass -cne 'com.mediumdev.scancore.host.desktop.MainKt'){throw 'Exact source-built runtime cohort'}
 $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($r in $m.files){$rel=[string]$r.path;if($rel -cnotmatch '^(?:jre|host|licenses)/[A-Za-z0-9._+/@-]+$' -or @($rel.Split('/')|Where-Object {$_ -in @('','.','..') -or $_.EndsWith('.')}).Count -or !$seen.Add($rel)){throw 'Unsafe runtime manifest relative path'};Assert-File (Join-Path $runtime $rel) $r.sha256 $r.bytes}
 if(@(Get-ChildItem -LiteralPath $runtime -File -Recurse -Force).Count -ne 248){throw 'Extra runtime file'}
 $fixture=Join-Path $Directory 'scancore-fixture';Assert-File (Join-Path $fixture "$fixtureSha.jar") $fixtureSha 7494
 Assert-File (Join-Path $fixture 'fixture.json') '327bffbc7e76bc0f0a56d7ad3fe4260a771d2c6f67d7bae2846313d0f102e8b6'
 Assert-File (Join-Path $fixture "$ProbeSha256.jar") $ProbeSha256 4114
 if(@(Get-ChildItem -LiteralPath $fixture -File -Recurse -Force).Count -ne 3){throw 'Unexpected authored source inputs'}
 Assert-File (Join-Path $Directory 'producer-receipt.json') 'b20d9aeeb5866c41e547a0a631632487579ee37ee207b133c0a2a04a2f6d32ec' 663
 $receipt=Get-Content -LiteralPath (Join-Path $Directory 'producer-receipt.json') -Raw|ConvertFrom-Json
 if($receipt.runtimeManifestSha256 -cne $runtimeSha -or $receipt.fixtureJarSha256 -cne $fixtureSha -or $receipt.compiledSha256 -cne 'b5ca6c53c051d7a14e9bb1497e10a4d02b087915fddae60e28e5685a25bc3d5d' -or $receipt.nativeLaunchProven){throw 'Exact source-only producer receipt'}
}
function Read-ExactLog([string]$Path) {
 $f=Get-Item -LiteralPath $Path -Force
 if($f.PSIsContainer -or $f.Length -lt 1 -or $f.Length -gt 65536 -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Bounded standard-worker evidence'}
 $links=@(& fsutil.exe hardlink list $f.FullName);if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Unsafe evidence links'}
 Get-Content -LiteralPath $Path -Raw
}
# Parent-owned exclusive loopback witness, no outbound provider and no firewall exemption.
function Assert-PositiveLoopback($Server) {
 if($Server.Pending()){throw 'Unplanned connection to exact parent listener'}
 $client=[Net.Sockets.TcpClient]::new([Net.Sockets.AddressFamily]::InterNetwork)
 $accepted=$null
 try{
  $task=$client.ConnectAsync([Net.IPAddress]::Loopback,49327)
  if(!$task.Wait(2000) -or !$client.Connected -or !$Server.Pending()){throw 'Independent positive listener control failed'}
  $accepted=$Server.AcceptTcpClient()
  if(!$accepted.Client.RemoteEndPoint.Equals($client.Client.LocalEndPoint) -or !$accepted.Client.LocalEndPoint.Equals($client.Client.RemoteEndPoint)){throw 'Unexpected positive-control peer'}
 }finally{if($accepted){$accepted.Dispose()};$client.Dispose()}
 if($Server.Pending()){throw 'Unplanned connection after positive control'}
}
Assert-Stage $prepared
try {
 $password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'aA!9') -AsPlainText -Force
 $user=New-LocalUser -Name $name -Password $password -Description 'Disposable TSUGI Scancore authored native QA'
 $sid=$user.SID.Value
 $users=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545');$admins=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
 if(@(Get-LocalGroupMember -SID $users|Where-Object {$_.SID.Value -ceq $sid}).Count -eq 0){Add-LocalGroupMember -SID $users -Member $user}
 if(@(Get-LocalGroupMember -SID $admins|Where-Object {$_.SID.Value -ceq $sid}).Count){throw 'Standard user unexpectedly elevated'}
 if(Test-Path -LiteralPath $root){throw 'Disposable root reused'}
 New-Item -ItemType Directory -Path $root|Out-Null
 & icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ('*'+$sid+':(OI)(CI)RX')|Out-Null
 if($LASTEXITCODE -ne 0){throw 'Disposable root ACL failed'}
 foreach($leaf in @('reader-scancore-runtime','scancore-fixture','producer-receipt.json')){Copy-Item -LiteralPath (Join-Path $prepared $leaf) -Destination (Join-Path $root $leaf) -Recurse}
 Assert-Stage $root
 foreach($d in @('worker-temp','worker-evidence')){
  $dir=Join-Path $root $d;New-Item -ItemType Directory -Path $dir|Out-Null
  & icacls.exe $dir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ('*'+$sid+':(OI)(CI)M')|Out-Null
  if($LASTEXITCODE -ne 0){throw 'Exact private root ACL'}
 }
 $test=Join-Path $root 'core-test.exe';Copy-Item -LiteralPath $TestBinary -Destination $test;Assert-File $test $TestSha256
 $workerPath=Join-Path $root 'native-worker.ps1';$workerSource=Join-Path $PSScriptRoot 'native-worker.ps1';Copy-Item -LiteralPath $workerSource -Destination $workerPath;Assert-File $workerPath (Get-FileHash -LiteralPath $workerSource).Hash.ToLowerInvariant()
 $javaRoot=Join-Path $root "worker-temp/scancore-native-owned/reader-scancore-runtime/$generation/jre/bin"
 # Exact prospective native destination paths; no wildcard rule or capability.
 foreach($path in @($test)+( @('java.exe','javaw.exe','jrunscript.exe','keytool.exe')|ForEach-Object {Join-Path $javaRoot $_})){
  $path=[IO.Path]::GetFullPath($path)
  $rule=New-NetFirewallRule -DisplayName ('TSUGI Scancore native QA block '+[Guid]::NewGuid().ToString('N')) -PolicyStore PersistentStore -Direction Outbound -Program $path -Action Block -Profile Any -Enabled True -Protocol Any -LocalAddress Any -RemoteAddress Any -InterfaceType Any
  $rules+=@(@{name=$rule.Name;path=$path})
 }
 Assert-ActiveFirewall
 $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,49327)
 $listener.ExclusiveAddressUse=$true;$listener.Start(4);Assert-PositiveLoopback $listener
 $parentSession=[Diagnostics.Process]::GetCurrentProcess().SessionId
 $inputPath=Join-Path $root 'worker-input.json'
 @{format=1;fixture_only=$true;root=$root;workerSid=$sid;parentSession=$parentSession;hash=$TestSha256;probeSha=$ProbeSha256}|ConvertTo-Json|Set-Content -LiteralPath $inputPath -Encoding utf8
 $credential=[System.Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name",$password)
 $worker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+$workerPath+'"'),'-InputFile',('"'+$inputPath+'"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
 $observed=$null
 for($i=0;$i -lt 80 -and !$worker.HasExited;$i++){
  $r=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid -and $_.Loaded -and !$_.Special});if($r.Count -eq 1){$observed=$r[0];break};Start-Sleep -Milliseconds 250
 }
 if(!$observed){throw 'Actual loaded standard profile not observed'}
 $profileKey="HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
 $profileRecord=Get-ItemProperty -LiteralPath $profileKey
 $profilePath=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$profileRecord.ProfileImagePath))
 if([IO.Path]::GetFullPath([string]$observed.LocalPath) -ine $profilePath -or !(Test-Path -LiteralPath "Registry::HKEY_USERS\$sid")){throw 'Exact standard profile mismatch'}
 if(!$worker.WaitForExit(480000)){throw 'Standard worker timeout; retained'}
 if($listener.Pending()){throw "Unplanned direct child connection"};Assert-PositiveLoopback $listener
 Assert-ActiveFirewall;Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root
 if($worker.ExitCode -ne 0){throw "Standard authored native worker failed: $($worker.ExitCode); no success artifact"}
 Assert-OwnedTreePlain $root -AllowExactPrivateLeaf;Assert-Stage $root;Assert-File $test $TestSha256
 $tokenFile=Join-Path $root 'worker-evidence/standard-token.json';$proof=(Read-ExactLog $tokenFile)|ConvertFrom-Json
 if($proof.admin -or $proof.sid -cne $sid -or $proof.session -ne $parentSession -or $proof.station -cne 'WinSta0' -or $proof.desktop -cne 'Default'){throw 'Missing genuine standard token proof'}
 $log=Join-Path $root 'worker-evidence/native-test.log';$raw=Read-ExactLog $log
 foreach($line in @('ACTUAL_WINDOWS_NATIVE_SCANCORE_LAUNCH_RELAY_GREEN images=4 outer=13 ask=10 child_exit=0','ACTUAL_WINDOWS_NATIVE_SCANCORE_BLOCKED_PIPE_CANCEL_JOB0_GREEN')){if([regex]::Matches($raw,'(?m)^'+[regex]::Escape($line)+'\r?$').Count -ne 1){throw 'Missing exact native terminal witness'}}
 $probeOutcomes=[regex]::Matches($raw,'(?m)^ACTUAL_WINDOWS_NATIVE_SCANCORE_HOSTILE_SOCKET_NO_CONNECTION_JOB0_GREEN outcome=(socket-exception|bounded-timeout)\r?$')
 if($probeOutcomes.Count -ne 1){throw 'Exact authored raw socket result required'}
 $probeOutcome=$probeOutcomes[0].Groups[1].Value
 if([regex]::Matches($raw,'(?m)^ordinary fixture process: zero-cap low nonadmin exact AppContainer; three proved pipe handles; decoy absent\r?$').Count -ne 3 -or [regex]::Matches($raw,'(?m)^ordinary fixture process exit0; Job active0 naturally\r?$').Count -ne 2){throw 'Exact three native child tokens and two natural reaps required'}
 if([regex]::Matches($raw,'(?m)^authored native exact profile has no loopback exemption\r?$').Count -ne 6){throw 'Exact before/after loopback exemption witnesses required'}
 if([regex]::Matches($raw,'(?m)^test result: ok\. 1 passed; 0 failed; 0 ignored; 0 measured; [0-9]+ filtered out; finished in [0-9.]+s\r?$').Count -ne 1){throw 'Exact single ignored test summary'}
 $images=@(@{name='actual-cycle-1-slot-0.png';sha='2b878251c2f1d673ea7c213791372c95a5725b5c37035464576ffa1d506240d2'},@{name='actual-cycle-1-slot-1.png';sha='a8c2edb0a07c10c6466ef3b7990ff15aaff8eb613d8d5c1e91422da54ed765ae'},@{name='actual-cycle-1-slot-2.png';sha='5726d7ed9a2c5a92c4dbf028cd583f5f16ad4c228438e8d16f6b538075add2b9'},@{name='actual-cycle-2-slot-1.png';sha='a8c2edb0a07c10c6466ef3b7990ff15aaff8eb613d8d5c1e91422da54ed765ae'})
 foreach($i in $images){$p=Join-Path "$root/worker-evidence" $i.name;Assert-File $p $i.sha}
 # Receipts and independent controls have all passed before the owner can
 # remove its private native leaf. Parent cannot traverse that leaf by design.
 $tokenSha=(Get-FileHash -LiteralPath $tokenFile).Hash.ToLowerInvariant()
 $logSha=(Get-FileHash -LiteralPath $log).Hash.ToLowerInvariant()
 $workerSha=(Get-FileHash -LiteralPath $workerSource).Hash.ToLowerInvariant()
 Assert-File $workerPath $workerSha
 Assert-ActiveFirewall;Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root
 if($listener.Pending()){throw 'Unplanned direct child connection before owner cleanup'}
 Write-Host 'ACTUAL_NATIVE_FIXTURE_RECEIPTS_VALIDATED; exact standard-owner cleanup pending'
 $cleanupInput=Join-Path $root 'cleanup-input.json'
 $cleanupProof=Join-Path $root 'worker-evidence/cleanup-proof.json'
 $cleanupGo=Join-Path $root 'cleanup-go.txt';$cleanupPending=Join-Path $root 'cleanup-go.pending'
 if((Test-Path -LiteralPath $cleanupInput) -or (Test-Path -LiteralPath $cleanupProof) -or (Test-Path -LiteralPath $cleanupGo) -or (Test-Path -LiteralPath $cleanupPending)){throw 'Cleanup authorization/receipt already exists'}
 $cleanupNonce=[Guid]::NewGuid().ToString('N')
 @{format=1;fixture_only=$true;mode='Cleanup';root=$root;workerSid=$sid;parentSession=$parentSession;hash=$TestSha256;profilePath=$profilePath;nonce=$cleanupNonce}|ConvertTo-Json|Set-Content -LiteralPath $cleanupInput -Encoding utf8
 $cleanupInputSha=(Get-FileHash -LiteralPath $cleanupInput).Hash.ToLowerInvariant()
 $cleanupWorker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+$workerPath+'"'),'-Mode','Cleanup','-InputFile',('"'+$cleanupInput+'"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
 $cleanupObserved=$null
 for($n=0;$n -lt 80 -and !$cleanupWorker.HasExited;$n++){
   $r=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid -and $_.Loaded -and !$_.Special});if($r.Count -eq 1){$cleanupObserved=$r[0];break};Start-Sleep -Milliseconds 250
 }
 if(!$cleanupObserved -or [IO.Path]::GetFullPath([string]$cleanupObserved.LocalPath) -ine $profilePath -or !(Test-Path -LiteralPath "Registry::HKEY_USERS\$sid")){throw 'Exact loaded owner-cleanup profile not observed'}
 # Authorize deletion only after this second exact loaded profile observation.
 # Same-volume rename publishes a complete parent-owned 32-byte nonce.
 [IO.File]::WriteAllBytes($cleanupPending,[Text.Encoding]::ASCII.GetBytes($cleanupNonce))
 Move-Item -LiteralPath $cleanupPending -Destination $cleanupGo -ErrorAction Stop
 $cleanupGoSha=(Get-FileHash -LiteralPath $cleanupGo).Hash.ToLowerInvariant()
 if(!$cleanupWorker.WaitForExit(180000)){throw 'Exact private owner cleanup timeout; retained'}
 Assert-ActiveFirewall;Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root
 if($listener.Pending()){throw 'Unplanned direct child connection during owner cleanup'}
 if($cleanupWorker.ExitCode -ne 0){throw "Exact standard-owner cleanup failed: $($cleanupWorker.ExitCode); retained"}
 # Independently enumerate the accessible parent, then restore the original
 # full-tree validation with no exception. Immutable bytes and original
 # proof must remain exactly the same after owner cleanup.
 Assert-PrivateLeafAbsent $root;Assert-OwnedTreePlain $root;Assert-Stage $root
 Assert-File $test $TestSha256;Assert-File $workerPath $workerSha;Assert-File $cleanupInput $cleanupInputSha;Assert-File $cleanupGo $cleanupGoSha 32
 Assert-File $tokenFile $tokenSha;Assert-File $log $logSha
 $cleanupReceipt=(Read-ExactLog $cleanupProof)|ConvertFrom-Json
 if($cleanupReceipt.schema -ne 1 -or $cleanupReceipt.admin -or $cleanupReceipt.sid -cne $sid -or $cleanupReceipt.session -ne $parentSession -or $cleanupReceipt.station -cne 'WinSta0' -or $cleanupReceipt.desktop -cne 'Default' -or $cleanupReceipt.privateLeafRemoved -ne $true -or $cleanupReceipt.parentAuthorizationConfirmed -ne $true -or $cleanupReceipt.filesChecked -lt 1 -or $cleanupReceipt.filesChecked -gt 8192 -or $cleanupReceipt.directoriesChecked -lt 1 -or $cleanupReceipt.directoriesChecked -gt 2048){throw 'Missing exact standard-owner private cleanup receipt'}
 foreach($i in $images){$p=Join-Path "$root/worker-evidence" $i.name;Assert-File $p $i.sha;Copy-Item -LiteralPath $p -Destination $Output}
 # Do not publish raw process stdout; exact fixed terminal lines only.
 Copy-Item -LiteralPath $tokenFile -Destination $Output
 Copy-Item -LiteralPath $cleanupProof -Destination $Output
 $profileRows=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid})
 for($i=0;$i -lt 20 -and @($profileRows|Where-Object Loaded).Count -ne 0;$i++){Start-Sleep -Milliseconds 500;$profileRows=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid})}
 if($profileRows.Count -ne 1 -or @($profileRows|Where-Object {$_.Loaded -or $_.Special -or [IO.Path]::GetFullPath([string]$_.LocalPath) -ine $profilePath}).Count -or (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid")){throw 'Exact worker profile remains loaded/changed'}
 foreach($p in $profileRows){$p|Remove-CimInstance -ErrorAction Stop}
 Remove-LocalUser -SID $user.SID -ErrorAction Stop
 if(@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid}).Count -or @(Get-LocalUser|Where-Object {$_.SID.Value -ceq $sid}).Count -or (Test-Path -LiteralPath $profileKey) -or (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid") -or (Test-Path -LiteralPath $profilePath)){throw 'Exact profile/account removal not verified'}
 Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root
 Assert-OwnedTreePlain $root;Assert-ActiveFirewall;Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop
 if(Test-Path -LiteralPath $root){throw 'Owned fixture root survives'}
 $terminal=@{schema=1;fixtureOnly=$true;source=$env:GITHUB_SHA;run=$env:GITHUB_RUN_ID;attempt=$env:GITHUB_RUN_ATTEMPT;actualStandardToken=$true;actualNativeLauncher=$true;actualNativeDecodedImages=4;outerSequence=13;askSequence=10;normalChildExit=0;blockedReadCancelled=$true;independentRawSocketNoConnection=$true;rawSocketOutcome=$probeOutcome;positiveControlBefore=$true;positiveControlAfter=$true;noUnplannedConnection=$true;exactProfilesNoLoopbackExemption=$true;actualNativeChildren=3;testBinarySha256=$TestSha256;runtimeManifestSha256=$runtimeSha;fixtureSha256=$fixtureSha;probeSha256=$ProbeSha256;installedProduct=$false;directProviderRequests=0;disposableAccountProfileRemoved=$true;disposableRootRemoved=$true;ownedNativePrivateTreeRemovedByStandardOwner=$true;allChildProcessesReaped=$true;productionActivation=$false}
 $success=$true
}finally{
 if($listener){$listener.Stop()}
 if($success){foreach($entry in $rules){Remove-NetFirewallRule -PolicyStore PersistentStore -Name $entry.name -ErrorAction Stop;foreach($s in @('PersistentStore','ActiveStore')){if(@(Get-NetFirewallRule -PolicyStore $s -ErrorAction Stop|Where-Object {$_.Name -ceq $entry.name}).Count){throw 'Exact rule removal not verified'}}}}
 else{Write-Host 'Retaining disposable root/account/firewall to hosted runner teardown after uncertain completion.'}
}
if(!$success -or !$terminal){throw 'Missing terminal acceptance'}
$terminal|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Output 'terminal.json') -Encoding utf8
