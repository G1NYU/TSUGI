# Hosted-only standard-account wrapper for the private authored Reader fixture.
# No production installation or old profile data.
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
foreach ($name in @('scripts','host-bundle','worker-temp','worker-evidence')) {
    New-Item -ItemType Directory -Path (Join-Path $root $name) | Out-Null
}
foreach ($name in @('worker-temp','worker-evidence')) {
    & icacls.exe (Join-Path $root $name) /grant:r "*$($sid):(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not grant private worker data directory' }
}
foreach ($name in @('actual-reader-restart.ps1','versioned-acceptance-common.ps1','actual-reader-webview.mjs','native-reader-standard-entry.ps1','mango-authored-fixture.json')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $root "scripts/$name")
}
$targetSettings=@{}
foreach ($key in $Settings.Keys) { $targetSettings[$key]=$Settings[$key] }
$targetSettings['Evidence']=Join-Path $root 'worker-evidence'
$stage=(Resolve-Path -LiteralPath $Settings.AppRoot).Path
Assert-Hash (Join-Path $stage 'Tsugi.exe') $Settings.ExeSha256
$app=Join-Path $root 'worker-temp/private-app'
Copy-Item -LiteralPath $stage -Destination $app -Recurse
Assert-Hash (Join-Path $app 'Tsugi.exe') $Settings.ExeSha256
$targetSettings.AppRoot=$app
$bundle=(Resolve-Path -LiteralPath $Settings.HostBundle).Path
Assert-Hash (Join-Path $bundle 'manifest.json') $Settings.HostManifestSha256
foreach($item in Get-ChildItem -LiteralPath $bundle -Force){Copy-Item -LiteralPath $item.FullName -Destination (Join-Path $root 'host-bundle') -Recurse}
$targetSettings.HostBundle=Join-Path $root 'host-bundle'
Assert-Hash (Join-Path $targetSettings.HostBundle 'manifest.json') $Settings.HostManifestSha256
$targetSettings.FixtureManifest=Join-Path $root 'scripts/mango-authored-fixture.json'
Assert-Hash $targetSettings.FixtureManifest $Settings.FixtureSha256
# Exact authored admission review data is immutable parent-owned fixture input,
# never read from renderer or user profile.
$contract=(Resolve-Path -LiteralPath $Settings.ConsentContract).Path
Assert-Hash $contract $Settings.ConsentContractSha256
$targetSettings.ConsentContract=Join-Path $root 'scripts/native-reader-consent.json'
Copy-Item -LiteralPath $contract -Destination $targetSettings.ConsentContract
Assert-Hash $targetSettings.ConsentContract $Settings.ConsentContractSha256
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
@{
    format=1; fixture_only=$true; root=$root; workerSid=$sid; parentSession=$parent.SessionId
    probeOnly=$false; settings=$targetSettings
} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $inputPath -Encoding utf8
$entry=Join-Path $root 'scripts/native-reader-standard-entry.ps1'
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
            if ($lines[$i] -match '^(PASS|NATIVE_READER_UI |WORKER FAILURE:)') { Write-Host $lines[$i] }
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

