# Disposable standard-account test parent. Never run on a user PC.
param([Parameter(Mandatory)][string]$Repo,[Parameter(Mandatory)][string]$Stage,
      [Parameter(Mandatory)][string]$Runtime,[Parameter(Mandatory)][string]$Javac,
      [Parameter(Mandatory)][string]$Output,[Parameter(Mandatory)][string]$CompiledProxy,[Parameter(Mandatory)][string]$CompiledProxySha256)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Disposable hosted Windows CI only'}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Elevated hosted parent required'}
$repo=(Resolve-Path -LiteralPath $Repo).Path;$stage=(Resolve-Path -LiteralPath $Stage).Path;$runtime=(Resolve-Path -LiteralPath $Runtime).Path
$scripts=Join-Path $repo 'tools/reader-detached-qa'
$containedScripts=Join-Path $scripts 'contained'
. (Join-Path $containedScripts 'prepare-contained-stage.ps1')
. (Join-Path $containedScripts 'contained-receipt-validator.ps1')
if($CompiledProxySha256 -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $CompiledProxy).Hash.ToLowerInvariant() -cne $CompiledProxySha256){throw 'Exact same-run compiled QA proxy required'}
if(Test-Path -LiteralPath $Output){throw 'Fresh evidence root required'};New-Item -ItemType Directory -Path $Output|Out-Null
$r=Get-Content -LiteralPath "$stage/stage-receipt.json" -Raw|ConvertFrom-Json
if($r.classpath.Count -ne 14 -or $r.pack.platform -cne 'win32'){throw 'Exact detached stage required'}
$mf=Join-Path $runtime 'manifest.json'
if((Get-FileHash -LiteralPath $mf).Hash.ToLowerInvariant() -cne 'fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'){throw 'Exact accepted shared JRE manifest required'}
$m=Get-Content -LiteralPath $mf -Raw|ConvertFrom-Json
$entropy=[Guid]::NewGuid().ToString('N');$name='tsugired'+$entropy.Substring(0,10)
$root=Join-Path $env:SystemDrive "TSUGI-REDO-QA-$entropy"
$worker=$null;$user=$null;$owned=$false;$rules=@();$success=$false;$terminal=$null
# For Protocol=Any the CIM provider can omit TCP/UDP ports and ICMP types,
# which are protocol-specific conditions. Accept only the explicit wildcard
# or a genuinely empty value for those three inapplicable fields. Other
# filter scopes remain strict and unknown representations fail closed.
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
  if($rules.Count -ne 4){throw "Exact four active program blocks required"}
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
function Assert-OwnedTreePlain([string]$OwnedRoot) {
  $stack=[Collections.Generic.Stack[string]]::new();$stack.Push($OwnedRoot)
  while($stack.Count -gt 0){
    $dir=Get-Item -LiteralPath ($stack.Pop()) -Force
    if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Owned cleanup directory is a reparse point/non-directory'}
    foreach($item in (Get-ChildItem -LiteralPath $dir.FullName -Force)){
      if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Owned cleanup tree has a reparse point'}
      if($item.PSIsContainer){$stack.Push($item.FullName);continue}
      $links=@(& fsutil.exe hardlink list $item.FullName)
      if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Owned cleanup file has unknown or multiple hardlinks'}
    }
  }
}
# Read only the fixed standalone proxy stderr selected by a validated
# worker failure receipt, after firewall and exact owned process reaping.
# Every emitted label is one of the static require() literals from the
# already-reviewed native QA proxy/controller. Never print raw stderr.
function Write-ContainedProxyStderrDiagnostic([string]$OwnedEvidenceDirectory,[string]$WorkerStage) {
  try {
    $filename=switch -CaseSensitive ($WorkerStage){
      'probe-link' {'link.stderr.log'}
      'probe-denied' {'inventory-denied.stderr.log'}
      'probe-inventory' {'inventory.stderr.log'}
      default {throw 'Not a standalone proxy stage'}
    }
    $dir=Get-Item -LiteralPath $OwnedEvidenceDirectory -Force
    if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid evidence directory'}
    $file=Get-Item -LiteralPath (Join-Path $dir.FullName $filename) -Force
    if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 65536){throw 'Invalid bounded standalone stderr'}
    $links=@(& fsutil.exe hardlink list $file.FullName)
    if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Invalid standalone stderr link'}
    $stream=[IO.File]::Open($file.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try{
      if($stream.Length -lt 1 -or $stream.Length -gt 65536){throw 'Invalid bounded standalone stderr'}
      $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false,$true))
      try{$body=$reader.ReadToEnd()}finally{$reader.Dispose()}
    }finally{$stream.Dispose()}
    # Exact static strings, not exception messages obtained from the worker.
    $labels=@(
      'ACL entry'
      'QA SID'
      'QA data ACL'
      'QA launcher identity'
      'SHA algorithm'
      'SHA finish'
      'SHA hash'
      'SHA object length'
      'SHA update'
      'Winsock startup'
      'absolute manifest-owned bundle'
      'actual JVM child PID'
      'actual detached child exit'
      'actual elevated derivation parent'
      'actual image load mitigation flags'
      'actual loopback configuration'
      'actual output pipe EOF'
      'actual parent or worker token'
      'actual standard worker'
      'actual stderr pipe EOF'
      'admins SID'
      'all and only four exact principals'
      'all contained proxy streams completed'
      'assign owned job'
      'attributes'
      'attributes entry'
      'attributes size'
      'bounded authored output'
      'bounded authored stderr'
      'bounded owned pipe write'
      'canonical data root'
      'canonical final path'
      'casefold unique stage directory'
      'child exit'
      'complete manifest'
      'created token'
      'duplicate exact child handle'
      'exact ACL principals'
      'exact ACL rights'
      'exact Java loopback denial receipt'
      'exact Java loopback outcome receipt'
      'positive control nonblocking'
      'positive control connect bound'
      'positive control connect result'
      'positive control source tuple'
      'positive control destination tuple'
      'positive control accept bound'
      'positive control accepted exact peer'
      'positive control accepted exact destination'
      'exact QA probe mode'
      'exact contained manifest digest'
      'exact derived profile'
      'exact detached Redo QA classpath'
      'exact detached Redo QA inputs'
      'exact detached Redo QA mode'
      'exact detached test expected exit'
      'exact disposable launcher root'
      'exact final path (no alias/reparse)'
      'exact loopback address'
      'exact low label'
      'exact manifest SHA'
      'exact manifest SHA syntax'
      'exact native source launch mode'
      'exact native terminal agent'
      'exact one QA mode'
      'exact ordinary manifest'
      'exact owned profile'
      'exact profile removed'
      'exact redirected file EOF'
      'exact same user SID and session'
      'exact stage inventory'
      'exact stage/data owner and DACL'
      'exact staged SHA-256'
      'exact staged bytes'
      'exact startup gate'
      'exact startup gate timeout'
      'exact startup input transport'
      'exact startup pipe EOF'
      'exact thin native classpath'
      'exact thin probe classpath'
      'exact thin probe classpath path'
      'exact unique manifest identity'
      'exclusive owned listener'
      'explicit allow only'
      'explicit low mandatory label'
      'fixed detached Redo QA mode'
      'fixed exact detached command'
      'fresh containment receipt'
      'fresh exact disposable profile'
      'fresh exact low data directory'
      'genuine non-elevated medium parent'
      'interactive parent session'
      'kernel object identity controls'
      'label entry'
      'loaded KernelBase'
      'local control'
      'local listener'
      'loopback configuration API'
      'loopback configuration API symbol'
      'loopback only listener'
      'manifest TSV bounds'
      'manifest TSV fields'
      'manifest TSV open'
      'manifest bounds'
      'manifest directory bound'
      'manifest entry'
      'manifest owned digest'
      'manifest-owned directory'
      'manifest-owned file'
      'manifest-owned native classpath'
      'native input EOF'
      'native input read'
      'native input total bound'
      'no contained loopback connection observed'
      'no exact profile loopback exemption'
      'no trailing standalone probe input'
      'nonblocking local witness'
      'one process job'
      'ordinary detached fixture timeout'
      'ordinary detached fixture wrong exit or active Job'
      'ordinary directory'
      'ordinary fixture timeout'
      'ordinary fixture unclean exit or Job'
      'ordinary single-link pinned file'
      'ordinary suspended process'
      'owned argument quote'
      'owned cancellation reaped'
      'owned job'
      'owned proxy standard stream'
      'parent token'
      'pin staged directory'
      'pin staged file'
      'positive control accepted'
      'positive loopback control'
      'private parent handles'
      'protected stage/data DACL'
      'public runtime SID'
      'read exact startup gate'
      'resume exact suspension'
      'separate QA diagnostics from protocol'
      'separate immutable/writable roots'
      'separate native source immutable/private roots'
      'staged file length'
      'staged ordinary object'
      'staged relative path'
      'stderr already transferred'
      'stdin already transferred'
      'stdout already transferred'
      'system directory'
      'three inherited exact objects and no decoy'
      'three pipes'
      'token flag'
      'token info'
      'token info bound'
      'trusted ACL SID'
      'unexpected staged directory'
      'unexpected staged file'
      'unlisted decoy'
      'verify staged file'
      'zero-cap exact low nonadmin child'
    )
    $events=@();$milestones=@();$childStatus=$null;$javaObservations=@();$javaPhases=@();$launcherObservations=@();$wsaObservation=$null
    foreach($line in ($body -split '\r?\n')){
      if($line -cmatch '^ordinary-controller: ([ -~]{1,100}) Win32=([0-9]{1,10})$'){
        $label=$Matches[1];$code=[uint64]$Matches[2]
        if($label -cin $labels -and $code -le [uint32]::MaxValue){
          if($events.Count -lt 4){$events+=@(@{label=$label;code=$code})}
        }
      }elseif(!$childStatus -and $line -cmatch '^REDO_QA_CHILD_STATUS reason=(wrong-exit|not-drained) expected=(0|2) actual=([0-9]{1,10}) queried=(0|1) active=([0-9]{1,10})$'){
        $reason=$Matches[1];$expected=[uint32]$Matches[2];$actual=[uint64]$Matches[3];$queried=[uint32]$Matches[4];$active=[uint64]$Matches[5]
        if($actual -le [uint32]::MaxValue -and $active -le [uint32]::MaxValue -and ($queried -eq 1 -or $active -eq 0) -and (($reason -ceq 'wrong-exit') -eq ($actual -ne $expected))){
          $childStatus=@{reason=$reason;expected=$expected;actual=$actual;queried=$queried;active=$active}
        }
      }elseif(!$wsaObservation -and $line -cmatch '^REDO_QA_WSA_OBSERVATION source=(mapped|unrecognized|unknown) code=([0-9]{1,5}) op=(connect|getsockopt|select|socket|setsocketopt|setsockopt|ioctlsocket|bind|getsockname|getpeername|no-detail|listen|accept|poll|shutdown|send|recv|fast-loopback|bare|unknown) shape=(plain|exact-endpoint) type=(socket|connect|bind|no-route|other) stack=(connect|poll-connect|socket|other)$'){
        $source=$Matches[1];$code=[uint32]$Matches[2];$op=$Matches[3];$shape=$Matches[4];$type=$Matches[5];$stack=$Matches[6]
        if($code -le 65535 -and (($source -ceq 'unknown' -and $code -eq 0 -and $op -ceq 'unknown') -or ($source -cne 'unknown' -and $code -gt 0 -and $op -cne 'unknown'))){
          $wsaObservation=@{source=$source;code=$code;op=$op;shape=$shape;type=$type;stack=$stack}
        }
      }elseif($line -cmatch '^REDO_QA_JAVA_OBSERVATION (permission-getsockopt|permission-select|permission-no-detail|permission-socket|socket-other|denial-receipt|bounded-timeout-receipt|main-socket-timeout|main-socket-exception|main-target-exception|main-reflection-exception|main-linkage-error|main-argument-error|main-state-error|main-security-error|main-other|unclassified)$'){
        if($javaObservations.Count -lt 3 -and $Matches[1] -cnotin $javaObservations){$javaObservations+=@($Matches[1])}
      }elseif($line -cmatch '^REDO_QA_JAVA_PHASE_OBSERVATION (main-entered|arguments-verified|target-dispatch)$'){
        if($Matches[1] -cnotin $javaPhases){$javaPhases+=@($Matches[1])}
      }elseif($line -cmatch '^REDO_QA_LAUNCHER_OBSERVATION (vm-initialization|vm-create|vm-fatal|main-class-not-found|launcher-jni|launcher-open|launcher-find|launcher-load|launcher-load-jvm|launcher-load-java|launcher-runtime|launcher-home|launcher-missing|launcher-jvm-type)$'){
        if($launcherObservations.Count -lt 3 -and $Matches[1] -cnotin $launcherObservations){$launcherObservations+=@($Matches[1])}
      }elseif($line -cmatch '^verified immutable authored bundle [0-9]{1,4} files, [0-9]{1,12} bytes$'){
        $milestones+=@('bundle-pinned')
      }elseif($line -ceq 'actual mitigation: NoRemote=1 NoLowLabel=1 PreferSystem32=1; same user SID/session'){
        $milestones+=@('child-mitigation')
      }elseif($line -ceq 'ordinary fixture process: zero-cap low nonadmin exact AppContainer; three proved pipe handles; decoy absent'){
        $milestones+=@('child-resumed')
      }elseif($line -cmatch '^ordinary detached fixture actual exit (0|2); Job active0 naturally$'){
        $milestones+=@('child-reaped')
      }
    }
    foreach($event in $events){Write-Host "Contained proxy fixed failure site: $($event.label); Win32 observation: $($event.code)"}
    if($childStatus){
      $activeText=if($childStatus.queried -eq 1){[string]$childStatus.active}else{'query-failed'}
      Write-Host "Contained child failure observation: reason=$($childStatus.reason); expected=$($childStatus.expected); actual=$($childStatus.actual); active=$activeText"
    }
    if($wsaObservation){Write-Host "Contained Java Winsock mapping observation: source=$($wsaObservation.source); code=$($wsaObservation.code); op=$($wsaObservation.op); shape=$($wsaObservation.shape); type=$($wsaObservation.type); stack=$($wsaObservation.stack)"}
    if($javaPhases.Count){Write-Host "Contained Java phase observations: $($javaPhases -join ', ')"}
    if($javaObservations.Count){Write-Host "Contained Java failure observations: $($javaObservations -join ', ')"}
    if($launcherObservations.Count){Write-Host "Contained launcher failure observations: $($launcherObservations -join ', ')"}
    $unique=@($milestones|Select-Object -Unique)
    if($unique.Count){Write-Host "Contained proxy observed diagnostic milestones: $($unique -join ', ')"}
    if(!$events.Count){Write-Host 'Contained proxy stderr contained no allowlisted failure site'}
  }catch{Write-Host 'Contained proxy stderr unavailable or rejected'}
}

