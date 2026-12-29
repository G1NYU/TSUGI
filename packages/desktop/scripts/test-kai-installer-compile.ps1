# Compile and exercise the complete production Inno script with inert fixture files.
# This disposable setup is installed/uninstalled only on the isolated CI runner,
# never uploaded or allowed into a release payload. The full actual package gate remains mandatory.
param(
    [Parameter(Mandatory)][string]$Compiler,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [switch]$LifecycleOnly
)
$ErrorActionPreference = 'Stop'
$compilerPath = (Resolve-Path -LiteralPath $Compiler).Path
$script = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../installer/tsugi.iss')).Path
$root = Join-Path ([IO.Path]::GetTempPath()) ('kai-compile-only-' + [Guid]::NewGuid().ToString('N'))
$stage = Join-Path $root 'stage'
$out = Join-Path $root 'out'
try {
    New-Item -ItemType Directory -Path $stage,$out -Force | Out-Null
    $files = @('current/compile-only.txt','current/music-tools/compile-only.txt','current/vault-tools/compile-only.txt','current/media-tools/compile-only.txt','current/reader-redo/compile-only.txt','BUILD-INFO.json','LICENSE','.tsugi-installed','README-INSTALL.txt')
    foreach ($file in $files) {
        $path = Join-Path $stage $file
        New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
        Set-Content -LiteralPath $path -Value 'Compile-only fixture; never install.' -Encoding ascii
    }
    # A disposable inert PE stands in for the native maintenance entrypoint.
    # It accepts only the three lifecycle modes and verifies the exact marker
    # and exclusive gate; it cannot start an application, alter profile data,
    # or simulate successful checks without Setup actually holding the gate.
    $source = Join-Path $root 'MaintenanceFixture.cs'
    @'
using System;
using System.IO;
class MaintenanceFixture {
  static int Main(string[] args) {
    if (args.Length != 1 || (args[0] != "--versioned-setup-check" && args[0] != "--versioned-setup-commit" && args[0] != "--versioned-uninstall")) return 21;
    string root = AppDomain.CurrentDomain.BaseDirectory;
    string marker = Path.Combine(root, ".tsugi-versioned-user");
    string gate = Path.Combine(root, ".tsugi-versioned-gate");
    if (!File.Exists(marker) || File.ReadAllText(marker) != "TSUGI-VERSIONED-USER-1\n" || !File.Exists(gate)) return 22;
    try {
      using (var stream = new FileStream(gate, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) { return 23; }
    } catch (IOException) { }
    if (args[0] == "--versioned-setup-commit" && File.Exists(Path.Combine(root,"fixture-refuse-commit"))) return 24;
    return 0;
  }
}
'@ | Set-Content -LiteralPath $source -Encoding ascii
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not (Test-Path -LiteralPath $csc -PathType Leaf)) { throw 'Fixture C# compiler missing' }
    & $csc /nologo /target:winexe "/out:$(Join-Path $stage 'current/Tsugi.exe')" $source
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile inert lifecycle fixture' }
    # Keep the native extraction window long enough for the existing visual
    # harness without shipping or executing a real application.
    if (-not $LifecycleOnly) {
    $fixtureDir = Join-Path $stage 'current/web/static/js'
    New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
    $bytes = [byte[]]::new(524288)
    # 2 GiB of repeated pattern, compressed compactly, keeps the real
    # extraction window open long enough for two stable native screenshots.
    $pattern = [byte[]]::new(32768)
    [Random]::new(102).NextBytes($pattern)
    for ($offset=0; $offset -lt $bytes.Length; $offset+=$pattern.Length) {
        [Array]::Copy($pattern,0,$bytes,$offset,$pattern.Length)
    }
    for ($i=0; $i -lt 4096; $i++) {
        $name = ('{0:D4}.wide-WWW-extraction-visual-test.very-long-license-filename.LICENSE.txt' -f $i)
        [IO.File]::WriteAllBytes((Join-Path $fixtureDir $name),$bytes)
    }
    }
    $fontSource = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../web/public/native-fonts')).Path
    $fontTarget = Join-Path $stage 'current/web/native-fonts'
    New-Item -ItemType Directory -Path $fontTarget -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $fontSource 'Onest-Regular.ttf'),(Join-Path $fontSource 'Outfit-SemiBold.ttf') -Destination $fontTarget
    @'
