$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {
    throw 'Use an isolated TSUGI Windows runner.'
}
$root = Join-Path $env:RUNNER_TEMP 'tsugi-setup-profile'
$from = Join-Path $env:RUNNER_TEMP 'tsugi-profile-old.exe'
$to = Join-Path $env:RUNNER_TEMP 'tsugi-profile-new.exe'
$log = Join-Path $env:RUNNER_TEMP 'tsugi-profile-setup.log'
$base = 'https://github.com/G1NYU/TSUGI/releases/download'
foreach ($asset in @(
    @{tag='v1.0.1';path=$from;sha='8f651bbc8a4df213f0559be1a35ce6a0828182454e128b79885fba12ab000c9e'},
    @{tag='v1.0.2';path=$to;sha='50e7ae134fa4b9284cc87537679715eaa725dafb46403541ed48070906580c1f'}
)) {
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$($asset.tag)/Tsugi-windows-x64-setup.exe" -OutFile $asset.path
    if ((Get-FileHash -LiteralPath $asset.path).Hash -ine $asset.sha) { throw 'Public Setup checksum mismatch.' }
}
$setupArgs = '/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /SP- /TSUGIUPDATER=1 /DIR="' + $root + '"'
$old = Start-Process -FilePath $from -ArgumentList $setupArgs -WindowStyle Hidden -Wait -PassThru
$info = Join-Path $root 'BUILD-INFO.json'
if ($old.ExitCode -ne 0 -or (Get-Content -LiteralPath $info -Raw | ConvertFrom-Json).releaseVersion -cne '1.0.1') { throw 'Wrong starting install.' }

function Get-BundledInventory {
    $payload = Join-Path $root 'current'
    $items = @{}
    Get-ChildItem -LiteralPath $payload -Recurse -File | ForEach-Object {
        $items[[IO.Path]::GetRelativePath($payload, $_.FullName)] = @{
            bytes=$_.Length; sha=(Get-FileHash -LiteralPath $_.FullName).Hash
        }
    }
    return $items
}
$before = Get-BundledInventory
$clock = [Diagnostics.Stopwatch]::StartNew()
$updated = Start-Process -FilePath $to -ArgumentList ($setupArgs + ' /LOG="' + $log + '"') -WindowStyle Hidden -Wait -PassThru
$setupSeconds = $clock.Elapsed.TotalSeconds
if ($updated.ExitCode -ne 0 -or (Get-Content -LiteralPath $info -Raw | ConvertFrom-Json).commit -cne 'c92883c260e20a66d1b13810f15db9df3a369b2f') { throw 'The verified update did not install.' }
$after = Get-BundledInventory

$fileCopyStarted = $false
$completed = @{}
$destination = $null
$fileStart = $null
$startInstall = $null
$lastInstall = $null
foreach ($line in Get-Content -LiteralPath $log) {
    if ($line -notmatch '^(?<time>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\s+(?<event>.*)$') { continue }
    $time = [DateTime]::ParseExact($Matches.time, 'yyyy-MM-dd HH:mm:ss.fff', [Globalization.CultureInfo]::InvariantCulture)
    $event = $Matches.event.Trim()
    if ($event -eq 'Starting the installation process.') { $startInstall = $time; continue }
    if ($event -eq '-- File entry --') { $destination = $null; $fileStart = $null; continue }
    if ($event.StartsWith('Dest filename: ')) { $destination = $event.Substring(15); continue }
    if ($event -eq 'Installing the file.') { $fileStart = $time; continue }
    if ($event -eq 'Successfully installed the file.' -and $fileStart -and $destination) {
        $fileCopyStarted = $true
        $lastInstall = $time
        $relative = [IO.Path]::GetRelativePath((Join-Path $root 'current'), $destination)
        if ($after.ContainsKey($relative)) { $completed[$relative] = ($time - $fileStart).TotalMilliseconds }
    }
}
if (-not $fileCopyStarted -or -not $startInstall -or -not $lastInstall -or $completed.Count -eq 0) { throw 'Could not identify measured Setup file phases.' }
$rows = foreach ($path in $completed.Keys) {
    $fixed = $before.ContainsKey($path) -and $before[$path].sha -ceq $after[$path].sha
    [pscustomobject]@{ group=($path -split '\\',2)[0]; bytes=$after[$path].bytes; unchanged=$fixed; write_ms=$completed[$path] }
}
$groups = foreach ($group in ($rows | Group-Object group)) {
    $same = @($group.Group | Where-Object unchanged)
    [pscustomobject]@{
        group=$group.Name; written=$group.Count; unchanged=$same.Count
        mib=[Math]::Round(($group.Group | Measure-Object bytes -Sum).Sum / 1MB, 1)
        unchanged_mib=[Math]::Round(($same | Measure-Object bytes -Sum).Sum / 1MB, 1)
        write_seconds=[Math]::Round(($group.Group | Measure-Object write_ms -Sum).Sum / 1000, 3)
        unchanged_write_seconds=[Math]::Round(($same | Measure-Object write_ms -Sum).Sum / 1000, 3)
    }
}
[ordered]@{
    setup_seconds=[Math]::Round($setupSeconds, 3)
    install_start_to_last_file_seconds=[Math]::Round(($lastInstall-$startInstall).TotalSeconds, 3)
    groups=@($groups | Sort-Object unchanged_write_seconds -Descending)
} | ConvertTo-Json -Depth 4