# Failure-only diagnostics are untrusted worker evidence, not acceptance proof.
# Print a bounded allowlisted receipt only after observing process exit.
function Write-WorkerFailureDiagnostic([string]$OwnedRoot,[int]$WorkerExit) {
  Write-Host "Standard worker exit code: $WorkerExit"
  try {
    $dir=Get-Item -LiteralPath (Join-Path $OwnedRoot 'worker-evidence') -Force
    if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe failure directory'}
    $file=Get-Item -LiteralPath (Join-Path $dir.FullName 'failure-diagnostic.json') -Force
    if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 1024){throw 'Unsafe failure receipt'}
    $links=@(& fsutil.exe hardlink list $file.FullName)
    if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Unsafe failure receipt links'}
    $stream=[IO.File]::Open($file.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try{
      if($stream.Length -lt 1 -or $stream.Length -gt 1024){throw 'Unsafe failure receipt length'}
      $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false,$true))
      try{$proof=$reader.ReadToEnd()|ConvertFrom-Json -AsHashtable -Depth 3}finally{$reader.Dispose()}
    }finally{$stream.Dispose()}
    $stages=@('input','token','profile','environment','immutable-hashes','stage-identity','classpath','immutable-access','fixture-hashes','fixture-classpath','jvm-environment','probe-setup','probe-link','probe-denied','probe-inventory','inventory-validation','native-environment','test-baseline','test-registry','test-session','temp-reap','success-receipt','contained-inputs','contained-profile-create','contained-standalone-receipts','contained-final-receipts','contained-profile-remove')
    if($proof -isnot [System.Collections.IDictionary] -or $proof.Count -ne 4 -or @('schema','stage','scriptLine','childExit'|Where-Object {!$proof.Contains($_)}).Count -ne 0 -or $proof.schema -isnot [long] -or $proof.schema -ne 1 -or $proof.stage -isnot [string] -or $proof.stage -cnotin $stages -or $proof.scriptLine -isnot [long] -or $proof.scriptLine -lt 0 -or $proof.scriptLine -gt 10000 -or ($null -ne $proof.childExit -and ($proof.childExit -isnot [long] -or $proof.childExit -lt [int]::MinValue -or $proof.childExit -gt [int]::MaxValue))){throw 'Invalid failure receipt shape'}
    $child=if($null -eq $proof.childExit){'not-observed'}else{[string]$proof.childExit}
    Write-Host "Standard worker failure stage: $($proof.stage); worker script line: $($proof.scriptLine); child exit: $child"
    if($proof.childExit -eq 125 -and $proof.stage -cin @('probe-link','probe-denied','probe-inventory')){Write-ContainedProxyStderrDiagnostic $dir.FullName $proof.stage}
  }catch{Write-Host 'Standard worker failure receipt unavailable or rejected'}
}
function Assert-NoOwnedProcesses([string]$Account,[string]$ExpectedSid,[string]$OwnedRoot,[string]$Java,[string]$NativeExe){
  $processes=@(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -ieq $Java -or $_.ExecutablePath -ieq $NativeExe -or $_.ExecutablePath -ieq (Join-Path $OwnedRoot "contained-stage/jre/bin/java.exe") -or $_.ExecutablePath -ieq (Join-Path $OwnedRoot "redo-contained.exe") -or ($_.CommandLine -like "*$OwnedRoot*" -and $_.ProcessId -ne $PID)})
  if($processes.Count -ne 0 -or @(Get-Process -IncludeUserName|Where-Object {$_.UserName -ieq $Account}).Count -ne 0){throw 'Owned SID account or fixture process still active'}
  # The elevated hosted parent also queries native owner SID for visible
  # processes, including any whose account lookup changed after removal.
  foreach($process in (Get-CimInstance Win32_Process)){
    try{$owner=Invoke-CimMethod -InputObject $process -MethodName GetOwnerSid -ErrorAction Stop}catch{continue}
    if($owner.ReturnValue -eq 0 -and $owner.Sid -ceq $ExpectedSid){throw 'Exact disposable SID still owns a process'}
  }

}
try {
  $password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'aA!9') -AsPlainText -Force
  $user=New-LocalUser -Name $name -Password $password -Description 'Disposable TSUGI detached Reader authored QA'
  $sid=$user.SID.Value
  $users=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545');$admins=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
  if(@(Get-LocalGroupMember -SID $users|Where-Object {$_.SID.Value -ceq $sid}).Count -eq 0){Add-LocalGroupMember -SID $users -Member $user}
  if(@(Get-LocalGroupMember -SID $admins|Where-Object {$_.SID.Value -ceq $sid}).Count -ne 0){throw 'Standard user unexpectedly elevated'}
  if(Test-Path -LiteralPath $root){throw 'Disposable root reused'};New-Item -ItemType Directory -Path $root|Out-Null;$owned=$true
  & icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*${sid}:(OI)(CI)RX"|Out-Null
  if($LASTEXITCODE -ne 0){throw 'Disposable root ACL failed'}
  foreach($d in @('worker-temp','worker-evidence')){New-Item -ItemType Directory -Path (Join-Path $root $d)|Out-Null;& icacls.exe (Join-Path $root $d) /grant:r "*${sid}:(OI)(CI)M"|Out-Null;if($LASTEXITCODE -ne 0){throw 'Private worker root ACL failed'}}
  # Only exact copied JRE, split stage and authored QA sources/test binary. No
  # Suwayomi/Mihon server, additional host, or user profile is copied.
  Copy-Item -LiteralPath "$runtime/jre" -Destination $root -Recurse
  $jreRows=@($m.files|Where-Object {$_.path -clike 'jre/*'})
  if($jreRows.Count -eq 0 -or @(Get-ChildItem -LiteralPath "$root/jre" -File -Recurse).Count -ne $jreRows.Count){throw 'Copied JRE file count'}
  foreach($f in $jreRows){
    $path=Get-Item -LiteralPath (Join-Path $root $f.path)
    if($path.PSIsContainer -or ($path.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $path.Length -ne $f.bytes -or (Get-FileHash -LiteralPath $path.FullName).Hash.ToLowerInvariant() -cne $f.sha256){throw 'Copied JRE bytes differ'}
  }
  $java=Join-Path $root 'jre/bin/java.exe'
  Copy-Item -LiteralPath $stage -Destination "$root/split" -Recurse
  $copy=Join-Path $root 'split'
  if(@(Get-ChildItem -LiteralPath $copy -File -Recurse).Count -ne 15){throw 'Unexpected copied split files'}
  $stageHash=(Get-FileHash -LiteralPath "$stage/stage-receipt.json").Hash.ToLowerInvariant()
  if((Get-FileHash -LiteralPath "$copy/stage-receipt.json").Hash.ToLowerInvariant() -cne $stageHash){throw 'Copied stage receipt changed'}
  $cp=@(foreach($row in $r.classpath){$file=Get-Item -LiteralPath (Join-Path $copy $row.path);if($file.Length -ne $row.bytes -or (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant() -cne $row.sha256){throw 'Copied split bytes differ'};$file.FullName})
  # The compiler is pinned build tooling, never the runtime under test.
  $classes=Join-Path $root 'qa-classes';New-Item -ItemType Directory -Path $classes|Out-Null
  & $Javac -proc:none --release 17 -encoding UTF-8 -cp ($cp -join ';') -d $classes "$containedScripts/ContainedRedoProbe.java" "$scripts/DetachedOfflineSessionMain.java" "$repo/packages/desktop/scripts/read-runtime/redo-package/PackageLinkage.java"
  if($LASTEXITCODE -ne 0){throw 'Exact authored Java fixture compile failed'}
  $fixtureClasses=@(Get-ChildItem -LiteralPath $classes -File -Recurse|ForEach-Object {@{path=[IO.Path]::GetRelativePath($classes,$_.FullName);sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant()}})
  $expectedClasses=@('ContainedRedoProbe.class','DetachedOfflineSessionMain.class','org/tsugi/reader/redo/qa/PackageLinkage.class')
  $actualClasses=@($fixtureClasses|ForEach-Object {$_.path.Replace('\','/')})
  if($fixtureClasses.Count -ne 3 -or @(Compare-Object @($expectedClasses|Sort-Object) @($actualClasses|Sort-Object) -CaseSensitive).Count){throw 'Expected three exact test-only authored classes'}
  $proxy=Join-Path $root 'redo-contained.exe';Copy-Item -LiteralPath $CompiledProxy -Destination $proxy
  if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $CompiledProxySha256){throw 'Exact compiled QA proxy copy required'}
  $validator=Join-Path $root 'contained-receipt-validator.ps1';Copy-Item -LiteralPath (Join-Path $containedScripts 'contained-receipt-validator.ps1') -Destination $validator
  $validatorHash=(Get-FileHash -LiteralPath $validator).Hash.ToLowerInvariant()
  $contained=Prepare-ContainedStage $root $sid $CompiledProxySha256 $jreRows $r.classpath $fixtureClasses
  if((Get-FileHash -LiteralPath $contained.java).Hash.ToLowerInvariant() -cne (Get-FileHash -LiteralPath $java).Hash.ToLowerInvariant()){throw 'Contained JVM is not the exact original shared runtime'}
  Push-Location (Join-Path $repo 'packages/desktop')
  try {
    $messages=cargo test --locked -p aiostreams-desktop-core --features native-reader --lib --no-run --message-format json-render-diagnostics
    if($LASTEXITCODE -ne 0){$messages|ForEach-Object {try {$msg=$_|ConvertFrom-Json;if($msg.reason -eq 'compiler-message' -and $msg.message.level -eq 'error'){$msg.message.rendered|Write-Host}}catch{}};throw 'Native Reader test compile failed'}
    $bins=@($messages|ForEach-Object {try {$_|ConvertFrom-Json}catch{}}|Where-Object {$_.reason -eq 'compiler-artifact' -and $_.target.name -eq 'aiostreams_desktop_core' -and $_.profile.test -eq $true -and $_.executable})
    if($bins.Count -ne 1){throw 'Expected one native core test executable'}
    $original=[string]$bins[0].executable
  }finally{Pop-Location}
  $exe=Join-Path $root 'native-tests.exe';Copy-Item -LiteralPath $original -Destination $exe
  $testHash=(Get-FileHash -LiteralPath $original).Hash.ToLowerInvariant()
  if((Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant() -cne $testHash){throw 'Exact native test executable copy mismatch'}
  Copy-Item -LiteralPath "$scripts/windows-qa.ps1" -Destination "$root/worker.ps1"
  # Both copied runtime executable and native test executable blocked before
  # any probe or test starts. Firewall remains on if cleanup uncertain.
  foreach($path in @($java,$contained.java,$exe,$proxy)){
    $rule=New-NetFirewallRule -DisplayName ('TSUGI detached QA block '+[Guid]::NewGuid().ToString('N')) -PolicyStore PersistentStore -Direction Outbound -Program $path -Action Block -Profile Any -Enabled True -Protocol Any -LocalAddress Any -RemoteAddress Any -InterfaceType Any
    $rules+=@(@{name=$rule.Name;path=$path})
    if($rule.Enabled -ne 'True' -or $rule.Action -ne 'Block' -or $rule.Direction -ne 'Outbound' -or (Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $rule).Program -ine $path){throw 'Exact no-egress firewall could not be verified'}
  }
  Assert-ActiveFirewall
  $parentSession=[Diagnostics.Process]::GetCurrentProcess().SessionId
  $inputPath=Join-Path $root 'input.json'
  @{schema=1;root=$root;sid=$sid;parentSession=$parentSession;stageReceiptSha256=$stageHash;testSha256=$testHash;javaSha256=(Get-FileHash -LiteralPath $java).Hash.ToLowerInvariant();fixtureClasses=$fixtureClasses;containedProxySha256=$CompiledProxySha256;containedManifestSha256=$contained.manifestSha;containedValidatorSha256=$validatorHash}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $inputPath -Encoding utf8
  $credential=[System.Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name",$password)
  Assert-ActiveFirewall
  $worker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+"$root/worker.ps1"+'"'),'-InputFile',('"'+$inputPath+'"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
  # Observe the actual OS-loaded profile while the exact standard worker runs.
  $observed=$null
  for($i=0;$i -lt 80 -and !$worker.HasExited;$i++){
    $rows=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid -and $_.Loaded -and !$_.Special})
    if($rows.Count -eq 1){$observed=$rows[0];break}
    Start-Sleep -Milliseconds 250
  }
  if(!$observed){throw 'Could not verify actual loaded standard SID profile while worker running'}
  $profileKey="HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
  $profileRecord=Get-ItemProperty -LiteralPath $profileKey
  $profilePath=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$profileRecord.ProfileImagePath))
  if([IO.Path]::GetFullPath([string]$observed.LocalPath) -ine $profilePath -or !(Test-Path -LiteralPath "Registry::HKEY_USERS\$sid") -or !(Test-Path -LiteralPath $profilePath -PathType Container)){throw 'Standard SID actual profile identity mismatch'}
  if(!$worker.WaitForExit(480000)){throw 'Standard worker timeout; retain disposable root and firewall'}
  Assert-ActiveFirewall
  if($worker.ExitCode -ne 0){
    try{Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root $java $exe;Write-WorkerFailureDiagnostic $root $worker.ExitCode}catch{Write-Host "Standard worker exit code: $($worker.ExitCode); failure diagnostics withheld because reaping could not be verified"}
    throw 'Standard worker failed'
  }
  # Verify actual standard SID and all known copied executables are reaped
  # before reading any worker-controlled success evidence.
  Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root $java $exe
  if((Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant() -cne $testHash -or (Get-FileHash -LiteralPath "$copy/stage-receipt.json").Hash.ToLowerInvariant() -cne $stageHash){throw 'Worker immutable binary/receipt changed'}
  foreach($row in $r.classpath){$file=Get-Item -LiteralPath (Join-Path $copy $row.path);if($file.Length -ne $row.bytes -or (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant() -cne $row.sha256){throw 'Worker split bytes changed'}}
  foreach($f in $jreRows){$file=Get-Item -LiteralPath (Join-Path $root $f.path);if($file.Length -ne $f.bytes -or (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant() -cne $f.sha256){throw 'Worker JRE changed'}}
  foreach($f in $fixtureClasses){if((Get-FileHash -LiteralPath (Join-Path $classes $f.path)).Hash.ToLowerInvariant() -cne $f.sha256){throw 'Worker authored fixture changed'}}

  if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $CompiledProxySha256 -or (Get-FileHash -LiteralPath "$root/contained-manifest.tsv").Hash.ToLowerInvariant() -cne $contained.manifestSha -or (Get-FileHash -LiteralPath $validator).Hash.ToLowerInvariant() -cne $validatorHash){throw 'Exact contained inputs changed'}
  foreach($row in $contained.rows){
    $file=Get-Item -LiteralPath (Join-Path "$root/contained-stage" $row.path) -Force
    if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -ne $row.bytes -or (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant() -cne $row.sha256){throw 'Contained stage bytes changed'}
  }
  $containmentReceipts=@(Assert-ContainedReceipts $root 5)
  $proof=Get-Content -LiteralPath "$root/worker-evidence/qa-receipt.json" -Raw|ConvertFrom-Json
  if($proof.sid -cne $sid -or $proof.admin -or !$proof.profileLoaded -or $proof.actualProfile -ine $profilePath -or !$proof.nativeRegistry -or !$proof.nativeAuthoredDecodeResume -or !$proof.containedProfileRemoved -or $proof.containedReceiptCount -ne 5 -or !$proof.workerTempEmpty -or $proof.liveProviderRequests -or $proof.productionActivation -or $proof.testSha256 -cne $testHash -or $proof.stageReceiptSha256 -cne $stageHash){throw 'Missing exact genuine standard-worker proof'}
  Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root $java $exe
  if(@(Get-ChildItem -LiteralPath "$root/worker-temp" -Force).Count -ne 0){throw 'Actual worker temp cleanup not verified'}
  # Export only fixed stage proof and authored test logs; raw inventory, classpath,
  # input, user profile and private paths are not deliverable artifacts.
  foreach($f in @('qa-receipt.json','baseline-registry.stdout.log','baseline-registry.stderr.log','actual-registry.stdout.log','actual-registry.stderr.log','actual-session.stdout.log','actual-session.stderr.log')){Copy-Item -LiteralPath "$root/worker-evidence/$f" -Destination $Output}
  foreach($file in $containmentReceipts){Copy-Item -LiteralPath $file.FullName -Destination $Output}
  Copy-Item -LiteralPath "$copy/stage-receipt.json" -Destination $Output
  $profileRows=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid})
  for($i=0;$i -lt 20 -and @($profileRows|Where-Object Loaded).Count -ne 0;$i++){Start-Sleep -Milliseconds 500;$profileRows=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid})}
  if($profileRows.Count -ne 1 -or @($profileRows|Where-Object {$_.Loaded -or $_.Special -or [IO.Path]::GetFullPath([string]$_.LocalPath) -ine $profilePath}).Count -ne 0 -or (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid")){throw 'Worker profile still loaded/special/changed'}
  foreach($p in $profileRows){$p|Remove-CimInstance -ErrorAction Stop}
  Remove-LocalUser -SID $user.SID -ErrorAction Stop
  if(@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid}).Count -ne 0 -or @(Get-LocalUser|Where-Object {$_.SID.Value -ceq $sid}).Count -ne 0 -or (Test-Path -LiteralPath $profileKey) -or (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid") -or (Test-Path -LiteralPath $profilePath)){throw 'Exact standard profile/account not removed'}
  Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root $java $exe
  Assert-OwnedTreePlain $root
  Assert-ActiveFirewall
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop
  if(Test-Path -LiteralPath $root){throw 'Owned fixture root remains'}
  $terminal=@{schema=1;source=$env:GITHUB_SHA;run=$env:GITHUB_RUN_ID;attempt=$env:GITHUB_RUN_ATTEMPT;actualStandardToken=$true;allChildProcessesReaped=$true;disposableRootRemoved=$true;disposableAccountProfileRemoved=$true;workerProofSha256=(Get-FileHash -LiteralPath "$Output/qa-receipt.json").Hash.ToLowerInvariant();noNetworkFirewallVerified=$true;containedReceiptCount=5;productionActivation=$false}
  $success=$true
}finally{
  if($success){
    foreach($entry in $rules){
      Remove-NetFirewallRule -PolicyStore PersistentStore -Name $entry.name -ErrorAction Stop
      foreach($store in @('PersistentStore','ActiveStore')){
        if(@(Get-NetFirewallRule -PolicyStore $store -ErrorAction Stop|Where-Object {$_.Name -ceq $entry.name}).Count -ne 0){throw 'Exact firewall rule deletion not verified'}
      }
    }
  }else{Write-Host 'Retaining disposable root/account/firewall until runner teardown: complete cleanup not verified.'}
}
if(!$success -or !$terminal){throw 'No terminal cleanup proof'}
$terminal.firewallRulesRemoved=$true
$terminal|ConvertTo-Json|Set-Content -LiteralPath "$Output/parent-receipt.json" -Encoding utf8
