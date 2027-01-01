# QA only: draft, not executed. Invoke solely on an expressly approved disposable hosted Windows runner.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$InputRoot,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ControllerSha,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$WorkerSha,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ProbeSha,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$LoaderControlSha
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Refuse non-disposable hosted Windows' }
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Parent requires administrator on disposable runner' }
$id=[guid]::NewGuid().ToString('N')
$user="aqa$($id.Substring(0,12))"
$root=Join-Path $env:SystemDrive "TsugiAidokuQA-$id"
$bin=Join-Path $root 'bin'
$requests=Join-Path $root 'requests'
$grants=Join-Path $root 'grants'
$receipts=Join-Path $root 'receipts'
$rules=[Collections.Generic.List[object]]::new()
$stages=[Collections.Generic.List[object]]::new()
$ranges=@('0.0.0.0-126.255.255.255','128.0.0.0-255.255.255.255','::/128','::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')
function Assert-PlainPath([string]$Path) {
    if (![IO.Path]::IsPathFullyQualified($Path) -or [IO.Path]::GetFullPath($Path) -cne $Path) { throw "Noncanonical path: $Path" }
    $item=Get-Item -LiteralPath $Path -Force
    while ($null -ne $item) {
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Reparse path: $($item.FullName)" }
        if ($item -is [IO.FileInfo]) { $item=$item.Directory } else { $item=$item.Parent }
    }
}
function Assert-Digest([string]$Path,[string]$Digest) {
    Assert-PlainPath $Path
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Digest) { throw "SHA mismatch: $Path" }
}
function Assert-SingleLink([string]$Path) {
    $links=@(& fsutil.exe hardlink list $Path)
    if ($LASTEXITCODE -ne 0 -or $links.Count -ne 1 -or [string]::IsNullOrWhiteSpace($links[0])) { throw "Unable to verify a single hardlink: $Path" }
}
function Assert-Firewall {
    $profiles=@(Get-NetFirewallProfile -PolicyStore ActiveStore)
    if ($profiles.Count -ne 3 -or @($profiles | Where-Object {$_.Enabled -ne 'True'}).Count -ne 0) { throw 'All active firewall profiles must be enabled' }
}
# Microsoft NetFirewallRule RemoteAddress supports numeric literal, range,
# CIDR and IPv4 dotted mask. Compare the exact set, not provider formatting.
function Convert-NumericFirewallAddress([string]$Text) {
    if ($Text -cmatch '^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$') {$bits=32}
    elseif ($Text.Contains(':') -and $Text -cmatch '^[0-9a-fA-F:]+$') {$bits=128}
    else {throw 'RemoteAddress contains a nonnumeric address'}
    $ip=$null
    if (![Net.IPAddress]::TryParse($Text,[ref]$ip)) {throw 'RemoteAddress contains an invalid literal'}
    $bytes=$ip.GetAddressBytes()
    if ($bytes.Length*8 -ne $bits) {throw 'RemoteAddress family mismatch'}
    $number=[bigint]0
    foreach($octet in $bytes) {$number=($number*256)+[int]$octet}
    [pscustomobject]@{Bits=$bits;Number=$number}
}
function Get-NumericAddressUnion($Values) {
    $entries=@($Values)
    if ($entries.Count -lt 1 -or $entries.Count -gt 512) {throw "RemoteAddress entry count invalid: $($entries.Count)"}
    $intervals=[Collections.Generic.List[object]]::new()
    for($i=0;$i -lt $entries.Count;$i++) {
        try {
            $text=$entries[$i]
            if ($text -isnot [string] -or $text.Length -lt 1 -or $text.Length -gt 128) {throw 'invalid entry'}
            $slash=$text.Split('/');$dash=$text.Split('-')
            if ($slash.Count -eq 2 -and $dash.Count -eq 1) {
                $left=Convert-NumericFirewallAddress $slash[0]
                if ($slash[1] -cmatch '^(?:0|[1-9][0-9]{0,2})$') {$prefix=[int]$slash[1]}
                elseif ($left.Bits -eq 32) {
                    $mask=Convert-NumericFirewallAddress $slash[1]
                    if ($mask.Bits -ne 32) {throw 'invalid IPv4 mask'}
                    $prefix=0;$seenZero=$false
                    for($bit=31;$bit -ge 0;$bit--) {
                        $one=($mask.Number -band ([bigint]1 -shl $bit)) -ne 0
                        if ($one) {if ($seenZero) {throw 'noncontiguous IPv4 mask'};$prefix++} else {$seenZero=$true}
                    }
                } else {throw 'invalid prefix'}
                if ($prefix -gt $left.Bits) {throw 'prefix exceeds family'}
                $block=[bigint]::Pow([bigint]2,($left.Bits-$prefix))
                $first=[bigint]::Divide($left.Number,$block)*$block
                $last=$first+$block-[bigint]1
            } elseif ($dash.Count -eq 2 -and $slash.Count -eq 1) {
                $left=Convert-NumericFirewallAddress $dash[0];$right=Convert-NumericFirewallAddress $dash[1]
                if ($left.Bits -ne $right.Bits -or $left.Number -gt $right.Number) {throw 'invalid range'}
                $first=$left.Number;$last=$right.Number
            } elseif ($slash.Count -eq 1 -and $dash.Count -eq 1) {
                $left=Convert-NumericFirewallAddress $text;$first=$left.Number;$last=$left.Number
            } else {throw 'invalid separators'}
            $intervals.Add([pscustomobject]@{Bits=$left.Bits;First=$first;Last=$last})
        } catch {throw "RemoteAddress numeric entry refused: index=$i count=$($entries.Count)"}
    }
    $merged=[Collections.Generic.List[object]]::new()
    foreach($row in ($intervals | Sort-Object Bits,First,Last)) {
        if ($merged.Count -eq 0) {$merged.Add($row);continue}
        $previous=$merged[$merged.Count-1]
        if ($previous.Bits -eq $row.Bits -and $row.First -le ($previous.Last+[bigint]1)) {
            if ($row.Last -gt $previous.Last) {$previous.Last=$row.Last}
        } else {$merged.Add($row)}
    }
    foreach($row in $merged) {"$($row.Bits):$($row.First.ToString([Globalization.CultureInfo]::InvariantCulture))-$($row.Last.ToString([Globalization.CultureInfo]::InvariantCulture))"}
}
function Assert-Rule($Record) {
    $rule=@(Get-NetFirewallRule -PolicyStore ActiveStore -Name $Record.Name -ErrorAction Stop)
    if ($rule.Count -ne 1) {throw "Expected exactly one active firewall rule"}
    $rule=$rule[0]
    if ($rule.Enabled -ne 'True' -or $rule.Action -ne 'Block' -or $rule.Direction -ne 'Outbound' -or $rule.Profile -ne 'Any') { throw 'Unexpected firewall policy' }
    $app=$rule|Get-NetFirewallApplicationFilter
    $addr=$rule|Get-NetFirewallAddressFilter
    $port=$rule|Get-NetFirewallPortFilter
    $service=$rule|Get-NetFirewallServiceFilter
    $iface=$rule|Get-NetFirewallInterfaceFilter
    $ifaceType=$rule|Get-NetFirewallInterfaceTypeFilter
    foreach($field in @('Application','Address','Port','Service','Interface','InterfaceType')) {
        $filter=switch ($field) { 'Application' {$app} 'Address' {$addr} 'Port' {$port} 'Service' {$service} 'Interface' {$iface} 'InterfaceType' {$ifaceType} }
        if (@($filter).Count -ne 1) {throw "Expected exactly one active firewall filter: $field"}
    }
    if ($port.Protocol -ne 'Any') {throw 'Active firewall Protocol is not Any'}
    if ($app.Program -ine $Record.Path) {throw 'Active firewall Program mismatch'}
    if (@($addr.LocalAddress).Count -ne 1 -or $addr.LocalAddress -ne 'Any') {throw 'Active firewall LocalAddress is not Any'}
    # Microsoft MSFT_NetProtocolPortFilter: ports apply only to TCP/UDP,
    # ICMP types only to ICMPv4/v6. Under verified Protocol Any, a null,
    # empty or literal Any field is unrestricted; concrete filters are refused.
    function Assert-Unrestricted([string]$Field,$Value,[switch]$Inapplicable) {
        if ($null -eq $Value) {if ($Inapplicable) {return};throw "Active firewall ${Field}: absent"}
        $items=@($Value)
        if ($items.Count -eq 1 -and [string]$items[0] -ceq 'Any') {return}
        if ($Inapplicable -and ($items.Count -eq 0 -or ($items.Count -eq 1 -and ($null -eq $items[0] -or [string]$items[0] -ceq '')))) {return}
        if ($items.Count -ne 1) {throw "Active firewall ${Field}: unexpected cardinality"}
        if ($null -eq $items[0] -or [string]$items[0] -ceq '') {throw "Active firewall ${Field}: empty"}
        throw "Active firewall ${Field}: unexpected non-Any value"
    }
    # Package is an optional Store package SID; this exact desktop Program was verified above.
    Assert-Unrestricted 'Package' $app.Package -Inapplicable
    Assert-Unrestricted 'LocalPort' $port.LocalPort -Inapplicable
    Assert-Unrestricted 'RemotePort' $port.RemotePort -Inapplicable
    Assert-Unrestricted 'IcmpType' $port.IcmpType -Inapplicable
    Assert-Unrestricted 'Service' $service.Service
    Assert-Unrestricted 'InterfaceAlias' $iface.InterfaceAlias
    Assert-Unrestricted 'InterfaceType' $ifaceType.InterfaceType
    $expected=@(Get-NumericAddressUnion $ranges)
    $actual=@(Get-NumericAddressUnion $addr.RemoteAddress)
    if ($expected.Count -ne $actual.Count -or ($expected -join ';') -cne ($actual -join ';')) {
        throw "Active firewall RemoteAddress union mismatch (entries=$(@($addr.RemoteAddress).Count), expected=$($expected -join ';'), actual=$($actual -join ';'))"
    }
}
function Assert-AllRules {
    Assert-Firewall
    foreach($record in $rules) { Assert-Rule $record }
}
function Add-Block([string]$Path) {
    Assert-Firewall
    Assert-PlainPath $Path
    $record=[pscustomobject]@{Name="TsugiAidokuQA-$id-$($rules.Count)";Path=$Path}
    if (Get-NetFirewallRule -PolicyStore PersistentStore -Name $record.Name -ErrorAction SilentlyContinue) { throw 'Rule collision' }
    New-NetFirewallRule -PolicyStore PersistentStore -Name $record.Name -DisplayName $record.Name -Direction Outbound -Action Block -Enabled True -Profile Any -Program $Path -Protocol Any -RemoteAddress $ranges | Out-Null
    $rules.Add($record)
    Assert-Rule $record
    $record.Name
}
function Set-ExactAcl([string]$Path,[string]$Mode) {
    & icacls.exe $Path /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*${sid}:(OI)(CI)$Mode" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Exact ACL assignment failed' }
    $acl=Get-Acl -LiteralPath $Path
    if (!$acl.AreAccessRulesProtected) { throw 'ACL inheritance not blocked' }
    $actual=@($acl.Access | ForEach-Object {$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value} | Sort-Object -Unique)
    if (@(Compare-Object @('S-1-5-18','S-1-5-32-544',$sid | Sort-Object) $actual).Count -ne 0) {throw 'Unexpected ACL identities'}
    if ($Mode -eq 'RX') {
       $row=@($acl.Access|Where-Object {$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $sid})
       if ($row.Count -ne 1 -or $row[0].AccessControlType -ne 'Allow' -or ($row[0].FileSystemRights -band [Security.AccessControl.FileSystemRights]::Write) -ne 0) {throw 'Immutable ACL not proved'}
    }
}
# No cleanup-on-error: uncertain runner stays quarantined, with exact firewall blocks retained.
if (Test-Path -LiteralPath $root) { throw 'Scratch collision' }
Assert-Firewall
if (Get-LocalUser -Name $user -ErrorAction SilentlyContinue) { throw 'Account collision' }
$password=ConvertTo-SecureString ("aA!9-$([guid]::NewGuid().ToString('N'))") -AsPlainText -Force
$account=New-LocalUser -Name $user -Password $password -UserMayNotChangePassword -AccountNeverExpires
$sid=$account.SID.Value
$adminGroup=Get-LocalGroup -SID 'S-1-5-32-544'
$usersGroup=Get-LocalGroup -SID 'S-1-5-32-545'
if (@(Get-LocalGroupMember -Group $usersGroup|Where-Object {$_.SID.Value -eq $sid}).Count -eq 0) { Add-LocalGroupMember -Group $usersGroup -Member $account }
if (@(Get-LocalGroupMember -Group $usersGroup|Where-Object {$_.SID.Value -eq $sid}).Count -ne 1) {throw 'Disposable account not in Users'}
if (@(Get-LocalGroupMember -Group $adminGroup|Where-Object {$_.SID.Value -eq $sid}).Count -ne 0) { throw 'Disposable account not standard' }
New-Item -ItemType Directory -Path $root | Out-Null
Set-ExactAcl $root RX
foreach ($dir in @($bin,$requests,$grants,$receipts)) { New-Item -ItemType Directory -Path $dir | Out-Null }
Set-ExactAcl $bin RX
Set-ExactAcl $requests M
Set-ExactAcl $grants RX
Set-ExactAcl $receipts M
$spec=[ordered]@{
  'aidoku-windows-containment-check.exe'=$ControllerSha
  'containment-probe.exe'=$ProbeSha
  'loader-control.exe'=$LoaderControlSha
  'aidoku-loopback-fixture-worker.exe'=$WorkerSha
  'en.atsumaru-v5.aix'='eafc46b0e861d2cda0d9992d37b931d51dd782788871e6b74af207d0a1ebe310'
  'en.baetoon-v1.aix'='42dd2151b88c75cab8c575c3e31c8eab9bede1aa1abe1f2431359de8a64c02f1'
  'en.mangak-v2.aix'='8414618b565bbcb3a4bc1f5ee41a48c15421b0cd0fc27d855d76422560115df8'
}
foreach ($entry in $spec.GetEnumerator()) {
    $source=Join-Path $InputRoot $entry.Key
    $dest=Join-Path $bin $entry.Key
    Assert-Digest $source $entry.Value
    Copy-Item -LiteralPath $source -Destination $dest
    Assert-Digest $dest $entry.Value
    Assert-SingleLink $dest
    if ($entry.Key.EndsWith('.exe')) { $null=Add-Block $dest }
}
# Failure-only diagnostics. Never dump a redirected stream or grant/cleanup on a failure.
function Get-ControllerErrorClass([string]$Text) {
    $labels=@(
      'refuse elevated controller','refuse administrator group token','query process token','token size','token info','admin SID','token group buffer','invalid returned group SID',
      'usage','worker SHA','probe SHA','decoy event','LOCALAPPDATA','parent sentinel preflight','worker identity mismatch',
      'create unique AppContainer (never reuse)','string SID','SID length','profile folder','profile path length','profile path not absolute',
      'unexpected profile root','profile root is not a plain directory','fresh owned scratch executable exists','not a plain staged file',
      'staged file identity','unexpected staged hardlink','staged binary identity','request collision','firewall gate timeout','firewall grant mismatch',
      'prestage worker digest read','prestage profile root metadata','prestage profile ancestor metadata','prestage staged file metadata',
      'prestage staged file open','prestage staged file read','prestage request path check','prestage request temporary create',
      'prestage request temporary write','prestage request temporary sync','prestage request publish','prestage worker path check',
      'prestage worker stage create','prestage worker input open','prestage worker stage copy','prestage worker stage sync',
      'prestage worker path canonicalize','prestage probe path canonicalize','prestage requests path canonicalize','prestage grants path canonicalize',
      'prestage sentinel create','prestage sentinel write','prestage sentinel read','prestage loopback bind',
      'prestage loopback address','prestage loopback connect','prestage loopback accept','prestage loopback nonblocking',
      'prestage token profile path shape','prestage token profile path metadata','prestage token profile reparse refusal','prestage token user SID',
      'prestage token user SID string','prestage token user SID length','prestage token user SID format','prestage token profile open',
      'prestage token profile handle','prestage token profile length','prestage token profile lookup','prestage token profile termination',
      'prestage token known local folder','prestage token known local folder pointer','prestage token known local folder length','prestage token known local folder mismatch',
      'prestage sentinel token SID changed','prestage sentinel owner query','prestage sentinel owner mismatch','prestage sentinel file identity',
      'prestage sentinel link refusal',
      'unexpected profile moniker','profile folder pointer','prestage profile returned canonicalize','prestage profile data canonicalize',
      'prestage staged token SID changed','prestage staged owner query','prestage staged owner mismatch','prestage staged owner identity',
      'prestage staged owner link refusal','profile root cleanup check','profile data cleanup check','owned profile root not deleted',
      'SystemRoot','owned child temp create','invalid exact child environment','create pipe','read pipe','write pipe','parent pipe noninheritable',
      'create job','bound worker job','create suspended zero-cap AppContainer','worker process','worker thread','assign exact job','not AppContainer','wrong AppContainer SID',
      'unexpected capabilities','integrity SID','unexpected integrity level','job membership','not in exact job','worker exit','job accounting',
      'unexpected process lifetime','cannot verify worker exit','worker did not exit within contained deadline','worker did not complete successfully',
      'loader control path','loader control SHA','loader control result missing','loader control marker mismatch','loader control contained deadline','loader control did not complete successfully',
      'decoy handle inherited','probe reply','sandbox proof failed','unexpected loopback callback','delete exact AppContainer profile','probe contained deadline','probe did not complete successfully','QA error mode changed during setup','QA error mode not exact','QA error mode restoration failed'
    )
    $first=($Text -split "`r?`n",2)[0]
    $kind=if ($Text.Length -eq 0) {'none'} else {'unclassified'}
    foreach($label in $labels) {
        if ($first -ceq "Error: $label" -or $first.StartsWith("Error: ${label}:",[StringComparison]::Ordinal)) {$kind=$label;break}
    }
    # Numeric fields only, never raw messages, paths, or arbitrary source text.
    $os='none';$hr='none'
    $osMatch=[regex]::Matches($Text,'\(os error ([0-9]{1,8})\)')
    if ($osMatch.Count -eq 1) {$os=$osMatch[0].Groups[1].Value}
    $hrMatch=[regex]::Match($first,'^Error: (?:create unique AppContainer \(never reuse\)|profile folder|prestage token known local folder|delete exact AppContainer profile): HRESULT (0x[0-9a-fA-F]{8})$')
    if ($hrMatch.Success) {$hr=$hrMatch.Groups[1].Value.ToLowerInvariant()}
    # Exact trusted probe phase/reason labels only; never expose child bytes.
    $phase='none';$wait='none'
    $pm=[regex]::Match($first,'^Error: (?:probe|loader control) contained deadline: (resume-failed|unexpected-suspend-count|wait-timeout|wait-failed|unexpected-wait-result): (before-entry|entry|arguments|environment|protected-file|loopback|decoy|invalid)$')
    if ($pm.Success) {$wait=$pm.Groups[1].Value;$phase=$pm.Groups[2].Value}
    $pf=[regex]::Match($first,'^Error: (?:probe|loader control) did not complete successfully: (before-entry|entry|arguments|environment|protected-file|loopback|decoy|invalid)$')
    if ($pf.Success) {$phase=$pf.Groups[1].Value}
    $wm=[regex]::Match($first,'^Error: worker did not exit within contained deadline: (resume-failed|unexpected-suspend-count|wait-timeout|wait-failed|unexpected-wait-result)$')
    if ($wm.Success) {$wait=$wm.Groups[1].Value}
    # A checkpoint is accepted as diagnostic text only from the exact anchored
    # grammar. No raw path, PID, module names, or child output is displayed.
    $checkpoint='none'
    $cm=[regex]::Match($first,'^Error: probe contained deadline: (wait-timeout): (before-entry|entry|arguments|environment|protected-file|loopback|decoy|invalid): checkpoint=((?:before-entry|entry|arguments|environment|protected-file|loopback|decoy|invalid),(?:not-started|reading|eof|io-error|oversize|unknown),(?:empty|partial|received|oversize),(?:zero|lt10ms|lt100ms|lt1s|ge1s|unavailable),(?:zero|lt10ms|lt100ms|lt1s|ge1s|unavailable),(?:active|exited|unknown),(?:active|exited|unknown),(?:one-active|one-exited|other|unknown),(?:exited|still-running|wait-failed|unexpected|not-observed))$')
    if ($cm.Success) {$wait=$cm.Groups[1].Value;$phase=$cm.Groups[2].Value;$checkpoint=$cm.Groups[3].Value}
    # Exact trusted probe's process exit DWORD, after verified Job reaping.
    # Fixed NTSTATUS categories from Microsoft MS-ERREF; a number is only
    # a status hint, not proof of which loader DLL or policy caused failure.
    $childExit='none';$childClass='none';$childState='none'
    $ce=[regex]::Match($first,'^Error: (?:probe|loader control) did not complete successfully: (before-entry|entry|arguments|environment|protected-file|loopback|decoy|invalid): child=(0x[0-9a-f]{8}),((?:not-started|reading|eof|io-error|oversize|unknown),(?:empty|partial|received|oversize),(?:zero|lt10ms|lt100ms|lt1s|ge1s|unavailable),(?:zero|lt10ms|lt100ms|lt1s|ge1s|unavailable),(?:empty|small|large),(?:parsed|invalid),job-reaped-0-of-1)$')
    if ($ce.Success){
      $phase=$ce.Groups[1].Value;$childExit=$ce.Groups[2].Value;$childState=$ce.Groups[3].Value
      $childClass=switch -CaseSensitive ($childExit) {
        '0x00000000' {'zero-exit'} '0x00000001' {'generic-nonzero'}
        '0xc0000005' {'STATUS_ACCESS_VIOLATION'} '0xc0000017' {'STATUS_NO_MEMORY'}
        '0xc0000022' {'STATUS_ACCESS_DENIED'} '0xc000007a' {'STATUS_PROCEDURE_NOT_FOUND'}
        '0xc000007b' {'STATUS_INVALID_IMAGE_FORMAT'} '0xc0000135' {'STATUS_DLL_NOT_FOUND'}
        '0xc0000138' {'STATUS_ORDINAL_NOT_FOUND'} '0xc0000139' {'STATUS_ENTRYPOINT_NOT_FOUND'}
        '0xc0000142' {'STATUS_DLL_INIT_FAILED'} '0xc000026b' {'STATUS_DLL_INIT_FAILED_LOGOFF'}
        '0xc0000361' {'STATUS_ACCESS_DISABLED_BY_POLICY_DEFAULT'} '0xc0000409' {'STATUS_STACK_BUFFER_OVERRUN'}
        '0xc0000428' {'STATUS_INVALID_IMAGE_HASH'} default {'unclassified'}
      }
    }
    [pscustomobject]@{kind=$kind;os=$os;hr=$hr;probePhase=$phase;waitReason=$wait;checkpoint=$checkpoint;childExit=$childExit;childExitClass=$childClass;childState=$childState}
}
function Report-ControllerStageFailure([string]$Role,[bool]$Exited) {
    if (!$Exited) {Write-Host "Controller stage diagnostic: role=$Role; exited=False; reason=stage-timeout";return}
    try {
        # HasExited already observed; this waits only for that same process's final handles.
        if (!$proc.WaitForExit(0)) {throw 'Exact exit not confirmed'}
        $code=[int]$proc.ExitCode
        $ep=Join-Path $receipts 'stderr.txt'
        $sp=Join-Path $receipts 'stdout.json'
        foreach($p in @($ep,$sp)) {Assert-PlainPath $p;Assert-SingleLink $p}
        $stream=[IO.File]::Open($ep,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
        try {
            $length=$stream.Length
            $stdoutLength=(Get-Item -LiteralPath $sp -ErrorAction Stop).Length
            if ($length -gt 4096) {Write-Host "Controller stage diagnostic: role=$Role; exited=True; exitCode=$code; stderr=oversized; stdoutBytes=$stdoutLength";return}
            $bytes=[byte[]]::new([int]$length);$offset=0
            while ($offset -lt $bytes.Length) {
                $read=$stream.Read($bytes,$offset,$bytes.Length-$offset)
                if ($read -le 0) {throw 'Truncated diagnostic stream'}
                $offset+=$read
            }
            if ($stream.ReadByte() -ne -1) {throw 'Diagnostic stream grew'}
            $class=Get-ControllerErrorClass ([Text.UTF8Encoding]::new($false,$true).GetString($bytes))
            Write-Host "Controller stage diagnostic: role=$Role; exited=True; exitCode=$code; stderrBytes=$length; stdoutBytes=$stdoutLength; class=$($class.kind); os=$($class.os); hr=$($class.hr); probePhase=$($class.probePhase); waitReason=$($class.waitReason); checkpoint=$($class.checkpoint); childExit=$($class.childExit); childExitClass=$($class.childExitClass); childState=$($class.childState)"
        } finally {$stream.Dispose()}
    } catch {Write-Host "Controller stage diagnostic: role=$Role; exited=True; reason=bounded-diagnostic-unavailable"}
}
$controller=Join-Path $bin 'aidoku-windows-containment-check.exe'
$worker=Join-Path $bin 'aidoku-loopback-fixture-worker.exe'
$probe=Join-Path $bin 'containment-probe.exe'
$loaderControl=Join-Path $bin 'loader-control.exe'
$arguments=@($worker,$WorkerSha,$probe,$ProbeSha,(Join-Path $bin 'en.atsumaru-v5.aix'),(Join-Path $bin 'en.baetoon-v1.aix'),(Join-Path $bin 'en.mangak-v2.aix'),$requests,$grants,$loaderControl,$LoaderControlSha)
$quoted=($arguments|ForEach-Object {'"'+$_+'"'}) -join ' '
$cred=[PSCredential]::new("$env:COMPUTERNAME\$user",$password)
Assert-AllRules
$proc=Start-Process -FilePath $controller -ArgumentList $quoted -Credential $cred -LoadUserProfile -WorkingDirectory $bin -RedirectStandardOutput (Join-Path $receipts 'stdout.json') -RedirectStandardError (Join-Path $receipts 'stderr.txt') -PassThru
$proc.Refresh()
if ($proc.HasExited) {Report-ControllerStageFailure 'launch-before-identity' $true;throw 'Controller exited before identity admission'}
try {
    $cim=Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.Id)"
    $owner=Invoke-CimMethod -InputObject $cim -MethodName GetOwnerSid
    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid -or $cim.ExecutablePath -ine $controller) { throw 'Controller identity not proved' }
} catch {
    $proc.Refresh()
    if ($proc.HasExited) {Report-ControllerStageFailure 'launch-identity-race' $true}
    throw
}
$profile=Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
$profilePath=[Environment]::ExpandEnvironmentVariables($profile.ProfileImagePath)
Assert-PlainPath $profilePath
# LOGON_WITH_PROFILE loads the exact user's hive into HKEY_USERS.
# Win32_UserProfile is supplemental identity/path evidence; its Loaded flag
# may lag. Direct HKU presence is required and never inferred from WMI.
$profileDeadline=[DateTime]::UtcNow.AddSeconds(5)
do {
    $proc.Refresh()
    if ($proc.HasExited) {Report-ControllerStageFailure 'profile-before-admission' $true;throw 'Controller exited before profile admission'}
    $loadedProfile=@(Get-CimInstance Win32_UserProfile -Filter "SID='$sid'" -OperationTimeoutSec 2 -ErrorAction Stop)
    $hiveLoaded=Test-Path -LiteralPath "Registry::HKEY_USERS\$sid" -ErrorAction Stop
    if ($loadedProfile.Count -gt 1) {throw "Profile admission: CIM count=$($loadedProfile.Count)"}
    $sidMatches=$false; $pathMatches=$false; $wmiLoaded=$false
    if ($loadedProfile.Count -eq 1) {
        $sidMatches=$loadedProfile[0].SID -ceq $sid
        $pathMatches=$loadedProfile[0].LocalPath -ieq $profilePath
        $wmiLoaded=$loadedProfile[0].Loaded -eq $true
        if (!$sidMatches -or !$pathMatches) {throw "Profile admission: SID match=$sidMatches; path match=$pathMatches"}
    }
    if ($sidMatches -and $pathMatches -and $hiveLoaded) {break}
    if ([DateTime]::UtcNow -ge $profileDeadline) {throw "Profile admission timeout: CIM count=$($loadedProfile.Count); SID match=$sidMatches; path match=$pathMatches; WMI Loaded=$wmiLoaded; exact HKU=$hiveLoaded"}
    Start-Sleep -Milliseconds 100
} while ($true)
$proc.Refresh()
if ($proc.HasExited) {Report-ControllerStageFailure 'profile-during-admission' $true;throw 'Controller exited during profile admission'}
try {
    $cim=Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.Id)" -ErrorAction Stop
    $owner=Invoke-CimMethod -InputObject $cim -MethodName GetOwnerSid -ErrorAction Stop
    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid -or $cim.ExecutablePath -ine $controller) {throw 'Controller identity changed during profile admission'}
} catch {
    $proc.Refresh()
    if ($proc.HasExited) {Report-ControllerStageFailure 'profile-identity-race' $true}
    throw
}
if (!(Test-Path -LiteralPath "Registry::HKEY_USERS\$sid" -ErrorAction Stop)) {throw 'Exact HKU hive disappeared before grant'}
Write-Host "Profile admission: CIM count=1; SID/path exact; WMI Loaded=$wmiLoaded; exact HKU=True"
$packages=Join-Path $profilePath 'AppData\Local\Packages'
function Assert-TokenProfileWitness($Request,[string]$ExpectedSid,[string]$ExpectedProfile,[int]$ControllerPid) {
    $expectedLocal=Join-Path $ExpectedProfile 'AppData\Local'
    # Never open an arbitrary path supplied by the controller: first prove the exact existing standard profile.
    if ($Request.token_user_sid -isnot [string] -or $Request.token_user_sid -cne $ExpectedSid -or $Request.token_profile_path -isnot [string] -or $Request.token_profile_path -ine $ExpectedProfile -or $Request.token_local_appdata -isnot [string] -or $Request.token_local_appdata -ine $expectedLocal -or $Request.sentinel_owner_verified -isnot [bool] -or !$Request.sentinel_owner_verified -or $Request.inherited_local_appdata_matches -isnot [bool]) {throw 'Exact token profile witness mismatch'}
    $path=$Request.sentinel_path
    if ($path -isnot [string]) {throw 'Sentinel witness path type'}
    $leaf=Split-Path -Leaf $path
    if ($leaf -cnotmatch "^TsugiAidokuQA-$ControllerPid-\d+\.txt$" -or $path -ine (Join-Path $expectedLocal $leaf)) {throw 'Unexpected exact sentinel path'}
    Assert-PlainPath $path
    Assert-SingleLink $path
    $owner=(Get-Acl -LiteralPath $path -ErrorAction Stop).GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($owner -cne $ExpectedSid) {throw 'Exact sentinel owner not standard user'}
    Assert-Digest $path 'f6d55e18e407050260fa512f0dc746423efa0699d799bf3829aaee915530e7e1'
    [pscustomobject]@{path=$path;inheritedLocalAppDataMatches=$Request.inherited_local_appdata_matches}
}
# The Windows AppContainer LocalAppData API may return the generated package
# directory itself or its exact AC child. Bind both independently to the
# already verified standard user's Packages directory and our controller PID.
function Assert-AppContainerStageWitness($Request,[string]$ExpectedPackages,[string]$ExpectedSid,[int]$ControllerPid,[string]$ExpectedDigest) {
    if ($Request.profile_name -isnot [string] -or $Request.profile_name -cnotmatch "^Tsugi\.AidokuQA\.$ControllerPid\.\d{1,40}$") {throw 'Unexpected exact profile moniker'}
    $expectedRoot=Join-Path $ExpectedPackages $Request.profile_name
    $expectedAc=Join-Path $expectedRoot 'AC'
    if ($Request.profile_root -isnot [string] -or $Request.profile_root -ine $expectedRoot -or $Request.profile_data -isnot [string] -or ($Request.profile_data -ine $expectedRoot -and $Request.profile_data -ine $expectedAc) -or $Request.staged_path -isnot [string] -or $Request.staged_path -ine (Join-Path $Request.profile_data 'fixture-worker.exe') -or $Request.staged_owner_verified -isnot [bool] -or !$Request.staged_owner_verified) {throw 'Unexpected owned profile path'}
    Assert-PlainPath $Request.profile_root
    Assert-PlainPath $Request.profile_data
    Assert-PlainPath $Request.staged_path
    Assert-SingleLink $Request.staged_path
    $owner=(Get-Acl -LiteralPath $Request.staged_path -ErrorAction Stop).GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($owner -cne $ExpectedSid) {throw 'Exact staged owner not standard user'}
    Assert-Digest $Request.staged_path $ExpectedDigest
    # Return only the fixed layout label, no paths in the diagnostic output.
    if ($Request.profile_data -ieq $expectedAc) {'AC'} else {'root'}
}
function Grant-ProbeWithAudit {
    $changed=@()
    try {
        foreach($category in 'Filtering Platform Packet Drop','Filtering Platform Connection') {
            $policy=auditpol.exe /get "/subcategory:$category" /r | ConvertFrom-Csv
            if ($LASTEXITCODE -ne 0 -or @($policy).Count -ne 1 -or $policy.Subcategory -ne $category -or $policy.'Inclusion Setting' -notin @('No Auditing','Success','Failure','Success and Failure')) {throw 'Cannot determine filtering audit settings'}
            if ($policy.'Inclusion Setting' -in @('No Auditing','Success')) {
                auditpol.exe /set "/subcategory:$category" /failure:enable | Out-Null
                if ($LASTEXITCODE -ne 0) {throw 'Cannot enable filtering failure evidence'}
                $changed+=$category
            }
        }
        $listeners=@(Get-NetTCPConnection -OwningProcess $proc.Id -LocalAddress 127.0.0.1 -State Listen)
        if ($listeners.Count -ne 1) {throw 'Expected one controller loopback listener'}
        $port=$listeners[0].LocalPort
        $start=Get-Date
        Move-Item -LiteralPath $tmp -Destination $dest
        $next=Join-Path $requests 'atsumaru.json'
        do {
            if ($proc.WaitForExit(100) -or (Test-Path -LiteralPath $next)) {return}
            $syn=@(Get-NetTCPConnection -State SynSent -LocalAddress 127.0.0.1 -RemoteAddress 127.0.0.1 -RemotePort $port -ErrorAction SilentlyContinue)
        } until ($syn.Count -or (Get-Date) -gt $start.AddSeconds(4))
        if ($syn.Count -ne 1) {throw 'Expected one pending probe connection'}
        $child=Get-CimInstance Win32_Process -Filter "ProcessId=$($syn[0].OwningProcess)"
        if (!$child -or $child.ParentProcessId -ne $proc.Id -or $child.ExecutablePath -ine $request.staged_path -or $child.CreationDate -lt $start) {throw 'Probe socket owner mismatch'}
        Start-Sleep -Milliseconds 500
        $events=Get-WinEvent -FilterHashtable @{LogName='Security';Id=5152,5157;StartTime=$start}
        $blocked=foreach($event in $events) {
            $data=@{}
            foreach($item in ([xml]$event.ToXml()).Event.EventData.Data) {$data[$item.Name]=$item.InnerText}
            if ($data.Protocol -eq '6' -and $data.SourceAddress -eq '127.0.0.1' -and $data.SourcePort -eq $syn[0].LocalPort -and $data.DestAddress -eq '127.0.0.1' -and $data.DestPort -eq $port) {
                $event.Id
            }
        }
        if ($blocked -notcontains 5157 -or $blocked -notcontains 5152) {throw 'Missing exact WFP connection and packet denial pair'}
        $proof=Join-Path $grants 'probe-wfp'
        [IO.File]::WriteAllText("$proof.tmp","$($child.ProcessId) $port",[Text.Encoding]::ASCII)
        Move-Item -LiteralPath "$proof.tmp" -Destination $proof
        Write-Host 'Probe owner and exact TCP endpoints matched WFP connection and packet denials'
    } finally {
        foreach($category in $changed) {
            auditpol.exe /set "/subcategory:$category" /failure:disable | Out-Null
            if ($LASTEXITCODE -ne 0) {throw 'Cannot restore filtering audit settings'}
        }
    }
}
$sentinelWitness=$null
$errorModePreviouslySet=$null
foreach ($role in @('loader-control','probe','atsumaru','baetoon','mangak','cancel-baetoon')) {
    $requestPath=Join-Path $requests "$role.json"
    $deadline=[DateTime]::UtcNow.AddSeconds(25)
    while (!(Test-Path -LiteralPath $requestPath)) {
        $proc.Refresh()
        if ($proc.HasExited -or [DateTime]::UtcNow -ge $deadline) { Report-ControllerStageFailure $role ([bool]$proc.HasExited);throw "Missing $role stage request" }
        Start-Sleep -Milliseconds 100
    }
    Assert-PlainPath $requestPath
    Assert-SingleLink $requestPath
    if ((Get-Item -LiteralPath $requestPath).Length -gt 4096) {throw 'Oversized request'}
    $request=Get-Content -LiteralPath $requestPath -Raw|ConvertFrom-Json
    $expected= switch ($role) {'loader-control' {$LoaderControlSha}; 'probe' {$ProbeSha}; default {$WorkerSha}}
    if ($request.format -ne 1 -or $request.fixture_only -ne $true -or $request.role -cne $role -or $request.profile_name -cnotmatch '^Tsugi\.AidokuQA\.\d+\.\d+$' -or $request.profile_sid -cnotmatch '^S-1-15-2-(\d+-){6}\d+$' -or $request.staged_sha256 -cne $expected) { throw 'Malformed request' }
    if ($request.profile_name -cnotmatch "^Tsugi\.AidokuQA\.$($proc.Id)\.") { throw 'Wrong process owner moniker' }
    $witness=Assert-TokenProfileWitness $request $sid $profilePath $proc.Id
    $layout=Assert-AppContainerStageWitness $request $packages $sid $proc.Id $expected
    if ($null -eq $sentinelWitness) {
        $sentinelWitness=$witness
        Write-Host "Token profile sentinel witness: exact standard SID/profile/LocalAppData/owner/hash; inherited LOCALAPPDATA matched=$($witness.inheritedLocalAppDataMatches)"
    } elseif ($witness.path -ine $sentinelWitness.path -or $witness.inheritedLocalAppDataMatches -ne $sentinelWitness.inheritedLocalAppDataMatches) {throw 'Sentinel witness changed between stages'}
    if ($request.qa_error_mode_exact -isnot [bool] -or !$request.qa_error_mode_exact -or $request.qa_error_mode_preexisting -isnot [bool]) {throw 'Exact controller error mode witness missing'}
    if ($null -eq $errorModePreviouslySet) {$errorModePreviouslySet=$request.qa_error_mode_preexisting}
    elseif ($request.qa_error_mode_preexisting -ne $errorModePreviouslySet) {throw 'Controller error mode witness changed between stages'}
    Write-Host "QA inherited error-mode gate: both bits exact; previously present=$errorModePreviouslySet"
    if ($role -ceq 'probe') {
        if ($stages.Count -ne 1 -or $stages[0].role -cne 'loader-control' -or $stages[0].staged_sha256 -cne $LoaderControlSha) {throw 'Exact prior loader control stage missing'}
        Write-Host 'Loader control checkpoint: prior exact kernel32-only marker and Job/profile reap passed; full probe remains mandatory'
    }
    Write-Host "AppContainer stage witness: role=$role; exact generated root; data=$layout; standard owner/hash/single link verified"
    $ruleName=Add-Block $request.staged_path
    $stages.Add($request)
    $tmp=Join-Path $grants "$role.tmp"; $dest=Join-Path $grants "$role.json"
    if ((Test-Path -LiteralPath $tmp) -or (Test-Path -LiteralPath $dest)) { throw 'Grant collision' }
    $json=@{request=$request;rule=$ruleName}|ConvertTo-Json -Depth 6 -Compress
    [IO.File]::WriteAllText($tmp,$json,[Text.UTF8Encoding]::new($false))
    Assert-PlainPath $tmp
    Assert-SingleLink $tmp
    Assert-AllRules
    if ($role -ceq 'probe') {Grant-ProbeWithAudit} else {Move-Item -LiteralPath $tmp -Destination $dest}
}
if (!$proc.WaitForExit(20000)) {Report-ControllerStageFailure 'final-controller' $false;throw 'Exact controller did not finish cleanly'}
if ($proc.ExitCode -ne 0) {Report-ControllerStageFailure 'final-controller' $true;throw 'Exact controller did not finish cleanly'}
Assert-AllRules
foreach($stage in $stages) {
    if ((Test-Path -LiteralPath $stage.profile_root) -or (Test-Path -LiteralPath $stage.profile_data)) { throw 'AppContainer root survived' }
}
$stagePaths=@($stages|ForEach-Object {$_.staged_path})
function Assert-NoOwnedProcesses {
    # Two independent process-owner checks, plus exact staged binary paths. Protected system owner query failures are not evidence of this account.
    $accountName="$env:COMPUTERNAME\$user"
    $byName=@(Get-Process -IncludeUserName -ErrorAction Stop)
    if (@($byName|Where-Object {$_.UserName -ieq $accountName}).Count -ne 0) {throw 'Exact disposable account process survived'}
    foreach($p in @(Get-CimInstance Win32_Process -ErrorAction Stop)) {
        $path=$p.ExecutablePath
        $ownedPath=$path -and ($path.StartsWith("$root\",[StringComparison]::OrdinalIgnoreCase) -or $stagePaths -icontains $path -or $path.StartsWith("$profilePath\",[StringComparison]::OrdinalIgnoreCase))
        if ($ownedPath) {throw 'Exact owned process path survived'}
        $owner=$null
        try {$owner=Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction Stop} catch {
            # A vanished/protected process cannot masquerade as an exact positively observed owned account/path.
            if (@($byName|Where-Object {$_.Id -eq $p.ProcessId -and $_.UserName -ieq $accountName}).Count -ne 0 -or $ownedPath) {throw 'Owned process owner uncertain'}
        }
        if ($null -ne $owner -and $owner.ReturnValue -eq 0 -and $owner.Sid -eq $sid) {throw 'Exact owned SID process survived'}
    }
}
Assert-NoOwnedProcesses
$stderr=Get-Item -LiteralPath (Join-Path $receipts 'stderr.txt')
$stdout=Get-Item -LiteralPath (Join-Path $receipts 'stdout.json')
foreach($file in @($stderr,$stdout)) {Assert-PlainPath $file.FullName; Assert-SingleLink $file.FullName}
if ($stderr.Length -ne 0 -or $stdout.Length -gt 262144) {throw 'Unexpected controller output'}
$result=Get-Content -LiteralPath $stdout.FullName -Raw|ConvertFrom-Json
foreach($key in @('exact_3_handles','zero_capability_token','job_single_process_reaped','profile_deleted')) { if ($result.$key -ne $true) {throw "Missing $key receipt"} }
if ($null -eq $sentinelWitness -or $result.exact_profile_layout -isnot [bool] -or !$result.exact_profile_layout -or $result.staged_owner_verified -isnot [bool] -or !$result.staged_owner_verified -or $result.exact_token_profile -isnot [bool] -or !$result.exact_token_profile -or $result.sentinel_owner_verified -isnot [bool] -or !$result.sentinel_owner_verified -or $result.inherited_local_appdata_matches -isnot [bool] -or $result.inherited_local_appdata_matches -ne $sentinelWitness.inheritedLocalAppDataMatches -or ($result.loader_control_passed -isnot [bool] -or !$result.loader_control_passed) -or $result.provider_requests -ne 0 -or @($result.real_sources).Count -ne 3 -or $result.cancelled_after_actual_callback -ne $true -or $result.probe.protected_file_denied -ne $true -or $result.probe.loopback_denied -ne $true -or $result.probe.redirected_local_appdata -isnot [bool] -or !$result.probe.redirected_local_appdata -or $result.probe.qa_error_mode_inherited -isnot [bool] -or !$result.probe.qa_error_mode_inherited -or $result.qa_error_mode_restored -isnot [bool] -or !$result.qa_error_mode_restored -or $result.qa_error_mode_preexisting -isnot [bool] -or $result.qa_error_mode_preexisting -ne $errorModePreviouslySet) {throw 'Wrong fixture receipt'}
$expectedSources=@('en.atsumaru','en.baetoon','en.mangak')
$expectedCounts=@(5,3,4)
for($i=0;$i -lt 3;$i++) {
    $row=$result.real_sources[$i]
    if ($row.source -cne $expectedSources[$i] -or $row.fixtureOnly -ne $true -or $row.provider_requests -ne 0 -or $row.authored_loopback_metadata_requests -ne $expectedCounts[$i] -or $row.authored_loopback_media_requests -ne 4 -or ($row.decoded_distinct_page_slots -join ',') -cne 'slot-0,slot-1' -or ($row.cover_decoded_dimensions -join ',') -cne '16,16' -or $row.resume_same_manifest_middle_page -ne $true -or $row.consent_and_session_refusal -ne $true -or $row.manifest_binding -cnotmatch '^[0-9a-f]{64}$') {throw 'Wrong exact loopback source/media acceptance'}
}

# Delete only exact owned user profile after confirming unloaded, then account, owned scratch and rules.
$profileRecord=@(Get-CimInstance Win32_UserProfile -Filter "SID='$sid'")
if ($profileRecord.Count -ne 1 -or $profileRecord[0].SID -ne $sid -or $profileRecord[0].Loaded -or $profileRecord[0].LocalPath -ine $profilePath) {throw 'Profile cleanup uncertain'}
Assert-NoOwnedProcesses
if (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid" -ErrorAction Stop) {throw "Exact disposable HKU hive still loaded"}
Assert-PlainPath $profilePath
Remove-CimInstance -InputObject $profileRecord[0]
if (@(Get-CimInstance Win32_UserProfile -Filter "SID='$sid'").Count -ne 0 -or (Test-Path -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid") -or (Test-Path -LiteralPath $profilePath)) {throw 'Owned profile not removed'}
Assert-NoOwnedProcesses
if (Test-Path -LiteralPath "Registry::HKEY_USERS\$sid" -ErrorAction Stop) {throw 'Exact disposable HKU hive survived'}
Remove-LocalUser -SID $sid
if (Get-LocalUser -SID $sid -ErrorAction SilentlyContinue) {throw 'Owned user still exists'}
function Assert-PlainTree([string]$Path) {
    Assert-PlainPath $Path
    foreach($entry in Get-ChildItem -LiteralPath $Path -Force) {
        Assert-PlainPath $entry.FullName
        if ($entry.PSIsContainer) {Assert-PlainTree $entry.FullName} else {Assert-SingleLink $entry.FullName}
    }
}
Assert-PlainTree $root
Remove-Item -LiteralPath $root -Recurse -Force
if (Test-Path -LiteralPath $root) {throw 'Owned scratch not removed'}
foreach($rule in @($rules.ToArray())) {
    Assert-AllRules
    Remove-NetFirewallRule -PolicyStore PersistentStore -Name $rule.Name -ErrorAction Stop
    foreach($store in @('ActiveStore','PersistentStore')) {
        if (@(Get-NetFirewallRule -PolicyStore $store -ErrorAction Stop|Where-Object {$_.Name -ceq $rule.Name}).Count -ne 0) {throw 'Owned firewall rule not removed'}
    }
    $null=$rules.Remove($rule)
}
Assert-Firewall
$result|ConvertTo-Json -Depth 16 -Compress
