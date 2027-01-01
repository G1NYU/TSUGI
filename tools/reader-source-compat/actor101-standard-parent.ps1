[CmdletBinding()]
param([Parameter(Mandatory)][string]$Exe,[Parameter(Mandatory)][string]$App,[Parameter(Mandatory)][string]$Publisher,[Parameter(Mandatory)][string]$Evidence,[Parameter(Mandatory)][ValidatePattern('^[1-9][0-9]{0,18}$')][string]$Case,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$JarSha)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Disposable hosted Windows CI only'}
if (-not ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))) {throw 'Elevated hosted fixture parent required'}
$id=[Guid]::NewGuid().ToString('N');$name='tsugiac'+$id.Substring(0,11)
$password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'aA!9') -AsPlainText -Force
$root=Join-Path $env:SystemDrive "TSUGI-QA-$id"
$user=$null;$ownedRoot=$false;$worker=$null;$rules=@();$programs=@();$safe=$null
try {
    $user=New-LocalUser -Name $name -Password $password -Description 'Disposable TSUGI exact native actor QA'
    $sid=$user.SID.Value
    $usersSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
    if (@(Get-LocalGroupMember -SID $usersSid | Where-Object {$_.SID.Value -ceq $sid}).Count -eq 0) {Add-LocalGroupMember -SID $usersSid -Member $user}
    $adminsSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    if (@(Get-LocalGroupMember -SID $adminsSid | Where-Object {$_.SID.Value -ceq $sid}).Count -ne 0) {throw 'Worker unexpectedly administrative'}
    $credential=[System.Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name",$password)
    if (Test-Path -LiteralPath $root) {throw 'Disposable root already exists'}
    New-Item -ItemType Directory -Path $root|Out-Null;$ownedRoot=$true
    & icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($sid):(OI)(CI)RX"|Out-Null
    if ($LASTEXITCODE -ne 0) {throw 'Could not isolate fixture root'}
    foreach ($dir in @('worker-temp','worker-evidence')) {
        New-Item -ItemType Directory -Path (Join-Path $root $dir)|Out-Null
        & icacls.exe (Join-Path $root $dir) /grant:r "*$($sid):(OI)(CI)M"|Out-Null
        if ($LASTEXITCODE -ne 0) {throw 'Could not grant private worker data directory'}
    }
    Copy-Item -LiteralPath $Exe -Destination (Join-Path $root 'tsugi_core_test.exe')
    Copy-Item -LiteralPath $App -Destination (Join-Path $root 'app') -Recurse
    Copy-Item -LiteralPath $Publisher -Destination (Join-Path $root 'publisher') -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'actor101-standard-worker.ps1') -Destination (Join-Path $root 'standard-worker.ps1')
    $hash=(Get-FileHash -LiteralPath $Exe).Hash
    if ((Get-FileHash -LiteralPath (Join-Path $root 'tsugi_core_test.exe')).Hash -cne $hash) {throw 'Exact executable copy mismatch'}
    if (@(Get-NetFirewallProfile -PolicyStore ActiveStore).Count -ne 3 -or @(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object {$_.Enabled -ne 'True'}).Count -ne 0) {throw 'Firewall profiles are not all enabled'}
    # Deny any outbound traffic from the actual native parent and passive verifier. The source child runs in the pre-existing zero-capability AppContainer; it may only use the authored broker callback.
    $programs=@(
        @{path=(Join-Path $root 'tsugi_core_test.exe');mustExist=$true},
        @{path=(Join-Path $root 'app/reader-runtime/jre/bin/java.exe');mustExist=$true},
        @{path=(Join-Path $root 'worker-temp/tsugi-family101-actor-qa/reading-native/reader-runtime/g-7zsqetjxkvlapyqwpdl3scyvno4qu3ue2kfr6opu6whkuv4jsncq/jre/bin/java.exe');mustExist=$false}
    )
    foreach ($entry in $programs) {
        $program=[IO.Path]::GetFullPath($entry.path)
        if ((Test-Path -LiteralPath $program) -ne $entry.mustExist) {throw 'Unexpected exact firewall program state'}
        $rule=New-NetFirewallRule -DisplayName "TSUGI QA $id $([IO.Path]::GetFileName($program))" -Direction Outbound -Program $program -Action Block -Profile Any
        $rules+=@($rule)
        $active=Get-NetFirewallRule -Name $rule.Name -PolicyStore ActiveStore
        if ($active.Enabled -ne 'True' -or $active.Action -ne 'Block' -or $active.Direction -ne 'Outbound' -or $active.Profile -ne 'Any' -or ($active|Get-NetFirewallApplicationFilter).Program -ine $program) {throw 'Cannot ensure no outbound network'}
    }
    if ($rules.Count -ne 3 -or @(Get-NetFirewallProfile -PolicyStore ActiveStore).Count -ne 3 -or @(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object {$_.Enabled -ne 'True'}).Count -ne 0) {throw 'Exact no-egress rule set not active'}
    for ($i=0;$i -lt $rules.Count;$i++) {
        $active=Get-NetFirewallRule -Name $rules[$i].Name -PolicyStore ActiveStore
        if ($active.Enabled -ne 'True' -or $active.Action -ne 'Block' -or $active.Direction -ne 'Outbound' -or $active.Profile -ne 'Any' -or ($active|Get-NetFirewallApplicationFilter).Program -ine [IO.Path]::GetFullPath($programs[$i].path)) {throw 'Exact no-egress rule changed before worker launch'}
    }
    $parent=[Diagnostics.Process]::GetCurrentProcess();$inputPath=Join-Path $root 'worker-input.json'
    @{format=1;fixture_only=$true;root=$root;workerSid=$sid;parentSession=$parent.SessionId;hash=$hash;case=$Case;jarSha=$JarSha}|ConvertTo-Json|Set-Content -LiteralPath $inputPath -Encoding utf8
    $entry=Join-Path $root 'standard-worker.ps1'
    $worker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+$entry+'"'),'-InputFile',('"'+$inputPath+'"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
    if (!$worker.WaitForExit(300000)) {throw 'Disposable ordinary worker timed out; leave ephemeral VM intact with firewall enabled'}
    $log=Join-Path $root 'worker-evidence/standard-worker.log'
    if (Test-Path -LiteralPath $log) {Copy-Item -LiteralPath $log -Destination (Join-Path $Evidence 'standard-worker.log');Get-Content -LiteralPath $log|Write-Host}
    if ($worker.ExitCode -ne 0) {throw "Standard native worker returned $($worker.ExitCode)"}
    $proof=Get-Content -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Raw|ConvertFrom-Json
    if ($proof.admin -or $proof.sid -cne $sid -or $proof.session -ne $parent.SessionId -or $proof.station -cne 'WinSta0' -or $proof.desktop -cne 'Default') {throw 'Missing actual standard token proof'}
    Copy-Item -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Destination $Evidence
    if (Test-Path -LiteralPath (Join-Path $root 'worker-temp/tsugi-family101-actor-qa')) {throw 'Exact disposable named profile survives; leave firewall in place'}
    $candidate=Get-Content -LiteralPath (Join-Path $root 'worker-evidence/safe-exit.json') -Raw|ConvertFrom-Json
    if ($candidate.source -cne $Case -or $candidate.cleaned -ne $true -or $candidate.controlled_disposable_actor -ne $true -or $candidate.live_provider -ne $false -or $candidate.jarSha -cne $JarSha) {throw 'Exact isolated actor exit witness required'}
    $safe=$candidate
} finally {
    if (!$worker -or ($worker.HasExited -and $null -ne $safe)) {
        if ($worker) {
            # Never remove the firewall from a surviving staged runtime/test process.
            # Exact absolute path only, never terminate an unrelated Java process.
            # If identity cannot be established, leave the disposable VM blocked.
            $exact=@($programs|ForEach-Object {[IO.Path]::GetFullPath($_.path)})
            $names=@($exact|ForEach-Object {[IO.Path]::GetFileName($_)})
            $possibly=@(Get-CimInstance Win32_Process -ErrorAction Stop|Where-Object {$names -icontains $_.Name})
            foreach ($proc in $possibly) {
                if ([string]::IsNullOrWhiteSpace($proc.ExecutablePath)) {throw 'Cannot prove exact fixture process reaped; leave disposable firewall in place'}
                if ($exact -icontains [IO.Path]::GetFullPath($proc.ExecutablePath)) {throw 'Exact fixture process survives; leave disposable firewall in place'}
            }
        }
        if ($ownedRoot -and (Test-Path -LiteralPath (Join-Path $root 'worker-temp/tsugi-family101-actor-qa'))) {throw 'Exact named worker profile remains; leave firewall in disposable VM'}
        if ($ownedRoot) {
            $script:fixtureEntries=0
            function Assert-OrdinaryOwnedFixtureTree([string]$path) {
                $script:fixtureEntries++;if ($script:fixtureEntries -gt 10000) {throw 'Unexpected unbounded disposable tree; leave VM blocked'}
                $item=Get-Item -LiteralPath $path -Force
                if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Unexpected reparse point; leave disposable VM blocked'}
                if ($item.PSIsContainer) {foreach ($child in Get-ChildItem -LiteralPath $item.FullName -Force) {Assert-OrdinaryOwnedFixtureTree $child.FullName}}
            }
            Assert-OrdinaryOwnedFixtureTree $root
            Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop
            if (Test-Path -LiteralPath $root) {throw 'Disposable owned root remains; leave firewall in place'}
        }
        if ($user) {
            $profile=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -eq $user.SID.Value})
            if (@($profile|Where-Object {$_.Loaded -or $_.Special}).Count -ne 0) {throw 'Disposable worker profile still loaded; leave firewall in place'}
            Remove-LocalUser -SID $user.SID -ErrorAction Stop
            foreach ($record in $profile) {$record|Remove-CimInstance -ErrorAction Stop}
            if (@(Get-LocalUser|Where-Object {$_.SID.Value -ceq $user.SID.Value}).Count -ne 0 -or @(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -ceq $user.SID.Value}).Count -ne 0) {throw 'Disposable test user or profile remains; leave firewall in place'}
        }
        foreach ($rule in $rules) {$rule|Remove-NetFirewallRule -ErrorAction Stop}
        $ruleNames=@($rules|ForEach-Object {$_.Name})
        if (@(Get-NetFirewallRule -PolicyStore ActiveStore|Where-Object {$ruleNames -ccontains $_.Name}).Count -ne 0) {throw 'Exact disposable firewall rule remains'}
    }
}
if ($null -eq $safe -or (Test-Path -LiteralPath $root)) {throw 'Quarantine VM: no cleanup success proof'}
$safe|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Evidence 'actor101-parent-safe.json') -Encoding utf8
Write-Host "ACTOR101_STANDARD_TOKEN_ACCOUNT_PROFILE_ROOT_AND_RULES_REMOVED source=$Case"
