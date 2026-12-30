# Disposable hosted standard-account harness, adapted from the already-tested
# packages/desktop/scripts/test-tsugi-standard-installer.ps1. No privilege,
# account, firewall or policy mutation on a user's machine.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Disposable hosted Windows CI only' }
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Hosted standard-account fixture setup requires elevated runner parent' }
$id=[Guid]::NewGuid().ToString('N')
$name='tsugiac'+$id.Substring(0,11)
$password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'aA!9') -AsPlainText -Force
$root=Join-Path $env:SystemDrive "TSUGI-QA-$id"
$user=$null;$ownedRoot=$false;$worker=$null
try {
    $user=New-LocalUser -Name $name -Password $password -Description 'Disposable TSUGI inert AppContainer probe'
    $sid=$user.SID.Value
    $usersSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
    if (@(Get-LocalGroupMember -SID $usersSid | Where-Object { $_.SID.Value -ceq $sid }).Count -eq 0) { Add-LocalGroupMember -SID $usersSid -Member $user }
    $adminsSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    if (@(Get-LocalGroupMember -SID $adminsSid | Where-Object { $_.SID.Value -ceq $sid }).Count -ne 0) { throw 'Worker account unexpectedly administrative' }
    $credential=[System.Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name",$password)
    if (Test-Path -LiteralPath $root) { throw 'Disposable root unexpectedly exists' }
    New-Item -ItemType Directory -Path $root | Out-Null
    $ownedRoot=$true
    & icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($sid):(OI)(CI)RX" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not isolate standard-worker fixture root' }
    foreach ($dir in @('worker-temp','worker-evidence')) {
        New-Item -ItemType Directory -Path (Join-Path $root $dir) | Out-Null
        & icacls.exe (Join-Path $root $dir) /grant:r "*$($sid):(OI)(CI)M" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not grant private worker data directory' }
    }
    foreach ($name in @('containment.exe','standard-worker.ps1')) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $root $name) }
    # Authored class + pinned jlinked runtime only, never a publisher JAR.
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'java-assets') -Destination (Join-Path $root 'java-assets') -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'probe-source') -Destination (Join-Path $root 'probe-source') -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'authored-source') -Destination (Join-Path $root 'authored-source') -Recurse
    $hash=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'containment.exe') -Algorithm SHA256).Hash
    if ((Get-FileHash -LiteralPath (Join-Path $root 'containment.exe') -Algorithm SHA256).Hash -cne $hash) { throw 'Fixture exe copied incorrectly' }
    $parent=[Diagnostics.Process]::GetCurrentProcess()
    $inputPath=Join-Path $root 'worker-input.json'
    @{format=1;fixture_only=$true;root=$root;workerSid=$sid;parentSession=$parent.SessionId;hash=$hash;manifest_sha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'java-assets/manifest.json') -Algorithm SHA256).Hash.ToLowerInvariant();probe_sha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'probe-source/probe.jar') -Algorithm SHA256).Hash.ToLowerInvariant()} | ConvertTo-Json | Set-Content -LiteralPath $inputPath -Encoding utf8
    $entry=Join-Path $root 'standard-worker.ps1'
    $worker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"' + $entry + '"'),'-InputFile',('"' + $inputPath + '"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
    if (-not $worker.WaitForExit(180000)) { throw 'Disposable worker timed out; leave ephemeral VM intact' }
    $log=Join-Path $root 'worker-evidence/standard-worker.log'
    if (Test-Path -LiteralPath $log) {
        Copy-Item -LiteralPath $log -Destination (Join-Path $PSScriptRoot 'containment.log')
        Get-Content -LiteralPath $log | Write-Host
    }
    if ($worker.ExitCode -ne 0) { throw "Standard native worker returned $($worker.ExitCode)" }
    $proof=Get-Content -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Raw | ConvertFrom-Json
    if ($proof.admin -or $proof.sid -cne $sid -or $proof.session -ne $parent.SessionId -or $proof.station -cne 'WinSta0' -or $proof.desktop -cne 'Default') { throw 'Missing genuine standard token proof' }
    Copy-Item -LiteralPath (Join-Path $root 'worker-evidence/standard-token.json') -Destination (Join-Path $PSScriptRoot 'standard-token.json')
    if ((Get-FileHash -LiteralPath (Join-Path $root 'containment.exe') -Algorithm SHA256).Hash -cne $hash) { throw 'Fixture changed' }
    Write-Host 'PASS actual standard account, interactive desktop, and inert containment.'
} finally {
    # Never touch guessed or foreign accounts/profiles. Cleanup only the exact
    # disposable SID and owned root, after its actual child has exited.
    if (!$worker -or $worker.HasExited) {
        if ($user) {
            Remove-LocalUser -SID $user.SID -ErrorAction SilentlyContinue
            Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $user.SID.Value -and -not $_.Loaded -and -not $_.Special } | Remove-CimInstance -ErrorAction SilentlyContinue
        }
        if ($ownedRoot) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
    }
}