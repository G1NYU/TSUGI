# Run the official installer smoke in a genuinely standard disposable CI account.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$PortableZip,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$EvidenceDir,
    [string]$PreviousInstaller,
    [string]$PreviousVersion,
    [switch]$UpdaterMode,
    [switch]$CurrentHelper,
    [switch]$FinalMigration,
    [switch]$ScancoreProductProbe,
    [string]$ScancoreProbeDependencies
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Disposable hosted Windows CI only' }
if ($ScancoreProductProbe -and ($Version -cne '1.1.15' -or $PreviousVersion -or $UpdaterMode -or $FinalMigration -or -not $ScancoreProbeDependencies -or -not (& (Join-Path $PSScriptRoot 'assert-reader-scancore-private.ps1')))) {throw 'Exact fresh private Scancore installed app lane required'}
if ([bool]$PreviousInstaller -ne [bool]$PreviousVersion -or ($CurrentHelper -and -not $UpdaterMode) -or ($FinalMigration -and ($UpdaterMode -or $PreviousVersion -cne '1.1.7'))) { throw 'Invalid installer smoke lane' }
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Creating the test account requires administrative hosted runner parent' }
$setup=(Resolve-Path -LiteralPath $Installer).Path
$zip=(Resolve-Path -LiteralPath $PortableZip).Path
$infoPath=Join-Path (Split-Path -Parent $setup) 'INSTALLER-INFO.json'
$info=Get-Content -LiteralPath $infoPath -Raw | ConvertFrom-Json
function FileHash([string]$Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
if ($info.repository -cne 'G1NYU/TSUGI' -or $info.commit -cne $env:GITHUB_SHA -or $info.tag -cne "v$Version" -or [string]$info.run_id -cne $env:GITHUB_RUN_ID -or [string]$info.run_attempt -cne $env:GITHUB_RUN_ATTEMPT -or
    $info.installer_sha256 -cne (FileHash $setup) -or $info.portable_payload_sha256 -cne (FileHash $zip)) { throw 'Candidate identity or hashes do not match exact official run' }
$previousHash=$null
$previousCommit=$null
if ($PreviousVersion) {
    $previousPins=@{
        '1.1.14'=@{ sha='98c0b10b9cfb75a90a982e427c29bba31e2efff23e79a2215f76b4eacf13837d'; commit='9b6ba26e4d35b3d7ba850907efcc5a0d04dce29e' }
        '1.1.13'=@{ sha='8d3da1c761134c744c440e25aa072d1eeb7681386623369c68bea7513c54a078'; commit='cae1d31e1a1321c03dc109e8d0db364d9d294e97' }
        '1.1.11'=@{ sha='ed8b3e6dc962944010d93a1e8f2e8a944abe662540ebb0a0f8f9941c323be47b'; commit='ef989756554cc4def85fefe202ccefd88f651e3c' }
        '1.1.9'=@{ sha='08b86fca3199f9736dc2e8a98d68f8bfcdca2054123d20bbd0860870835e1da4'; commit='6f9630ef8d07460fccd123c4ffadcbcb22308713' }
        '1.1.8'=@{ sha='ddfd2d9015e9c25da2a7f7e8a4ca54d7cb7ac09b84df23a59ddf222719ad681b'; commit='75940ec1c64102354e8897980eda114d3730a72f' }
        '1.1.7'=@{ sha='575f4d8ccb01c16be19ea5fe60e360935fd14e0792c0d074c6d5afedd27d93b5'; commit='cc76a6478a7bff236f82fdf638f1d326402568a9' }
        '1.0.6'=@{ sha='ad78a3433d70d186bda411dedac1838462dd2be3af6cba0381e3229d605e53bf'; commit='' }
    }
    if (-not $previousPins.ContainsKey($PreviousVersion)) { throw 'Predecessor is not a pinned official release' }
    $previousHash=$previousPins[$PreviousVersion].sha
    $previousCommit=$previousPins[$PreviousVersion].commit
    if ((FileHash $PreviousInstaller) -cne $previousHash) { throw 'Official predecessor checksum mismatch' }
}
$id=[Guid]::NewGuid().ToString('N')
$name='tsugiqa' + $id.Substring(0,11)
$password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N')) + 'aA!9') -AsPlainText -Force
$user=New-LocalUser -Name $name -Password $password -Description 'Disposable TSUGI official installer smoke'
$sid=$user.SID.Value
$usersSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
if (@(Get-LocalGroupMember -SID $usersSid | Where-Object { $_.SID.Value -ceq $sid }).Count -eq 0) { Add-LocalGroupMember -SID $usersSid -Member $user }
$adminsSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
if (@(Get-LocalGroupMember -SID $adminsSid | Where-Object { $_.SID.Value -ceq $sid }).Count -ne 0) { throw 'Worker account unexpectedly administrative' }
$credential=[System.Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name",$password)
$root=Join-Path $env:SystemDrive "TSUGI-QA-$id"
if (Test-Path -LiteralPath $root) { throw 'Disposable root unexpectedly exists' }
New-Item -ItemType Directory -Path $root | Out-Null
& icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($sid):(OI)(CI)RX" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not isolate standard-worker fixture root' }
foreach ($dir in @('packages/desktop/scripts','tools/tsugi-updater-qa','worker-temp','worker-evidence','published-helper')) {
    New-Item -ItemType Directory -Path (Join-Path $root $dir) -Force | Out-Null
}
foreach ($dir in @('worker-temp','worker-evidence')) {
    & icacls.exe (Join-Path $root $dir) /grant:r "*$($sid):(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not grant private worker data directory' }
}
foreach ($scriptName in @('test-tsugi-installer.ps1','test-tsugi-standard-installer-entry.ps1','verify-music-tools.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $scriptName) -Destination (Join-Path $root "packages/desktop/scripts/$scriptName")
}
if ($ScancoreProductProbe) {
    $probe=New-Item -ItemType Directory -Path (Join-Path $root 'tools/scancore-product-qa') -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../../../tools/scancore-product-qa/probe-installed-reader.py') -Destination $probe.FullName
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'read-runtime/portable-qa/probe-portable-reader.py') -Destination (Join-Path $probe.FullName 'probe_portable_reader.py')
    $deps=(Resolve-Path -LiteralPath $ScancoreProbeDependencies).Path
    if (@(Get-ChildItem -LiteralPath $deps -Recurse -Force|Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint}).Count) {throw 'Unexpected link in UIA dependencies'}
    Copy-Item -LiteralPath $deps -Destination (Join-Path $probe.FullName 'python-deps') -Recurse
    $probePython=(Get-Command python.exe).Source
    if (!(Test-Path -LiteralPath $probePython -PathType Leaf)) {throw 'Exact hosted Python unavailable'}
}
foreach ($scriptName in @('pin-test-installer.ps1','final-installed-migration.ps1','versioned-acceptance-common.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "../../../tools/tsugi-updater-qa/$scriptName") -Destination (Join-Path $root "tools/tsugi-updater-qa/$scriptName")
}
# The disposable candidate Setup copy must be writable before pinning so the
# current-helper lock proof cannot pass just because of read-only ACLs.
# Parent verifies all exact bytes before and after each smoke.
$copyDir=Join-Path $root 'worker-temp/candidate'
New-Item -ItemType Directory -Path $copyDir | Out-Null
$copySetup=Join-Path $copyDir 'Tsugi-windows-x64-setup.exe'
$copyZip=Join-Path $copyDir 'Tsugi-windows-x64.zip'
$copyInfo=Join-Path $copyDir 'INSTALLER-INFO.json'
Copy-Item -LiteralPath $setup -Destination $copySetup
Copy-Item -LiteralPath $zip -Destination $copyZip
Copy-Item -LiteralPath $infoPath -Destination $copyInfo
$infoHash=FileHash $infoPath
if ((FileHash $copySetup) -cne $info.installer_sha256 -or (FileHash $copyZip) -cne $info.portable_payload_sha256 -or (FileHash $copyInfo) -cne $infoHash) { throw 'Worker candidate copy changed' }
$settings=@{Installer=$copySetup;PortableZip=$copyZip;Version=$Version;StandardWorker=$true}
if ($ScancoreProductProbe) {$settings.ScancoreProductProbe=$true;$settings.ScancoreProbePython=$probePython}

if ($PreviousVersion) {
    $copyPrevious=Join-Path $root 'previous-setup.exe'
    Copy-Item -LiteralPath $PreviousInstaller -Destination $copyPrevious
    if ((FileHash $copyPrevious) -cne $previousHash) { throw 'Worker predecessor copy changed' }
    $settings.PreviousInstaller=$copyPrevious
    $settings.PreviousVersion=$PreviousVersion
}
if ($UpdaterMode -or $FinalMigration) {
    $commit=if ($CurrentHelper) { $env:GITHUB_SHA } else { $previousCommit }
    if ($commit -cnotmatch '^[0-9a-f]{40}$') { throw 'Exact helper source missing' }
    $pins=@{}
    foreach ($helperName in @('tsugi_update_handoff.ps1','tsugi_update_bootstrap.ps1')) {
        $object="${commit}:packages/desktop/app/src/$helperName"
        $psi=[Diagnostics.ProcessStartInfo]::new()
        $psi.FileName=(Get-Command git).Source
        $psi.Arguments="cat-file blob $object"
        $psi.UseShellExecute=$false
        $psi.RedirectStandardOutput=$true
        $p=[Diagnostics.Process]::Start($psi)
        $stream=[IO.MemoryStream]::new()
        try {
            $p.StandardOutput.BaseStream.CopyTo($stream)
            $p.WaitForExit()
            if ($p.ExitCode -ne 0) { throw 'Exact source helper blob unavailable' }
            $helperPath=Join-Path $root "published-helper/$helperName"
            [IO.File]::WriteAllBytes($helperPath,$stream.ToArray())
            $pins[$helperName]=FileHash $helperPath
        } finally { $stream.Dispose();$p.Dispose() }
    }
    @{commit=$commit;files=$pins} | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $root 'published-helper/pins.json') -Encoding utf8
    $settings.UpdaterMode=$true
    $settings.CurrentHelper=[bool]$CurrentHelper
    $settings.PinnedHelperDirectory=Join-Path $root 'published-helper'
}
if ($FinalMigration) {
    $settings=@{Installer=$copySetup;InstallerSha256=$info.installer_sha256;PortableZip=$copyZip;PortableZipSha256=$info.portable_payload_sha256;
      PreviousInstaller=$copyPrevious;PreviousVersion=$PreviousVersion;ExpectedCommit=$env:GITHUB_SHA;ExpectedRunId=$env:GITHUB_RUN_ID;
      ExpectedVersion=$Version;EvidenceDir=(Join-Path $root 'worker-evidence')}
}
$inputPath=Join-Path $root 'worker-input.json'
$parent=[Diagnostics.Process]::GetCurrentProcess()
@{
    format=1; fixture_only=$true; root=$root; workerSid=$sid; parentSession=$parent.SessionId
    sourceCommit=$env:GITHUB_SHA; finalMigration=[bool]$FinalMigration; settings=$settings
} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $inputPath -Encoding utf8
$entry=Join-Path $root 'packages/desktop/scripts/test-tsugi-standard-installer-entry.ps1'
$worker=Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList @('-NoLogo','-NoProfile','-File',('"' + $entry + '"'),'-InputFile',('"' + $inputPath + '"')) -Credential $credential -LoadUserProfile -WorkingDirectory $root -PassThru
$workerClock=[Diagnostics.Stopwatch]::StartNew()
$printed=0
$workerLog=Join-Path $root 'worker-evidence/standard-worker.log'
while (-not $worker.WaitForExit(5000)) {
    if (Test-Path -LiteralPath $workerLog) {
        $lines=@(Get-Content -LiteralPath $workerLog -ErrorAction SilentlyContinue)
        for ($i=$printed; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match '^(PASS|Expected|Tampered|WORKER FAILURE:)') { Write-Host $lines[$i] }
        }
        $printed=$lines.Count
    }
    if ($workerClock.ElapsedMilliseconds -gt 20*60*1000) { throw 'Standard worker still running. Leave disposable runner intact.' }
}
$evidence=(New-Item -ItemType Directory -Path $EvidenceDir -Force).FullName
foreach ($item in (Get-ChildItem -LiteralPath (Join-Path $root 'worker-evidence') -File)) { Copy-Item -LiteralPath $item.FullName -Destination $evidence }
Get-Content -LiteralPath (Join-Path $evidence 'standard-worker.log') | Write-Host
if ($worker.ExitCode -ne 0) { throw "Standard native worker returned $($worker.ExitCode)" }
$proof=Get-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Raw | ConvertFrom-Json
if ($proof.admin -or $proof.sid -cne $sid -or $proof.session -ne $parent.SessionId -or $proof.station -cne 'WinSta0' -or $proof.desktop -cne 'Default') { throw 'Missing genuine standard token proof' }
if ((FileHash $copySetup) -cne $info.installer_sha256 -or (FileHash $copyZip) -cne $info.portable_payload_sha256 -or (FileHash $copyInfo) -cne $infoHash -or
    (FileHash $setup) -cne $info.installer_sha256 -or (FileHash $zip) -cne $info.portable_payload_sha256) { throw 'Candidate bytes changed during worker smoke' }
