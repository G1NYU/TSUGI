[CmdletBinding()]
param([Parameter(Mandatory)][string]$Exe,[Parameter(Mandatory)][string]$App,[Parameter(Mandatory)][string]$Publisher,[Parameter(Mandatory)][string]$Evidence,[Parameter(Mandatory)][string]$Source,[object[]]$DllPins=@())
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Disposable hosted Windows CI only'}
if (-not ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))) {throw 'Elevated hosted fixture parent required'}
$planPath=Join-Path $PSScriptRoot 'cohort-plan.json'
if ((Get-FileHash -LiteralPath $planPath).Hash.ToLowerInvariant() -cne '1ae56d13c15a33d5710c64b4f47f6887e5faaf5895428bb8fc7bf79b231b880b') {throw 'Exact reviewed authored case plan required'}
$plan=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
$cases=@($plan.cases|Where-Object {$_.source -ceq $Source})
if ($cases.Count -ne 1) {throw 'Exact admitted source required'}
$case=$cases[0]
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
    foreach ($dll in $DllPins) {
        if ([string]$dll.name -cnotmatch '^[A-Za-z0-9._-]+[.]dll$' -or [string]$dll.sha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Exact compiled DLL pin required'}
        $src=Join-Path (Split-Path -Parent $Exe) $dll.name
        $item=Get-Item -LiteralPath $src
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint -or $item.Length -ne $dll.size -or (Get-FileHash -LiteralPath $src).Hash.ToLowerInvariant() -cne $dll.sha256) {throw 'Exact compiled DLL source mismatch'}
        Copy-Item -LiteralPath $src -Destination (Join-Path $root $dll.name)
        if ((Get-FileHash -LiteralPath (Join-Path $root $dll.name)).Hash.ToLowerInvariant() -cne $dll.sha256) {throw 'Exact copied DLL mismatch'}
    }
    Copy-Item -LiteralPath $App -Destination (Join-Path $root 'app') -Recurse
    Copy-Item -LiteralPath $Publisher -Destination (Join-Path $root 'publisher') -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'cohort-standard-worker.ps1') -Destination (Join-Path $root 'standard-worker.ps1')
    $hash=(Get-FileHash -LiteralPath $Exe).Hash
    if ((Get-FileHash -LiteralPath (Join-Path $root 'tsugi_core_test.exe')).Hash -cne $hash) {throw 'Exact executable copy mismatch'}
    if (@(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object {$_.Enabled -ne 'True'}).Count -ne 0) {throw 'Firewall profiles are not all enabled'}
    # Deny any outbound traffic from the actual native parent and passive verifier. The source child runs in the pre-existing zero-capability AppContainer; it may only use the authored broker callback.
    $programs=@(
        @{path=(Join-Path $root 'tsugi_core_test.exe');mustExist=$true},
        @{path=(Join-Path $root 'app/reader-runtime/jre/bin/java.exe');mustExist=$true},
        @{path=(Join-Path $root 'worker-temp/tsugi-generic-factory-qa/reader-runtime/g-7zsqetjxkvlapyqwpdl3scyvno4qu3ue2kfr6opu6whkuv4jsncq/jre/bin/java.exe');mustExist=$false}
    )
    foreach ($entry in $programs) {
        $program=[IO.Path]::GetFullPath($entry.path)
        if ((Test-Path -LiteralPath $program) -ne $entry.mustExist) {throw 'Unexpected exact firewall program state'}
        $rule=New-NetFirewallRule -DisplayName "TSUGI QA $id $([IO.Path]::GetFileName($program))" -Direction Outbound -Program $program -Action Block -Profile Any
        $rules+=@($rule)
        $active=Get-NetFirewallRule -Name $rule.Name -PolicyStore ActiveStore
        if ($active.Enabled -ne 'True' -or $active.Action -ne 'Block' -or $active.Direction -ne 'Outbound' -or ($active|Get-NetFirewallApplicationFilter).Program -ine $program) {throw 'Cannot ensure no outbound network'}
    }
    if ($rules.Count -ne 3 -or @(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object {$_.Enabled -ne 'True'}).Count -ne 0) {throw 'Exact no-egress rule set not active'}
    for ($i=0;$i -lt $rules.Count;$i++) {
        $active=Get-NetFirewallRule -Name $rules[$i].Name -PolicyStore ActiveStore
        if ($active.Enabled -ne 'True' -or $active.Action -ne 'Block' -or $active.Direction -ne 'Outbound' -or ($active|Get-NetFirewallApplicationFilter).Program -ine [IO.Path]::GetFullPath($programs[$i].path)) {throw 'Exact no-egress rule changed before worker launch'}
    }
    $parent=[Diagnostics.Process]::GetCurrentProcess();$inputPath=Join-Path $root 'worker-input.json'
    @{format=1;fixture_only=$true;root=$root;workerSid=$sid;parentSession=$parent.SessionId;hash=$hash;case=$case;dllPins=@($DllPins)}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $inputPath -Encoding utf8
    $entry=Join-Path $root 'standard-worker.ps1'
    $worker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+$entry+'"'),'-InputFile',('"'+$inputPath+'"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
    if (!$worker.WaitForExit(300000)) {throw 'Disposable ordinary worker timed out; leave ephemeral VM intact with firewall enabled'}
    $log=Join-Path $root 'worker-evidence/standard-worker.log'
    if (Test-Path -LiteralPath $log) {Copy-Item -LiteralPath $log -Destination (Join-Path $Evidence 'standard-worker.log');Get-Content -LiteralPath $log|Write-Host}
    $receiptFile=Join-Path $root 'worker-evidence/case-receipt.json'
    if (Test-Path -LiteralPath $receiptFile) {Copy-Item -LiteralPath $receiptFile -Destination $Evidence}
    if ($worker.ExitCode -ne 0) {throw "Standard native worker returned $($worker.ExitCode); preserve firewall and quarantine VM"}
    $safeFile=Join-Path $root 'worker-evidence/safe-exit.json'
    $safeCandidate=Get-Content -LiteralPath $safeFile -Raw|ConvertFrom-Json
    if ($safeCandidate.source -cne $Source -or $safeCandidate.cleanup -ne $true -or (Test-Path -LiteralPath (Join-Path $root 'worker-temp/tsugi-generic-factory-qa'))) {$safe=$null;throw 'Unproven exact case cleanup; leave firewall in place'}

    $proof=Get-Content -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Raw|ConvertFrom-Json
    if ($proof.admin -or $proof.sid -cne $sid -or $proof.session -ne $parent.SessionId -or $proof.station -cne 'WinSta0' -or $proof.desktop -cne 'Default') {$safe=$null;throw 'Missing actual standard token proof'}
    Copy-Item -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Destination $Evidence
    $safe=$safeCandidate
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
        # Exact disposable test root only. No path supplied by renderer or source,
        # no traversal through reparse points, no cleanup with unknown process identity.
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
        }
        foreach ($rule in $rules) {$rule|Remove-NetFirewallRule -ErrorAction Stop}
    }
}

if ($null -eq $safe -or (Test-Path -LiteralPath $root)) {throw 'Quarantine VM: no next case allowed'}
@{source=$Source;cleaned=$true;casePassed=$safe.casePassed;testExit=$safe.testExit}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $Evidence 'case-parent-safe.json') -Encoding utf8
Write-Host "COHORT_STANDARD_TOKEN_AND_ROOT_REMOVED source=$Source passed=$($safe.casePassed)"
