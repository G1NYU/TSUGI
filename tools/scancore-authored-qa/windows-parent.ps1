# Disposable hosted authored-only QA parent. Never on a user PC.
param([Parameter(Mandatory)][string]$Prepared,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$PreparedManifestSha256,
 [Parameter(Mandatory)][string]$Output,[Parameter(Mandatory)][string]$CompiledProxy,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$CompiledProxySha256)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Disposable hosted Windows CI only'}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Elevated hosted parent required'}
$prepared=(Resolve-Path -LiteralPath $Prepared).Path
if((Get-FileHash -LiteralPath $CompiledProxy).Hash.ToLowerInvariant() -cne $CompiledProxySha256){throw 'Exact same-run compiled proxy required'}
if(Test-Path -LiteralPath $Output){throw 'Fresh evidence root required'};New-Item -ItemType Directory -Path $Output|Out-Null
$entropy=[Guid]::NewGuid().ToString('N');$name='tsugisc'+$entropy.Substring(0,10)
$root=Join-Path $env:SystemDrive "TSUGI-SCANCORE-QA-$entropy"
$worker=$null;$user=$null;$rules=@();$success=$false;$terminal=$null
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

function Assert-Prepared([string]$Directory,[string]$MovedStageRoot="") {
 $mf=Join-Path $Directory 'all-inputs.tsv'
 if((Get-FileHash -LiteralPath $mf).Hash.ToLowerInvariant() -cne $PreparedManifestSha256){throw 'Exact same-run prepared input manifest'}
 $rows=@(Get-Content -LiteralPath $mf -Encoding utf8)
 if($rows.Count -lt 250 -or $rows.Count -gt 30000){throw 'Bounded prepared input count'}
 $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($line in $rows){
  $p=$line.Split([char]9)
  if($p.Count -ne 3 -or $p[0] -cnotmatch '^[A-Za-z0-9_.+ /@-]{1,250}$' -or $p[0].StartsWith('/') -or ($p[0].Split('/')|Where-Object {$_ -in @('','.','..') -or $_.EndsWith('.') -or $_.EndsWith(' ')}) -or $p[1] -cnotmatch '^\d{1,12}$' -or $p[2] -cnotmatch '^[a-f0-9]{64}$' -or !$seen.Add($p[0])){throw 'Invalid exact prepared file row'}
  $base=if($MovedStageRoot -and $p[0].StartsWith("contained-stage/")){$MovedStageRoot}else{$Directory}
  $file=Get-Item -LiteralPath (Join-Path $base $p[0]) -Force
  if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -ne [long]$p[1] -or (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant() -cne $p[2]){throw 'Prepared input bytes mismatch'}
 }
 $actual=@(Get-ChildItem -LiteralPath $Directory -File -Recurse -Force|Where-Object {$_.FullName -cne $mf})
 $actualPaths=@($actual|ForEach-Object {[IO.Path]::GetRelativePath($Directory,$_.FullName).Replace('\','/')})
 if($MovedStageRoot){$actualPaths+=@(Get-ChildItem -LiteralPath (Join-Path $MovedStageRoot 'contained-stage') -File -Recurse -Force|ForEach-Object {[IO.Path]::GetRelativePath($MovedStageRoot,$_.FullName).Replace('\','/')})}
 if($actualPaths.Count -ne $seen.Count -or @($actualPaths|Where-Object {!$seen.Contains($_)}).Count){throw 'Unexpected prepared file cohort'}
 Assert-OwnedTreePlain $Directory
}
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
    $stages=@('input','hosted-guard','token','proxy-hash','environment','create-profile','control-setup','control','renderer','remove-profile','control-unclassified-after-renderer')
    if($proof -isnot [System.Collections.IDictionary] -or $proof.Count -ne 4 -or @('schema','stage','scriptLine','childExit'|Where-Object {!$proof.Contains($_)}).Count -ne 0 -or $proof.schema -isnot [long] -or $proof.schema -ne 1 -or $proof.stage -isnot [string] -or $proof.stage -cnotin $stages -or $proof.scriptLine -isnot [long] -or $proof.scriptLine -lt 0 -or $proof.scriptLine -gt 10000 -or ($null -ne $proof.childExit -and ($proof.childExit -isnot [long] -or $proof.childExit -lt [int]::MinValue -or $proof.childExit -gt [int]::MaxValue))){throw 'Invalid failure receipt shape'}
    $child=if($null -eq $proof.childExit){'not-observed'}else{[string]$proof.childExit}
    Write-Host "Standard worker failure stage: $($proof.stage); worker script line: $($proof.scriptLine); child exit: $child"
  }catch{Write-Host 'Standard worker failure receipt unavailable or rejected'}
}

# The proxy phase stream is untrusted failure-only evidence, never success proof.
# Fixed path/size/one link/strict UTF8/exact ordered prefix; no child stderr.
function Write-NativeFailurePhases([string]$OwnedRoot) {
  $common=@('entry','token','exemption')
  $run=@('run-gate','run-exemption','manifest','stage-acl','sentinel','data','listener','launch','relay','post-witness','post-stage','post-sentinel','classify','receipt')
  foreach($mode in @('create-profile','control','reading','remove-profile')){
    try{
      $dir=Get-Item -LiteralPath (Join-Path $OwnedRoot 'worker-evidence') -Force
      if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe failure directory'}
      $path=Join-Path $dir.FullName ("native-"+$mode+"-phases.txt")
      if(!(Test-Path -LiteralPath $path)){continue}
      $file=Get-Item -LiteralPath $path -Force
      if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 1024){throw 'Unsafe phase file'}
      $links=@(& fsutil.exe hardlink list $file.FullName)
      if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Unsafe failure phase links'}
      $stream=[IO.File]::Open($file.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
      try{
        if($stream.Length -lt 1 -or $stream.Length -gt 1024){throw 'Unsafe phase length'}
        $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false,$true))
        try{$raw=$reader.ReadToEnd()}finally{$reader.Dispose()}
      }finally{$stream.Dispose()}
      if(!$raw.EndsWith("`n") -or $raw -cmatch '[^a-z\-\n]'){throw 'Invalid native phase characters'}
      $lines=@($raw.Substring(0,$raw.Length-1).Split([char]10))
      $expected=if($mode -ceq 'create-profile'){$common+@('profile-create','profile-created')}elseif($mode -ceq 'remove-profile'){$common+@('profile-remove','profile-removed')}else{$common+$run}
      if($lines.Count -lt 1 -or $lines.Count -gt $expected.Count -or (($lines -join ':') -cne ($expected[0..($lines.Count-1)] -join ':'))){throw 'Invalid ordered phase prefix'}
      Write-Host "Native $mode last entered stage: $($lines[-1])"
    }catch{Write-Host "Native $mode phase record unavailable or rejected"}
  }
}

# Only exact, bounded, authored stage/exit traces. No raw proxy/adapter/browser output.
function Read-RelayDiagnostic([string]$OwnedRoot,[string]$Name,[int]$Cap) {
  $dir=Get-Item -LiteralPath (Join-Path $OwnedRoot 'worker-evidence') -Force
  if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe failure directory'}
  $path=Join-Path $dir.FullName $Name
  if(!(Test-Path -LiteralPath $path)){return $null}
  $file=Get-Item -LiteralPath $path -Force
  if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt $Cap){throw 'Unsafe relay evidence'}
  $links=@(& fsutil.exe hardlink list $file.FullName)
  if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Unsafe relay evidence links'}
  $stream=[IO.File]::Open($file.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try{
    if($stream.Length -lt 1 -or $stream.Length -gt $Cap){throw 'Unsafe relay evidence length'}
    $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false,$true))
    try{return $reader.ReadToEnd()}finally{$reader.Dispose()}
  }finally{$stream.Dispose()}
}
function Write-RelayFailureDiagnostics([string]$OwnedRoot) {
  $streams=@(
    @{name='native-reading-java-phases.txt';label='Actual Java';expected=@('file-denied','host-dispatch')},
    @{name='adapter-phases.txt';label='Python adapter';expected=@('manifest','proxy-launch','await-prelude','prelude-validated','hello','hello-validated','load','load-validated','ready','verify','shutdown','native-receipt','done')},
    @{name='renderer-phases.txt';label='Actual renderer';expected=@('setup','adapter-spawn','await-adapter','listen','bootstrap','chromium-launch','page-create','navigate','cover','series','chapter','first','middle','progress','reopen','last','assert-renderer','page-close','final-receipt','report-write')},
    @{name='renderer-cleanup-phases.txt';label='Renderer cleanup';expected=@('browser-close','server-close','adapter-eof','adapter-wait','adapter-exited')}
  )
  foreach($spec in $streams){
    try{
      $raw=Read-RelayDiagnostic $OwnedRoot $spec.name 1024
      if($null -eq $raw){continue}
      if(!$raw.EndsWith("`n") -or $raw -cmatch '[^a-z\-\n]'){throw 'Invalid relay phase characters'}
      $lines=@($raw.Substring(0,$raw.Length-1).Split([char]10));$expected=$spec.expected
      if($lines.Count -lt 1 -or $lines.Count -gt $expected.Count -or (($lines -join ':') -cne ($expected[0..($lines.Count-1)] -join ':'))){throw 'Invalid relay phase prefix'}
      Write-Host "$($spec.label) last entered stage: $($lines[-1])"
    }catch{Write-Host "$($spec.label) phase record unavailable or rejected"}
  }
  try{
    $raw=Read-RelayDiagnostic $OwnedRoot 'adapter-rpc.txt' 4096
    if($null -ne $raw){
      if(!$raw.EndsWith("`n") -or $raw -cmatch '[^a-z\-\n]'){throw 'Invalid RPC phase characters'}
      $lines=@($raw.Substring(0,$raw.Length-1).Split([char]10))
      $rpc=@('sent','timeout','callback','answered','invalid-frame','error-response','unexpected-response','prelude-timeout','proxy-running-before-kill')
      foreach($method in @('hello','load','search','details','chapters','pages','fetch-image','shutdown')){$rpc+=@("enter-$method","ok-$method","refused-$method")}
      if($lines.Count -lt 1 -or $lines.Count -gt 192 -or @($lines|Where-Object {$_ -cnotin $rpc}).Count){throw 'Invalid RPC phases'}
      Write-Host "Python adapter last RPC stages: $((@($lines|Select-Object -Last 8)) -join ',')"
    }
  }catch{Write-Host 'Python adapter RPC record unavailable or rejected'}
  try{
    $raw=Read-RelayDiagnostic $OwnedRoot 'adapter-wire.txt' 4096
    if($null -ne $raw){
      if(!$raw.EndsWith("`n") -or $raw -cmatch '[^a-z\-
]'){throw 'Invalid wire phase characters'}
      $lines=@($raw.Substring(0,$raw.Length-1).Split([char]10))
      if($lines.Count -lt 1 -or $lines.Count -gt 192 -or @($lines|Where-Object {$_ -cnotin @('prelude','json','eof','invalid')}).Count){throw 'Invalid wire phases'}
      Write-Host "Python adapter last wire stages: $((@($lines|Select-Object -Last 8)) -join ',')"
    }
  }catch{Write-Host 'Python adapter wire record unavailable or rejected'}
  foreach($name in @('adapter-exit.txt','proxy-exit.txt','proxy-before-kill.txt')){
    try{
      $raw=Read-RelayDiagnostic $OwnedRoot $name 16
      if($null -eq $raw){continue}
      if($raw -cnotmatch '^-?(0|[1-9][0-9]{0,9})\n$'){throw 'Invalid exit syntax'}
      $code=[long]$raw.Trim()
      if($code -lt [int]::MinValue -or $code -gt [uint32]::MaxValue){throw 'Invalid exit range'}
      $label=if($name -ceq 'adapter-exit.txt'){'Python adapter'}elseif($name -ceq 'proxy-before-kill.txt'){'Native reading proxy before kill'}else{'Native reading proxy'}
      Write-Host "$label observed process exit: $code"
    }catch{Write-Host 'Relay exit record unavailable or rejected'}
  }
}

# LOAD-specific failure only. Exact authored fixture cache names, no content
# reads, no arbitrary path/guest output. Called only after owned processes
# reaped, active firewall and immutable stage/executable hashes reverified.
function Write-LoadFailureDiagnostic([string]$OwnedRoot) {
  try {
    $record=Read-RelayDiagnostic $OwnedRoot 'load-error.txt' 96
    if($null -eq $record){return}
    if($record -cnotmatch '^([0-9]{3}):([a-z-]{1,32})\n$'){throw 'Invalid LOAD record'}
    $code=[int]$Matches[1];$category=$Matches[2]
    $allowed=@{
      400=@('request-shape');403=@('signer-untrusted','unsigned-package','signature-check','unsigned-entry','access-check-unavailable')
      404=@('package-missing');422=@('manifest-missing','source-missing','conversion-failed','source-type')
      426=@('library-version');500=@('conversion-save','runtime-error');501=@('unsupported-operation')
      502=@('io-error','network-unavailable');504=@('timeout')
    }
    if(!$allowed.ContainsKey($code) -or ($category -cne 'other-load-error' -and $category -cnotin $allowed[$code])){throw 'Invalid LOAD category'}
    Write-Host "LOAD RPC status: $code; category: $category"
    $pidText=Read-RelayDiagnostic $OwnedRoot 'load-proxy-pid.txt' 16
    if($null -eq $pidText){return}
    if($pidText -cnotmatch '^[1-9][0-9]{0,9}\n$' -or [long]$pidText.Trim() -gt [uint32]::MaxValue){throw 'Invalid LOAD proxy identity'}
    $dir=Join-Path $OwnedRoot 'worker-evidence'
    foreach($component in @(('contained-data-'+$pidText.Trim()),'host','jars')){
      if($component -ceq 'jars'){$jars=$true}
      else{$jars=$false}
      $dir=Join-Path $dir $component
      if(!(Test-Path -LiteralPath $dir)){
        if($jars){Write-Host 'LOAD private conversion directory: absent'}
        else{Write-Host 'LOAD cache progression unavailable'}
        return
      }
      $item=Get-Item -LiteralPath $dir -Force
      if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid LOAD cache ancestor'}
    }
    # Actual published converter 5 and exact verified authored JAR digest.
    # Inspect only the metadata of these three fixed files after reaping.
    $stem='com.tsugi.fixture.scancore-f028755cf2978da0-c6'
    $states=@()
    foreach($suffix in @('.jar.part','.jar','.meta')){
      $path=Join-Path $dir ($stem+$suffix)
      if(!(Test-Path -LiteralPath $path)){$states+='absent';continue}
      $file=Get-Item -LiteralPath $path -Force
      if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 8388608){throw 'Invalid LOAD cache object'}
      $links=@(& fsutil.exe hardlink list $file.FullName)
      if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Unsafe LOAD cache links'}
      $states+='present'
    }
    Write-Host "LOAD cache files: part=$($states[0]); jar=$($states[1]); metadata=$($states[2])"
  }catch{Write-Host 'LOAD failure diagnostic unavailable or rejected'}
}
function Assert-NoOwnedProcesses([string]$Account,[string]$ExpectedSid,[string]$OwnedRoot) {
 $byName=@(Get-Process -IncludeUserName -ErrorAction Stop)
 if(@($byName|Where-Object {$_.UserName -ieq $Account}).Count){throw 'Exact disposable account owns a process'}
 foreach($p in @(Get-CimInstance Win32_Process -ErrorAction Stop)){
  if($p.ExecutablePath -and $p.ExecutablePath.StartsWith(($OwnedRoot+'\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Exact copied program survived'}
  try{$owner=Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction Stop}catch{continue}
  if($owner.ReturnValue -eq 0 -and $owner.Sid -ceq $ExpectedSid){throw 'Exact disposable SID still owns a process'}
 }
}
function Assert-NativeReceipt([string]$Path) {
 $file=Get-Item -LiteralPath $Path -Force
 if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 1024){throw 'Invalid bounded native receipt'}
 $r=Get-Content -LiteralPath $Path -Raw|ConvertFrom-Json -AsHashtable
 $bools=@('fixtureOnly','zeroCap','lowNonAdmin','exemptionAbsent','sentinelDenied','sentinelUnchanged','positiveControlBefore','positiveControlAfter','noUnplannedConnection','jobActiveZero')
 $keys=$bools+@('schema','mode','proxyPid','javaPid','outcome')
 if($r.Count -ne $keys.Count -or @($keys|Where-Object {!$r.Contains($_)}).Count -or $r.schema -ne 1 -or $r.mode -cnotin @('control','reading') -or $r.proxyPid -isnot [long] -or $r.javaPid -isnot [long] -or $r.proxyPid -lt 1 -or $r.javaPid -lt 1 -or $r.proxyPid -eq $r.javaPid -or $file.Name -cne "scancore-receipt-$($r.proxyPid).json"){throw 'Wrong native receipt shape'}
 foreach($k in $bools){if($r[$k] -isnot [bool] -or !$r[$k]){throw 'Missing exact containment witness'}}
 if(($r.mode -ceq 'control' -and $r.outcome -cnotin @('permission-denied','bounded-timeout')) -or ($r.mode -ceq 'reading' -and $r.outcome -cne 'reading-complete')){throw 'Wrong exact outcome'}
 return $r
}
Assert-Prepared $prepared
try {
 $password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'aA!9') -AsPlainText -Force
 $user=New-LocalUser -Name $name -Password $password -Description 'Disposable TSUGI Scancore authored QA'
 $sid=$user.SID.Value
 $users=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545');$admins=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
 if(@(Get-LocalGroupMember -SID $users|Where-Object {$_.SID.Value -ceq $sid}).Count -eq 0){Add-LocalGroupMember -SID $users -Member $user}
 if(@(Get-LocalGroupMember -SID $admins|Where-Object {$_.SID.Value -ceq $sid}).Count){throw 'Standard user unexpectedly elevated'}
 if(Test-Path -LiteralPath $root){throw 'Disposable root reused'}
 New-Item -ItemType Directory -Path $root|Out-Null
 & icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ('*'+$sid+':(OI)(CI)RX')|Out-Null
 if($LASTEXITCODE -ne 0){throw 'Disposable root ACL failed'}
 $inputRoot=Join-Path $root 'input'
 Copy-Item -LiteralPath $prepared -Destination $inputRoot -Recurse
 Assert-Prepared $inputRoot
 $ordinaryExe=@(Get-ChildItem -LiteralPath "$inputRoot/tools" -File -Recurse -Force|Where-Object {$_.Extension -ieq '.exe'}|ForEach-Object {[IO.Path]::GetRelativePath($inputRoot,$_.FullName).Replace([char]92,[char]47).ToLowerInvariant()})
 if($ordinaryExe.Count -ne 3 -or @(Compare-Object @('tools/node/node.exe','tools/python/python.exe','tools/chrome/chrome.exe') @($ordinaryExe|Sort-Object) -CaseSensitive).Count){throw 'Exact three ordinary tool executables required'}
 foreach($d in @('worker-temp','worker-evidence','parent-only')){
  $dir=Join-Path $root $d;New-Item -ItemType Directory -Path $dir|Out-Null
  $access=if($d -ceq 'parent-only'){'RX'}else{'M'}
  & icacls.exe $dir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ('*'+$sid+':(OI)(CI)'+$access)|Out-Null
  if($LASTEXITCODE -ne 0){throw 'Exact parent/private root ACL'}
 }
 $sentinel=Join-Path $root 'parent-only/fixture-sentinel.txt'
 [IO.File]::WriteAllBytes($sentinel,[Text.Encoding]::ASCII.GetBytes(('TSUGI SCANCORE fixture sentinel v1'+[char]10)))
 if((Get-FileHash -LiteralPath $sentinel).Hash.ToLowerInvariant() -cne 'f18403c10eca4d6e6c402b9a054dbdede29457764b1f76c0477984acf74e547b'){throw 'Exact authored sentinel'}
 Move-Item -LiteralPath "$inputRoot/contained-stage" -Destination "$root/contained-stage"
 Copy-Item -LiteralPath "$inputRoot/contained-manifest.tsv" -Destination "$root/contained-manifest.tsv"
 if((Get-FileHash -LiteralPath "$root/contained-manifest.tsv").Hash.ToLowerInvariant() -cne 'a2768ac6c6e2d2c50acac2b920352716a273981bbff75cb4e660f9b969305f44'){throw 'Exact runtime stage manifest'}
 $proxy=Join-Path $root 'scancore-contained.exe';Copy-Item -LiteralPath $CompiledProxy -Destination $proxy
 if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $CompiledProxySha256){throw 'Exact proxy copy'}
 $appSid=(& $proxy derive-profile-sid).Trim()
 if($LASTEXITCODE -ne 0 -or $appSid -cnotmatch '^S-1-15-2-(\d+-){6}\d+$'){throw 'Exact derived AppContainer SID'}
 foreach($ancestor in @($root,(Join-Path $root 'worker-evidence'))){
  & icacls.exe $ancestor /grant:r ('*'+$appSid+':(X)')|Out-Null
  if($LASTEXITCODE -ne 0){throw 'Exact contained ancestor traverse'}
 }
 $staged=Get-Item -LiteralPath "$root/contained-stage"
 foreach($object in @($staged)+@(Get-ChildItem -LiteralPath $staged.FullName -Recurse -Force)){
  if($object.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'No stage reparse objects'}
  $inherit=if($object.PSIsContainer){'(OI)(CI)'}else{''}
  & icacls.exe $object.FullName /inheritance:r /grant:r ('*S-1-5-18:'+$inherit+'F') ('*S-1-5-32-544:'+$inherit+'F') ('*'+$sid+':'+$inherit+'F') ('*'+$appSid+':'+$inherit+'RX')|Out-Null
  if($LASTEXITCODE -ne 0){throw 'Exact protected stage DACL'}
  & icacls.exe $object.FullName /setowner ('*'+$sid)|Out-Null
  if($LASTEXITCODE -ne 0){throw 'Exact stage worker owner'}
 }
 $java=Join-Path $root 'contained-stage/jre/bin/java.exe'
 $node=Join-Path $inputRoot 'tools/node/node.exe'
 $python=Join-Path $inputRoot 'tools/python/python.exe'
 $chrome=Join-Path $inputRoot 'tools/chrome/chrome.exe'
 foreach($path in @($java,$proxy,$node,$python,$chrome)){
  if(!(Test-Path -LiteralPath $path -PathType Leaf)){throw 'Exact copied executable missing'}
  $rule=New-NetFirewallRule -DisplayName ('TSUGI Scancore QA block '+[Guid]::NewGuid().ToString('N')) -PolicyStore PersistentStore -Direction Outbound -Program $path -Action Block -Profile Any -Enabled True -Protocol Any -LocalAddress Any -RemoteAddress Any -InterfaceType Any
  $rules+=@(@{name=$rule.Name;path=$path})
 }
 Assert-ActiveFirewall
 $workerpath=Join-Path $inputRoot 'fixture/worker.ps1'
 $parentSession=[Diagnostics.Process]::GetCurrentProcess().SessionId
 $inputPath=Join-Path $root 'worker-input.json'
 @{root=$root;sid=$sid;parentSession=$parentSession;proxySha=$CompiledProxySha256}|ConvertTo-Json|Set-Content -LiteralPath $inputPath -Encoding utf8
 $credential=[System.Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name",$password)
 $worker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+$workerpath+'"'),'-InputFile',('"'+$inputPath+'"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
 $observed=$null
 for($i=0;$i -lt 80 -and !$worker.HasExited;$i++){
  $r=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid -and $_.Loaded -and !$_.Special})
  if($r.Count -eq 1){$observed=$r[0];break};Start-Sleep -Milliseconds 250
 }
 if(!$observed){throw 'Actual loaded standard profile not observed'}
 $profileKey="HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
 $profileRecord=Get-ItemProperty -LiteralPath $profileKey
 $profilePath=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$profileRecord.ProfileImagePath))
 if([IO.Path]::GetFullPath([string]$observed.LocalPath) -ine $profilePath -or !(Test-Path -LiteralPath "Registry::HKEY_USERS\$sid")){throw 'Exact standard profile mismatch'}
 if(!$worker.WaitForExit(480000)){throw 'Standard worker timeout; retained'}
 Assert-ActiveFirewall;Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root
 if($worker.ExitCode -ne 0){
   # Reaping and firewall were verified immediately above. Recheck immutable
   # inputs before reading any bounded failure-only evidence; never upload it.
   try{
     Assert-Prepared $inputRoot $root
     if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $CompiledProxySha256){throw 'Proxy changed'}
     Write-WorkerFailureDiagnostic $root $worker.ExitCode
     Write-NativeFailurePhases $root
     Write-RelayFailureDiagnostics $root
     Write-LoadFailureDiagnostic $root
   }catch{Write-Host "Standard worker exit code: $($worker.ExitCode); failure diagnostics withheld because immutable inputs could not be verified"}
   throw "Standard authored worker failed: $($worker.ExitCode); no success artifact"
 }
 Assert-OwnedTreePlain $root
 Assert-Prepared $inputRoot $root
 if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $CompiledProxySha256){throw 'Proxy changed'}
 $paths=@(Get-ChildItem -LiteralPath "$root/worker-evidence" -File -Filter 'scancore-receipt-*.json')
 if($paths.Count -ne 2){throw 'Exact two native receipts required'}
 $parsed=@(foreach($p in $paths){Assert-NativeReceipt $p.FullName})
 if(@($parsed|Where-Object {$_.mode -ceq 'control'}).Count -ne 1 -or @($parsed|Where-Object {$_.mode -ceq 'reading'}).Count -ne 1 -or @($parsed.proxyPid+$parsed.javaPid|Sort-Object -Unique).Count -ne 4){throw 'Distinct exact native child receipts'}
 $reportFile=Get-Item -LiteralPath "$root/worker-evidence/browser/testext.jar-receipt.json"
 if($reportFile.Length -lt 1 -or $reportFile.Length -gt 262144){throw 'Bounded browser receipt'}
 $report=Get-Content -LiteralPath $reportFile.FullName -Raw|ConvertFrom-Json
 foreach($k in @('exactCoverDecoded','allThreePages','resumeSameMiddle','stalePageRejectedWhileClosed','expiredImageRejected','exactOriginalPixelMatch')){if($report.browser.$k -isnot [bool] -or !$report.browser.$k){throw 'Exact browser witness required'}}
 foreach($k in @('fixtureOnly','nativeWorkerExitedCleanly','bothResponseTransformsExact','allContentSourceAndNetworkHeader','warmupDisabled')){if($report.host.$k -isnot [bool] -or !$report.host.$k){throw 'Exact host witness required'}}
 $expectedPixels=@('d0612675ab4899b8339fce04e6c6d7139231bcfceb4b1dfa395d46f171a95e03','e5907155047697ec178f3205920a8ac523e883b3080ad835286c528f2ff42e5d','e5907155047697ec178f3205920a8ac523e883b3080ad835286c528f2ff42e5d','ae777560ec281b70b65563b6b6a80fa46dbfbf1409fdda92241efc2aa213dd91')
 if($report.browser.coverPixelDigest -cne '74d80ddfd1452ebde48fb00c3b51d32df0e70491ab30ba8b4b03b6d7e65d09c6' -or @($report.browser.pixelDigests).Count -ne 4 -or (($report.browser.pixelDigests -join ':') -cne ($expectedPixels -join ':')) -or @($report.host.parentAuthoredCallbacks).Count -ne 14 -or $report.host.installedTsugiWindows -isnot [bool] -or $report.host.installedTsugiWindows){throw 'Exact source/renderer evidence'}
 $reading=@($parsed|Where-Object {$_.mode -ceq 'reading'})[0]
 if($report.host.nativeContainment.proxyPid -ne $reading.proxyPid -or $report.host.nativeContainment.javaPid -ne $reading.javaPid){throw 'Exact native/browser process receipt binding'}
 if(!$report.browser.exactCoverDecoded -or !$report.browser.allThreePages -or !$report.browser.resumeSameMiddle -or !$report.browser.stalePageRejectedWhileClosed -or !$report.browser.expiredImageRejected -or !$report.browser.exactOriginalPixelMatch -or !$report.host.nativeWorkerExitedCleanly -or !$report.host.bothResponseTransformsExact -or $report.host.sourceDerivedManifestSha -cne '5c6eddfbfeea62a72e213947bfd0a19dcb8ba8119d64e03575a5802498f09277' -or $report.host.runtimeArchiveSha -cne '674bd17fe9ec0b47826bb7a947b47d17e344bf382998770dd18a19160afed45f' -or $report.host.artifactSha -cne 'f028755cf2978da0ed92565e23412e235bc06cccbd0e721717c3e49d7bafcb2c' -or $report.host.directFixtureSocketRequests -ne 0){throw 'Mandatory actual authored image/visible resume receipt'}
 if((Get-FileHash -LiteralPath $sentinel).Hash.ToLowerInvariant() -cne 'f18403c10eca4d6e6c402b9a054dbdede29457764b1f76c0477984acf74e547b'){throw 'Parent sentinel changed'}
 foreach($p in $paths){Copy-Item -LiteralPath $p.FullName -Destination $Output}
 foreach($n in @('testext.jar-receipt.json','testext.jar-cover.png','testext.jar-page-0.png','testext.jar-page-1.png','testext.jar-page-1-reopen.png','testext.jar-page-2.png')){Copy-Item -LiteralPath "$root/worker-evidence/browser/$n" -Destination $Output}
 $profileRows=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid})
 for($i=0;$i -lt 20 -and @($profileRows|Where-Object Loaded).Count -ne 0;$i++){Start-Sleep -Milliseconds 500;$profileRows=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid})}
 if($profileRows.Count -ne 1 -or @($profileRows|Where-Object {$_.Loaded -or $_.Special -or [IO.Path]::GetFullPath([string]$_.LocalPath) -ine $profilePath}).Count -or (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid")){throw 'Exact worker profile remains loaded/changed'}
 foreach($p in $profileRows){$p|Remove-CimInstance -ErrorAction Stop}
 Remove-LocalUser -SID $user.SID -ErrorAction Stop
 if(@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $sid}).Count -or @(Get-LocalUser|Where-Object {$_.SID.Value -ceq $sid}).Count -or (Test-Path -LiteralPath $profileKey) -or (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid") -or (Test-Path -LiteralPath $profilePath)){throw 'Exact profile/account removal not verified'}
 Assert-NoOwnedProcesses "$env:COMPUTERNAME\$name" $sid $root
 Assert-OwnedTreePlain $root;Assert-ActiveFirewall;Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop
 if(Test-Path -LiteralPath $root){throw 'Owned fixture root survives'}
 $terminal=@{schema=1;fixtureOnly=$true;source=$env:GITHUB_SHA;run=$env:GITHUB_RUN_ID;attempt=$env:GITHUB_RUN_ATTEMPT;actualStandardToken=$true;containedReceiptCount=2;actualAuthoredRenderer=$true;installedProduct=$false;directProviderRequests=0;disposableAccountProfileRemoved=$true;disposableRootRemoved=$true;allChildProcessesReaped=$true;productionActivation=$false}
 $success=$true
}finally{
 if($success){foreach($entry in $rules){Remove-NetFirewallRule -PolicyStore PersistentStore -Name $entry.name -ErrorAction Stop;foreach($s in @('PersistentStore','ActiveStore')){if(@(Get-NetFirewallRule -PolicyStore $s -ErrorAction Stop|Where-Object {$_.Name -ceq $entry.name}).Count){throw 'Exact rule removal not verified'}}}}
 else{Write-Host 'Retaining disposable root/account/firewall to hosted runner teardown after uncertain completion.'}
}
if(!$success -or !$terminal){throw 'Missing terminal acceptance'}
$terminal|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Output 'terminal.json') -Encoding utf8