if ($PreviousVersion -and (FileHash $copyPrevious) -cne $previousHash) { throw 'Predecessor bytes changed during smoke' }
Write-Host 'PASS actual official installer smoke under genuine nonadmin token, private profile and real interactive desktop.'
# A successful smoke removed the exact installed app. Retire only this
# disposable worker/account and owned staging directory, preserving evidence.
if ($ScancoreProductProbe) {
    # Never remove the disposable profile while relevant processes/Jobs may still hold it.
    foreach ($process in @(Get-CimInstance Win32_Process|Where-Object {$_.SessionId -eq $parent.SessionId -and $_.Name -match '^(?i:java|javaw|Tsugi|msedgewebview2|python|pwsh)\.exe$'})) {
        $related=($process.ExecutablePath -and ($process.ExecutablePath.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -or $process.ExecutablePath.StartsWith([string]$proof.profile+'\',[StringComparison]::OrdinalIgnoreCase))) -or ($process.CommandLine -and ($process.CommandLine.Contains($root) -or $process.CommandLine.Contains([string]$proof.profile)))
        try {$owner=Invoke-CimMethod -InputObject $process -MethodName GetOwnerSid -ErrorAction Stop} catch {if($related){throw 'Ambiguous owned process; retain disposable profile'};continue}
        if ($owner.ReturnValue -ne 0) {if($related){throw 'Unresolved related process; retain disposable profile'};continue}
        if ($owner.Sid -ceq $sid -or $related) {throw 'Owned Reader child still active; retain disposable profile'}
    }
    $profile=@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -eq $sid})
    if ($profile.Count -ne 1 -or $profile[0].Loaded -or $profile[0].Special) {throw 'Disposable Reader profile still loaded'}
    $profile[0]|Remove-CimInstance -ErrorAction Stop
    if (@(Get-CimInstance Win32_UserProfile|Where-Object {$_.SID -eq $sid}).Count) {throw 'Disposable Reader profile still registered'}
    Remove-LocalUser -SID $user.SID -ErrorAction Stop
} else {
    Remove-LocalUser -SID $user.SID -ErrorAction SilentlyContinue
    Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $sid -and -not $_.Loaded -and -not $_.Special } | Remove-CimInstance -ErrorAction SilentlyContinue
}
Remove-Item -LiteralPath $root -Recurse -Force
