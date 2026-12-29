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
if ($LifecycleOnly -and $env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'LifecycleOnly must run on a disposable hosted Windows account' }
# A standard worker must be able to validate every ancestor of its test
# install without touching the parent administrator's private profile.
$fixtureParent = if ($LifecycleOnly) { $env:SystemDrive + '\' } else { [IO.Path]::GetTempPath() }
$root = Join-Path $fixtureParent ('kai-compile-only-' + [Guid]::NewGuid().ToString('N'))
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
    # The disposable identity uses the real protocol field, not a bypass of
    # the protocol rule. Production stamps remain in verify-kai-stage.ps1.
    [ordered]@{
        repository='G1NYU/TSUGI'
        commit='0000000000000000000000000000000000000000'
        package_format=1
        launcher_protocol=1
        architecture='windows-x64'
        releaseVersion=$Version
        edition='kai'
        distribution='tsugi'
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'BUILD-INFO.json') -Encoding utf8
    # A disposable inert PE stands in for the native maintenance entrypoint.
    # It accepts only the three lifecycle modes and verifies the exact marker
    # and exclusive gate; it cannot start an application, alter profile data,
    # or simulate successful checks without Setup actually holding the gate.
    $source = Join-Path $root 'MaintenanceFixture.cs'
    @'
using System;
using System.IO;
using System.Collections.Generic;
using System.Web.Script.Serialization;
class MaintenanceFixture {
  static int Main(string[] args) {
    if (args.Length != 1 || (args[0] != "--versioned-setup-check" && args[0] != "--versioned-setup-commit" && args[0] != "--versioned-uninstall")) return 21;
    string root = AppDomain.CurrentDomain.BaseDirectory;
    string marker = Path.Combine(root, ".tsugi-versioned-user");
    string gate = Path.Combine(root, ".tsugi-versioned-gate");
    if (!File.Exists(marker) || File.ReadAllText(marker) != "TSUGI-VERSIONED-USER-1\n" || !File.Exists(gate)) return 22;
    string stamp = Path.Combine(root, "BUILD-INFO.json");
    if (!File.Exists(stamp)) return 25;
    var info = new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(stamp));
    object protocol;
    if (!info.TryGetValue("launcher_protocol", out protocol) || !(protocol is int) || (int)protocol != 1) return 25;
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
    & $csc /nologo /target:winexe /reference:System.Web.Extensions.dll "/out:$(Join-Path $stage 'current/Tsugi.exe')" $source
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

    if (-not $env:TSUGI_OLD_RENDERER_ZIP) { throw 'No pinned old ZIP for migration test' }
    $legacyZip=Get-Item -LiteralPath $env:TSUGI_OLD_RENDERER_ZIP
    if ((Get-FileHash $legacyZip.FullName).Hash.ToLowerInvariant() -cne 'a145646667e4d4b311d99a648994d2e81babb734a19ba7c12c7dce2a636dd2d8') { throw 'Old ZIP mismatch' }
    $legacyAssets=Join-Path $root 'old-assets'
    $assetHashes=@{
            'current/web/static/css/async/pg.bde05ec889.css' = '524b6e8f70a572e624c2fe5e05d56e4ddadc7d8825e41894b05d2e7d8e9f598b'
            'current/web/static/css/async/u.366fdbdb29.css' = 'd0f29617f438ed8ece6d50da9af07990ddebffc0b3284cca26399220fc503a65'
            'current/web/static/css/index.fc455ce603.css' = '65bdc1a56b5ac7f3c053f785e8dbe725e5eb0aca6068ef44756e9379fdf538b8'
            'current/web/static/js/async/1.c7ee7d5886.js' = '6fc890e3a6ef2806c16470e20d05a34fa57bf943bd367bf979a32980ac4d7b01'
            'current/web/static/js/async/12.a5b4c41736.js' = 'a901619ed467ae91efdfd264350aa2ed133449db5444c439c3bf08996b983d39'
            'current/web/static/js/async/2q.027d5dbf08.js' = 'f252198d7d589677ba5dc61e5997bea6f92aa0fa279c884e3403ce68d7fe8156'
            'current/web/static/js/async/4.b44b69ad5d.js' = '80f69161145e4a2203def7e2ab71aaa3f39303f2fa990ae55ba82db79910bba1'
            'current/web/static/js/async/6.d950dd1d85.js' = 'a5c88b5a9fedabf62544591ccd1e390a3298852c4a4c4f015122500c17d38103'
            'current/web/static/js/async/7r.b7859b309d.js' = '0b807d8a186e8aaa55a014979e5f6bf7b6c60e8dcc94f43616ff1913374745ff'
            'current/web/static/js/async/8.e19a820526.js' = 'd5039addff777ccfdccc948ca9909d278e08ae9f345e4ee274caaa8ca448373a'
            'current/web/static/js/async/8g.49b12b225d.js' = '49a27a970c0e3489f019693ebefcc286c4e9843ff8f9b43c58ea5f4e876b9eab'
            'current/web/static/js/async/c.9b48b604ae.js' = 'c57c2d9c899292f02ffee485917f23d33aa0a0c76768d01c4de437b8a3b9cff5'
            'current/web/static/js/async/e.a529cd5679.js' = 'd84e4a077a6ebab93261b945e8954a394bb01f297b6bf3b842890b0401fbee16'
            'current/web/static/js/async/e2.ee83611d22.js' = '145b55c086aee30172450e5f18a621f22af5c37102bc5d0450401e1695870b97'
            'current/web/static/js/async/e7.1d929195b1.js' = '24188370c1930fda826ff8db2e63687f8dea78e92043dcb137ba85f442df8759'
            'current/web/static/js/async/fi.c6c9a10c97.js' = '9c0a12fda1d7f68add638e22c015d409122cb1441d9b8f4778182a66d39d4f48'
            'current/web/static/js/async/gj.1e7593a0ab.js' = 'dab67b9b18df476c04bb7f30dd1f65245d1ef32b266370f271f3bcd6bdd605d4'
            'current/web/static/js/async/k.a6b7542ee3.js' = 'ebfa434e8aa287dcf0717fb171812bebb22febf9325a1115fdc326b9bbeb80af'
            'current/web/static/js/async/le.9ee1b9e293.js' = '7958a32fdf5383f439c6d770427cbe04bad8ef3c92b5d566856b47faadc2b321'
            'current/web/static/js/async/lee.b425832c15.js' = '039354f2381455269905dc99a804d89573da14a7d32f3ee35ca122925bd8664f'
            'current/web/static/js/async/lt.47d3f57a9a.js' = '958472924337dd10664605298ffbcfc80dc942316f793e7cafb796c1565fa060'
            'current/web/static/js/async/nq.3db4136b9f.js' = '4dc13512e69a15e08c283685f7679a66096d9332edaf3d717322e4c4de0dbef1'
            'current/web/static/js/async/pg.1df6a192ab.js' = 'b83dbc4bcf88a71d9bc34f11ca0e44c97b1877f0da60ef16ee781b75e4026b3c'
            'current/web/static/js/async/q6.6fa1c1e633.js' = '405d04737ef5510a5747cd000e6394eeef2025a3735955387371553651871c3c'
            'current/web/static/js/async/ra.647e8597fb.js' = '4fc3d25202e878453337c1a14ee777e1ef046ebb4183a1b400db24545bf03084'
            'current/web/static/js/async/s.05f2dbf8c6.js' = '30940319a3b3e12d6b5d63ec410ab57c6a73df75cd2af246bcf891ffd0b7ded1'
            'current/web/static/js/async/t.ee4f8906f3.js' = '4e5d7104507445a22460489bd3ba18ee669162649ee1e3676f65452618c671c0'
            'current/web/static/js/async/u.23fc261a5f.js' = '76e26cc3a9a0a76029ae675c4fda5b5e6d21a1a04901d38bdd68a16c64c5f509'
            'current/web/static/js/async/y.6b6e32b085.js' = '9e0b7688f0f314d4dcf514e4a3d6b0df6e5deb7683e419f6547d76dbb9649c04'
            'current/web/static/js/async/yv.e56b7acce4.js' = '51200dee8612cfdf3923b06684ce8a85cc45a1e062fe89ccd4c870231f4f2e42'
            'current/web/static/js/async/zm.5ebbaf99bb.js' = 'acf7c00e223bfa98c0ab701a1a0ed68ffbd5aa50d185fe1c589a9485880aa144'
            'current/web/static/js/index.53a2089cca.js' = '45e3ddf0045b90fbc18a47a02aa2e18cdd4ceab37c56cf9ae2e05a7e1686a7c8'
            'current/web/static/licenses.7cb8e106.json' = '7cb8e106b95fbf8a5c8009ae0eccbd5d9e6576d67841d8829c385d7928c58dbc'
    }
    $archive=[IO.Compression.ZipFile]::OpenRead($legacyZip.FullName)
    try {
        foreach ($name in $assetHashes.Keys) {
            $entry=$archive.GetEntry($name)
            if (-not $entry) { throw "Pinned old ZIP missing $name" }
            $assetPath=Join-Path $legacyAssets $name
            New-Item -ItemType Directory -Path (Split-Path -Parent $assetPath) -Force | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$assetPath,$false)
            if ((Get-FileHash $assetPath).Hash.ToLowerInvariant() -cne $assetHashes[$name]) { throw "Old asset SHA mismatch: $name" }
        }
    } finally { $archive.Dispose() }
    $packagedPath='current/web/static/css/async/pg.bde05ec889.css'
    $packagedFile=Join-Path $stage $packagedPath
    New-Item -ItemType Directory -Path (Split-Path -Parent $packagedFile) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $legacyAssets $packagedPath) -Destination $packagedFile
    $tamperedPath='current/web/static/js/async/1.c7ee7d5886.js'
    $assetHashes | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'old-assets.json') -Encoding utf8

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
        function Install-Fixture {
            param([string]$Destination,[string]$Scope='/CURRENTUSER')
            $arguments = "$Scope /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon /DIR=`"$Destination`" /LOG=`"$(Join-Path $root 'setup.log')`""
            return (Start-Process -FilePath $setup -ArgumentList $arguments -Wait -PassThru).ExitCode
        }
        function Remove-Fixture {
            param([string]$Destination)
            $u=@(Get-ChildItem -LiteralPath $Destination -Filter 'unins*.exe' -File)
            if ($u.Count -ne 1) { throw 'Fixture uninstaller missing or ambiguous' }
            return (Start-Process -FilePath $u[0].FullName -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=`"$(Join-Path $root 'uninstall.log')`"" -Wait -PassThru).ExitCode
        }
        function Check-Exit {
            param([int]$ExitCode,[bool]$ExpectedSuccess,[string]$Label)
            if (($ExitCode -eq 0) -ne $ExpectedSuccess) {
                foreach ($name in @('setup.log','uninstall.log')) { $log=Join-Path $root $name; if (Test-Path $log) { Get-Content -LiteralPath $log -Tail 100 | Write-Host } }
                throw "$Label returned $ExitCode"
            }
        }
        function Check-Shortcut {
            param([string]$Destination,[bool]$PerUser)
            $dir = if ($PerUser) { Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs' } else { [Environment]::GetFolderPath('CommonPrograms') }
            $exe = if ($PerUser) { Join-Path $Destination 'TsugiLauncher.exe' } else { Join-Path $Destination 'current/Tsugi.exe' }
            $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $dir 'TSUGI/TSUGI.lnk'))
            if ($shortcut.TargetPath -ne $exe -or $shortcut.WorkingDirectory -ne (Split-Path -Parent $exe)) { throw 'Fixture shortcut target or directory mismatch' }
        }

        # Produce authentic pre-migration uninstall logs with pinned Inno.
        # This small legacy setup uses the same AppId and installed layout.
        $legacyScript=Join-Path $root 'legacy.iss'
        @"
