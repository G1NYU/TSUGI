# Host-only disposable standard-account wrapper for real public production OTA.
# This is not a production elevation workaround; admin per-user Setup remains
# prohibited. The standard child receives only read-only reviewed fixtures.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][hashtable]$Settings
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or -not $IsWindows -or [string]::IsNullOrWhiteSpace($env:RUNNER_TEMP)) { throw 'Disposable hosted Windows CI only' }
if (-not $Settings -or $Settings.Mode -cnotin @('preflight','ota','cancel','machine-ready','machine-preflight')) { throw 'Standard worker requires exact public OTA mode' }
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
foreach ($name in @('scripts','public-a','public-b','worker-temp','worker-evidence')) {
    New-Item -ItemType Directory -Path (Join-Path $root $name) | Out-Null
}
foreach ($name in @('worker-temp','worker-evidence')) {
    & icacls.exe (Join-Path $root $name) /grant:r "*$($sid):(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not grant private worker data directory' }
}
foreach ($name in @('public-ota-acceptance.ps1','versioned-acceptance-common.ps1','public-ota-webview.mjs','public-ota-standard-worker-entry.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $root "scripts/$name")
}
$targetSettings=@{}
foreach ($key in $Settings.Keys) { $targetSettings[$key]=$Settings[$key] }
$targetSettings['Evidence']=Join-Path $root 'worker-evidence'
$rows=@(
    @('OldInstaller','93939388ae71c6f7d071e4d176b858d181ca7f9e53ee55823db52d8f2b4af344','public-a/Tsugi-windows-x64-setup.exe'),
    @('OldZip','1de20ea467a28428e3a9dc9422701f770a2861a2398d7aa1db381c10dee6f08d','public-a/Tsugi-windows-x64.zip')
)
if ($Settings.Mode -notin @('preflight','machine-preflight')) { $rows+=,@('NewZip',$Settings.NewZipSha256,'public-b/Tsugi-windows-x64.zip') }
foreach ($row in $rows) {
    $path=(Resolve-Path -LiteralPath $Settings[$row[0]]).Path
    Assert-Hash $path $row[1]
    $destination=Join-Path $root $row[2]
    Copy-Item -LiteralPath $path -Destination $destination
    Assert-Hash $destination $row[1]
    $targetSettings[$row[0]]=$destination
}
$node=(Resolve-Path -LiteralPath $Settings.NodeExe).Path
$nodeHash=File-Sha $node
$nodeCopy=Join-Path $root 'scripts/node.exe'
Copy-Item -LiteralPath $node -Destination $nodeCopy
Assert-Hash $nodeCopy $nodeHash
$targetSettings.NodeExe=$nodeCopy
$inputPath=Join-Path $root 'worker-input.json'
$parent=[Diagnostics.Process]::GetCurrentProcess()
if($Settings.Mode -in @('machine-ready','machine-preflight')){
    Assert-FreshAccount
    $machineRoot=Join-Path $env:ProgramFiles 'TSUGI'
    if(Test-Path -LiteralPath $machineRoot){throw 'Fresh hosted default Program Files TSUGI root required'}
    $null=Install-Verified $targetSettings.OldInstaller '93939388ae71c6f7d071e4d176b858d181ca7f9e53ee55823db52d8f2b4af344' $machineRoot -AllUsers
    Assert-Registration $machineRoot '1.1.10' -AllUsers
    Assert-Links $machineRoot -AllUsers -MachineStable
}
@{
    format=1; fixture_only=$true; root=$root; workerSid=$sid; parentSession=$parent.SessionId
    probeOnly=$false; settings=$targetSettings
} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $inputPath -Encoding utf8
$entry=Join-Path $root 'scripts/public-ota-standard-worker-entry.ps1'
$pwsh=(Get-Command pwsh).Source
# Start in the same interactive desktop session with the target user profile
# loaded. Wait for this worker process only, not for intentionally visible
# restored tray-app descendants in the separate failure lane.
$worker=Start-Process -FilePath $pwsh -ArgumentList @('-NoLogo','-NoProfile','-File',('"' + $entry + '"'),'-InputFile',('"' + $inputPath + '"')) -Credential $credential -LoadUserProfile -WorkingDirectory (Join-Path $root 'scripts') -PassThru
$timeout=30*60*1000
# Emit only concise fixture milestones while the exact disposable child runs.
# The complete transcript is still copied after its exit.
$workerClock=[Diagnostics.Stopwatch]::StartNew()
$printed=0
$workerLog=Join-Path $root 'worker-evidence/standard-worker.log'
while (-not $worker.WaitForExit(5000)) {
    if (Test-Path -LiteralPath $workerLog) {
        $lines=@(Get-Content -LiteralPath $workerLog -ErrorAction SilentlyContinue)
        for ($i=$printed; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match '^(PASS|Fixture controller phase:|Stable launcher pid=|FAST_CLOSE_TO_VISIBLE_MS=|Fixture permitted;|Fixture exact old process exited;|Fixture rejected trial permitted;|PUBLIC_OTA_|OTA_UI_PHASE |WORKER FAILURE:)') { Write-Host $lines[$i] }
        }
        $printed=$lines.Count
    }
    if ($workerClock.ElapsedMilliseconds -gt $timeout) { throw 'Standard worker still running. Leave disposable runner intact.' }
}
$evidence=$Settings.Evidence
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
foreach ($item in Get-ChildItem -LiteralPath (Join-Path $root 'worker-evidence') -File) {
    Copy-Item -LiteralPath $item.FullName -Destination $evidence
}
$log=Join-Path $evidence 'standard-worker.log'
if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log | Write-Host }
if ($worker.ExitCode -ne 0) { throw "Standard native worker returned $($worker.ExitCode)." }
$proof=Get-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Raw | ConvertFrom-Json
if ($proof.admin -or $proof.sid -cne $sid -or $proof.session -ne $parent.SessionId -or $proof.station -cne 'WinSta0' -or $proof.desktop -cne 'Default') {
    throw 'Worker did not provide genuine same-interactive-session nonadministrative proof'
}
Write-Host 'PASS actual standard account token, loaded profile and same visible desktop.'
# Do not remove the account/profile while a tested app is still present.
# The entire hosted runner is disposable, and no credentials were persisted.

if($Settings.Mode -in @('machine-ready','machine-preflight')){
    Assert-Registration $machineRoot '1.1.10' -AllUsers
    Remove-VerifiedInstall $machineRoot -AllUsers
    if(Test-Path -LiteralPath $script:MachineReg){throw 'Protected machine test installation registry remains after cleanup'}
    Write-Host 'PASS exact public protected all-users installation removed after pre-consent test; ordinary profile remains untouched.'
}