function PinToolBundle(Index: Integer; Dir: String): Boolean;
begin
  Result := False;
end;
'@ | Set-Content -LiteralPath (Join-Path $stage 'tsugi-bundle-manifest.iss') -Encoding ascii
    & $compilerPath "/DStageDir=$stage" "/DOutputDir=$out" "/DAppVersion=$Version" $script
    if ($LASTEXITCODE -ne 0) { throw "Pinned Inno full-script compile gate failed: $LASTEXITCODE" }
    if (-not (Test-Path -LiteralPath (Join-Path $out 'Tsugi-windows-x64-setup.exe') -PathType Leaf)) { throw 'Compile-only gate produced no output' }
    Write-Host 'PASS: full production installer script compiled with pinned Inno 6.7.4.'
    if ($LifecycleOnly) {
        if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'LifecycleOnly must run on a disposable hosted Windows account' }
        $setup = Join-Path $out 'Tsugi-windows-x64-setup.exe'
        $target = Join-Path $root 'Custom per user folder'
        $allTarget = Join-Path $root 'Custom all users folder'
        $hkcu = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
        $hklm = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
        if ((Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'Lifecycle fixture needs a clean installation account' }
        function Install-Fixture([string]$Destination,[string]$Scope='/CURRENTUSER') {
            $arguments = "$Scope /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon /DIR=`"$Destination`" /LOG=`"$(Join-Path $root 'setup.log')`""
            return (Start-Process -FilePath $setup -ArgumentList $arguments -Wait -PassThru).ExitCode
        }
        function Remove-Fixture([string]$Destination) {
            $u=@(Get-ChildItem -LiteralPath $Destination -Filter 'unins*.exe' -File)
            if ($u.Count -ne 1) { throw 'Fixture uninstaller missing or ambiguous' }
            return (Start-Process -FilePath $u[0].FullName -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=`"$(Join-Path $root 'uninstall.log')`"" -Wait -PassThru).ExitCode
        }
        function Check-Exit([int]$ExitCode,[bool]$ExpectedSuccess,[string]$Label) {
            if (($ExitCode -eq 0) -ne $ExpectedSuccess) {
                foreach ($name in @('setup.log','uninstall.log')) { $log=Join-Path $root $name; if (Test-Path $log) { Get-Content -LiteralPath $log -Tail 100 | Write-Host } }
                throw "$Label returned $ExitCode"
            }
        }
        function Check-Shortcut([string]$Destination,[bool]$PerUser) {
            $dir = if ($PerUser) { [Environment]::GetFolderPath('Programs') } else { [Environment]::GetFolderPath('CommonPrograms') }
            $exe = if ($PerUser) { Join-Path $Destination 'TsugiLauncher.exe' } else { Join-Path $Destination 'current/Tsugi.exe' }
            $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $dir 'TSUGI/TSUGI.lnk'))
            if ($shortcut.TargetPath -ne $exe -or $shortcut.WorkingDirectory -ne (Split-Path -Parent $exe)) { throw 'Fixture shortcut target or directory mismatch' }
        }
        Check-Exit (Install-Fixture $target) $true 'Initial per-user Setup'
        $gate=Join-Path $target '.tsugi-versioned-gate'
        $marker=Join-Path $target '.tsugi-versioned-user'
        $launcher=Join-Path $target 'TsugiLauncher.exe'
        if ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($marker)) -cne "TSUGI-VERSIONED-USER-1`n") { throw 'Marker not exact ASCII LF' }
        if ((Get-Item -LiteralPath $gate).Length -ne 0) { throw 'Gate not empty' }
        if ((Get-FileHash $launcher).Hash -cne (Get-FileHash (Join-Path $target 'current/Tsugi.exe')).Hash) { throw 'Launcher differs from packaged application' }
        Check-Shortcut $target $true
        # The marker is a scope and ownership boundary. A missing marker must
        # never let Setup overwrite or uninstall orphaned version inventory.
        $markerBytes = [IO.File]::ReadAllBytes($marker)
        Remove-Item -LiteralPath $marker
        try {
            Check-Exit (Install-Fixture $target) $false 'Repair with missing marker'
            Check-Exit (Remove-Fixture $target) $false 'Uninstall with missing marker'
            if (-not (Test-Path -LiteralPath $launcher)) { throw 'Malformed installation lost its stable launcher' }
        } finally { [IO.File]::WriteAllBytes($marker,$markerBytes) }
        $hold=[IO.File]::Open($gate,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
        try {
            Check-Exit (Install-Fixture $target) $false 'Concurrent repair'
            Check-Exit (Remove-Fixture $target) $false 'Concurrent uninstall'
            if (-not (Test-Path -LiteralPath $launcher)) { throw 'Blocked uninstall removed stable launcher' }
        } finally { $hold.Dispose() }
        $refusal=Join-Path $target 'fixture-refuse-commit'
        'Do not delete' | Set-Content -LiteralPath $refusal -Encoding ascii
        $failed=Install-Fixture $target
        if ($failed -ne 100) { throw "Native commit refusal must be observable as exit 100, got $failed" }
        if (-not (Test-Path $refusal)) { throw 'Failed Setup deleted unowned file' }
        Remove-Item -LiteralPath $refusal
        Check-Exit (Install-Fixture $target) $true 'Repair after failed commit'
        $keep=Join-Path $target 'unknown-owner-directory'
        New-Item -ItemType Directory -Path $keep | Out-Null
        'Retain me' | Set-Content -LiteralPath (Join-Path $keep 'keep.txt') -Encoding ascii
        Check-Exit (Remove-Fixture $target) $true 'Per-user uninstall'
        foreach ($file in @($gate,$marker,$launcher)) { if (Test-Path -LiteralPath $file) { throw "Owned file not removed: $file" } }
        if (-not (Test-Path -LiteralPath (Join-Path $keep 'keep.txt'))) { throw 'Unknown directory was removed' }
        if ((Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'Per-user registration remains' }
        # Real elevated Setup token with /CURRENTUSER must fail before it
        # creates installation state or invokes a writable launcher.
        $elevatedTarget=Join-Path $root 'Elevated current user must refuse'
        $elevatedArgs="/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR=`"$elevatedTarget`" /LOG=`"$(Join-Path $root 'setup.log')`""
        $elevated=Start-Process -FilePath $setup -Verb RunAs -ArgumentList $elevatedArgs -Wait -PassThru
        Check-Exit $elevated.ExitCode $false 'Explicitly elevated current-user Setup'
        if ((Test-Path -LiteralPath (Join-Path $elevatedTarget 'current/Tsugi.exe')) -or (Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'Elevated current-user Setup wrote installation state' }
        Check-Exit (Install-Fixture $allTarget '/ALLUSERS') $true 'All-users Setup'
        foreach ($name in @('TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')) { if (Test-Path -LiteralPath (Join-Path $allTarget $name)) { throw "All-users install contains $name" } }
        Check-Shortcut $allTarget $false
        Check-Exit (Remove-Fixture $allTarget) $true 'All-users uninstall'
        if ((Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'All-users registration remains' }
        Write-Host 'PASS: actual Setup lifecycle, per-user gate/marker/launcher/shortcuts, blocked competing maintenance and missing marker, explicit failed commit, safe retry/uninstall, refusal of elevated current-user Setup and unchanged all-users scope.'
    } else {
        # Use the exact same strict native visual check as the real package.
        # The artifacts here are temporary and do not become test builds.
        & (Join-Path $PSScriptRoot 'test-kai-installer-visual.ps1') -Installer (Join-Path $out 'Tsugi-windows-x64-setup.exe') -EvidenceDir (Join-Path $root 'visual')
        Write-Host 'PASS: isolated inert fixture completed the native visual and cleanup gate. No fixture executable is published.'
    }
} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}