[Setup]
AppId=G1NYU.TSUGI.Windows
AppName=TSUGI
AppVersion=1.1.7
DefaultDirName={autopf}\TSUGI
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=commandline
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=$out
OutputBaseFilename=legacy
SetupLogging=yes
[Files]
Source: "$stage\current\Tsugi.exe"; DestDir: "{app}\current"
Source: "$stage\BUILD-INFO.json"; DestDir: "{app}"
Source: "$stage\.tsugi-installed"; DestDir: "{app}"
Source: "$legacyAssets\current\web\*"; DestDir: "{app}\current\web"; Flags: recursesubdirs createallsubdirs
"@ | Set-Content -LiteralPath $legacyScript -Encoding utf8
        & $compilerPath $legacyScript
        if ($LASTEXITCODE -ne 0) { throw 'Legacy setup fixture failed to compile' }
        $legacy=Join-Path $out 'legacy.exe'
        $oldElevated=Join-Path $root 'Authentic elevated legacy'
        $oldArgs="/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR=`"$oldElevated`""
        $old=Start-Process -FilePath $legacy -Verb RunAs -ArgumentList $oldArgs -Wait -PassThru
        Check-Exit $old.ExitCode $true 'Elevated legacy per-user Setup'
        if (-not (Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'Legacy elevated fixture scope incorrect' }
        $stickyLog=Join-Path $root 'elevated-original.dat'
        $oldLog=@(Get-ChildItem -LiteralPath $oldElevated -Filter 'unins*.dat' -File)
        if ($oldLog.Count -ne 1) { throw 'Elevated legacy log missing' }
        Copy-Item -LiteralPath $oldLog[0].FullName -Destination $stickyLog
        if (([BitConverter]::ToUInt32([IO.File]::ReadAllBytes($stickyLog),332) -band 1) -eq 0) { throw 'Legacy elevated actual log has no sticky admin flag' }
        Check-Exit (Remove-Fixture $oldElevated) $true 'Original elevated legacy uninstaller'
        if (Test-Path $hkcu) { throw 'Elevated old registration remained' }

        function Test-PerUserFixture {
            $target = Join-Path $root 'Custom per user folder'
            $hkcu = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
            $hklm = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
            $principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
            if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Per-user fixture must be genuinely unelevated' }
            if ((Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'Per-user worker needs a clean installation account' }

            # Real standard legacy Setup creates its own registry and valid log.
            $legacyArgs="/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR=`"$target`""
            Check-Exit (Start-Process -FilePath $legacy -ArgumentList $legacyArgs -Wait -PassThru).ExitCode $true 'Standard legacy Setup'
            $oldDat=@(Get-ChildItem -LiteralPath $target -Filter 'unins*.dat' -File)
            if ($oldDat.Count -ne 1) { throw 'Standard old log is ambiguous' }
            $logPath=$oldDat[0].FullName
            $normalBytes=[IO.File]::ReadAllBytes($logPath)
            if (([BitConverter]::ToUInt32($normalBytes,332) -band 65) -ne 0) { throw 'Standard legacy log requires unexpected elevation' }

            $assetHashes=Get-Content -LiteralPath $assetsJson -Raw | ConvertFrom-Json -AsHashtable
            $packagedPath='current/web/static/css/async/pg.bde05ec889.css'
            $tamperedPath='current/web/static/js/async/1.c7ee7d5886.js'
            $unknownPath='current/web/static/unknown-user.txt'
            foreach ($name in $assetHashes.Keys) {
                if ((Get-FileHash -LiteralPath (Join-Path $target $name)).Hash.ToLowerInvariant() -cne $assetHashes[$name]) { throw "Old asset missing from installed legacy fixture: $name" }
            }
            $tampered=Join-Path $target $tamperedPath
            $bytes=[IO.File]::ReadAllBytes($tampered); $bytes[0]=$bytes[0] -bxor 1
            [IO.File]::WriteAllBytes($tampered,$bytes)
            $tamperedHash=(Get-FileHash $tampered).Hash
            Set-Content -LiteralPath (Join-Path $target $unknownPath) -Value 'preserve unknown'
            $unknownHash=(Get-FileHash (Join-Path $target $unknownPath)).Hash

            $payloadHash=(Get-FileHash (Join-Path $target 'current/Tsugi.exe')).Hash
            $profileSentinel=Join-Path $env:LOCALAPPDATA 'TSUGI-migration-user-profile-test.txt'
            Set-Content -LiteralPath $profileSentinel -Value 'preserve me'
            foreach ($case in @('elevated','malformed')) {
                if ($case -eq 'elevated') { $badBytes=[IO.File]::ReadAllBytes($stickyLog) }
                else { $badBytes=[byte[]]$normalBytes.Clone(); $badBytes[444]=$badBytes[444] -bxor 1 }
                [IO.File]::WriteAllBytes($logPath,$badBytes)
                $logHash=(Get-FileHash $logPath).Hash
                Check-Exit (Install-Fixture $target) $false "Legacy $case migration"
                $setupLog=Get-Content -LiteralPath (Join-Path $root 'setup.log') -Raw
                $expected=if ($case -eq 'elevated') { 'requires administrator privileges to uninstall' } else { 'could not verify the original per-user uninstall log' }
                if ($setupLog -notmatch [regex]::Escape($expected)) { throw "Legacy $case did not refuse for expected reason" }
                if ((Get-FileHash $logPath).Hash -cne $logHash -or (Get-FileHash (Join-Path $target 'current/Tsugi.exe')).Hash -cne $payloadHash -or
                    -not (Test-Path $profileSentinel)) { throw "Legacy $case refusal mutated existing files" }
                foreach ($name in @('TsugiLauncher.exe','.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions')) { if (Test-Path -LiteralPath (Join-Path $target $name)) { throw "Legacy $case refusal created $name" } }
            }
            [IO.File]::WriteAllBytes($logPath,$normalBytes)
            $blockCommit=Join-Path $target 'fixture-refuse-commit'
            New-Item -ItemType File -Path $blockCommit | Out-Null
            $failedInitialCommit=Install-Fixture $target
            if ($failedInitialCommit -ne 100) { throw "Initial migration commit refusal returned $failedInitialCommit" }
            foreach ($name in $assetHashes.Keys) {
                if (-not (Test-Path -LiteralPath (Join-Path $target $name))) { throw "Obsolete old asset removed before successful commit: $name" }
            }
            Remove-Item -LiteralPath $blockCommit
            Check-Exit (Install-Fixture $target) $true 'Genuine standard migration repaired after failed commit'

            $retired=0
            foreach ($name in $assetHashes.Keys) {
                $path=Join-Path $target $name
                if ($name -eq $packagedPath) {
                    if ((Get-FileHash $path).Hash.ToLowerInvariant() -cne $assetHashes[$name]) { throw 'Still-packaged old asset removed incorrectly' }
                } elseif ($name -eq $tamperedPath) {
                    if ((Get-FileHash $path).Hash -cne $tamperedHash) { throw 'Tampered old asset removed or changed' }
                } else {
                    if (Test-Path -LiteralPath $path) { throw "Verified obsolete asset not retired: $name" }
                    $retired++
                }
            }
            if ((Get-FileHash (Join-Path $target $unknownPath)).Hash -cne $unknownHash) { throw 'Unknown asset was removed or altered' }
            Write-Host "PASS: $retired genuine obsolete renderer assets retired, still-packaged/tampered/unknown assets preserved"

            if (-not (Test-Path $profileSentinel)) { throw 'Standard migration lost profile' }
            Write-Host 'PASS: elevated original Inno log and malformed CRC rejected before mutation; genuine standard legacy migrated'

            $entry=Get-ItemProperty -LiteralPath $hkcu
            if (Test-Path $hklm) { throw 'Per-user Setup registered All Users' }
            if ($entry.InstallLocation.TrimEnd('\') -ne $target.TrimEnd('\')) { throw 'Per-user registration does not retain selected folder' }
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
            if ((Get-FileHash (Join-Path $target $unknownPath)).Hash -cne $unknownHash) { throw 'Unknown renderer content lost during uninstall' }
            foreach ($file in @($gate,$marker,$launcher)) { if (Test-Path -LiteralPath $file) { throw "Owned file not removed: $file" } }
            if (-not (Test-Path -LiteralPath (Join-Path $keep 'keep.txt'))) { throw 'Unknown directory was removed' }
            if ((Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'Per-user registration remains' }
                Write-Host 'PASS: genuinely unelevated per-user lifecycle and handle-bound gate cleanup'
        }
        # Hosted Windows runners may run as administrator with no split token.
        # Execute the entire per-user test under a disposable standard account,
        # not merely /CURRENTUSER on an elevated parent process. The trusted
        # installer remains read-only to that account; only a test subdir is writable.
        $parentPrincipal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
        if (-not $parentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'LifecycleOnly needs an administrative test parent for All Users and the elevated negative' }
        $userName='tsugiqa'+[Guid]::NewGuid().ToString('N').Substring(0,10)
        $password=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'Aa1!') -AsPlainText -Force
        $testUser=New-LocalUser -Name $userName -Password $password -AccountNeverExpires -PasswordNeverExpires -Description 'Disposable TSUGI installer QA standard user'
        $accountSid=$testUser.SID.Value
        try {
            # Explicitly ensure the new account is a standard user, never an administrator.
            $users=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
            $group=Get-LocalGroup -SID $users
            if (-not (Get-LocalGroupMember -Group $group | Where-Object { $_.SID -eq $testUser.SID })) {
                Add-LocalGroupMember -Group $group -Member $testUser
            }
            $work=Join-Path $root 'standard-user-work'
            New-Item -ItemType Directory -Path $work -Force | Out-Null
            $worker=Join-Path $root 'worker.ps1'
            $workerHeader=@'
param([string]$root,[string]$setup,[string]$legacy,[string]$stickyLog,[string]$assetsJson)
$ErrorActionPreference='Stop'
# Start-Process credentials use a new profile; don't reuse an administrator's
# inherited environment paths when invoking per-user Windows components.
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Worker token unexpectedly elevated' }
$pathKey='HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\'+$identity.User.Value
$profilePath=[Environment]::ExpandEnvironmentVariables((Get-ItemProperty -LiteralPath $pathKey).ProfileImagePath)
if (-not (Test-Path -LiteralPath $profilePath -PathType Container)) { throw 'Standard worker profile did not load' }
$env:USERPROFILE=$profilePath
$env:LOCALAPPDATA=Join-Path $profilePath 'AppData\Local'
$env:APPDATA=Join-Path $profilePath 'AppData\Roaming'
$env:TEMP=Join-Path $env:LOCALAPPDATA 'Temp'
$env:TMP=$env:TEMP
$env:HOME=$profilePath
$env:USERNAME=$identity.Name.Split('\')[-1]
$env:HOMEDRIVE=[IO.Path]::GetPathRoot($profilePath).TrimEnd('\')
$env:HOMEPATH=$profilePath.Substring($env:HOMEDRIVE.Length)
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
Write-Host "Standard token profile: $profilePath"
'@
            $definitions=@('Install-Fixture','Remove-Fixture','Check-Exit','Check-Shortcut','Test-PerUserFixture') | ForEach-Object {
                "function $_ {`n$((Get-Command $_ -CommandType Function).Definition)`n}"
            }
            ($workerHeader + "`n" + ($definitions -join "`n") + "`nTest-PerUserFixture`n") | Set-Content -LiteralPath $worker -Encoding utf8
            & icacls.exe $root /grant "*${accountSid}:(OI)(CI)RX" /T /C | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Could not grant read-only fixture access to the standard worker' }
            & icacls.exe $work /grant "*${accountSid}:(OI)(CI)M" /T /C | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Could not grant standard-user test directory access' }
            $hashBefore=(Get-FileHash -LiteralPath $setup).Hash
            $creds=[PSCredential]::new("$env:COMPUTERNAME\$userName",$password)
            $stdout=Join-Path $work 'worker.log'
            $stderr=Join-Path $work 'worker-errors.log'
            $args="-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$worker`" -root `"$work`" -setup `"$setup`" -legacy `"$legacy`" -stickyLog `"$stickyLog`" -assetsJson `"$(Join-Path $root 'old-assets.json')`""
            $process=Start-Process -FilePath (Join-Path $PSHOME 'pwsh.exe') -Credential $creds -LoadUserProfile -ArgumentList $args -WorkingDirectory $work -RedirectStandardOutput $stdout -RedirectStandardError $stderr -Wait -PassThru
            if (Test-Path -LiteralPath $stdout) { Get-Content -LiteralPath $stdout | Write-Host }
            if (Test-Path -LiteralPath $stderr) { Get-Content -LiteralPath $stderr | Write-Host }
            if ($process.ExitCode -ne 0) { throw "Standard-user fixture exited $($process.ExitCode)" }
            if ((Get-FileHash -LiteralPath $setup).Hash -cne $hashBefore) { throw 'Standard worker modified the trusted installer' }
        } finally {
            Remove-LocalUser -SID $testUser.SID -ErrorAction SilentlyContinue
            Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $accountSid -and -not $_.Loaded -and -not $_.Special } | Remove-CimInstance -ErrorAction SilentlyContinue
        }
        # Real elevated Setup token with /CURRENTUSER must fail before it
        # creates installation state or invokes a writable launcher.
        $elevatedTarget=Join-Path $root 'Elevated current user must refuse'
        $elevatedArgs="/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR=`"$elevatedTarget`" /LOG=`"$(Join-Path $root 'setup.log')`""
        $elevated=Start-Process -FilePath $setup -Verb RunAs -ArgumentList $elevatedArgs -Wait -PassThru
        Check-Exit $elevated.ExitCode $false 'Explicitly elevated current-user Setup'
        if ((Test-Path -LiteralPath (Join-Path $elevatedTarget 'current/Tsugi.exe')) -or (Test-Path $hkcu) -or (Test-Path $hklm)) { throw 'Elevated current-user Setup wrote installation state' }
        Check-Exit (Install-Fixture $allTarget '/ALLUSERS') $true 'All-users Setup'
        $allEntry=Get-ItemProperty -LiteralPath $hklm
        if ((Test-Path $hkcu) -or $allEntry.InstallLocation.TrimEnd('\') -ne $allTarget.TrimEnd('\')) { throw 'All-users registration mismatch' }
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
