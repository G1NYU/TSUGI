# Compile and exercise the complete production Inno script with inert fixture files.
# This disposable setup is installed/uninstalled only on the isolated CI runner,
# never uploaded or allowed into a release payload. The full actual package gate remains mandatory.
param(
    [Parameter(Mandatory)][string]$Compiler,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [switch]$LifecycleOnly,
    [switch]$MachineCompileOnly
)
$ErrorActionPreference = 'Stop'
$compilerPath = (Resolve-Path -LiteralPath $Compiler).Path
$originalScript = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../installer/tsugi.iss')).Path
$script = Join-Path (Split-Path -Parent $originalScript) 'tsugi-machine-temp-probe.iss'
if (-not $MachineCompileOnly -or -not $LifecycleOnly -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or (Test-Path -LiteralPath $script)) { throw 'Disposable machine temp probe only' }
$code=[IO.File]::ReadAllText($originalScript)
$needle='if not (VersionedMachineScope and IsAdmin) then Exit;'
if ([regex]::Matches($code,[regex]::Escape($needle)).Count -ne 1) { throw 'Expected exact machine helper scope check' }
# Only this temporary disposable test installer bypasses canonical scope;
# all actual token, ACL, directory pinning, SHA, and execution code remains exact.
$code=$code.Replace($needle,'if not IsAdmin then Exit;')
$prepare="function PrepareToInstall(var NeedsRestart: Boolean): String;"
$index=$code.IndexOf($prepare)
if($index -lt 0){throw 'Missing PrepareToInstall'}
$body=$code.IndexOf("  Result := '';",$index)
if($body -lt 0){throw 'Missing PrepareToInstall body'}
$bodyEnd=$body+"  Result := '';".Length
$code=$code.Insert($bodyEnd,[Environment]::NewLine + "  if IsAdminInstallMode then begin" + [Environment]::NewLine + "    if not RunMachineMaintenance(False, '--probe-machine-temp') then begin Result := 'Machine temp security probe failed'; Exit; end;" + [Environment]::NewLine + "  end;")
$code=$code.Replace('if not PinMachineTempDirectory(Directory) then Exit;','if not PinMachineTempDirectory(Directory) then begin Log(''MACHINE TEMP PROBE: ancestor/ACL pin failed''); Exit; end;')
$code=$code.Replace('if HelperHandle = THandle($FFFFFFFF) then Exit;','if HelperHandle = THandle($FFFFFFFF) then begin Log(''MACHINE TEMP PROBE: helper handle open failed''); Exit; end;')
[IO.File]::WriteAllText($script,$code,[Text.UTF8Encoding]::new($false))
if ($MachineCompileOnly -and -not $LifecycleOnly) { throw 'Machine compile fixture may only run the isolated lifecycle harness.' }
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
using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Principal;
class MaintenanceFixture {
  static bool ExactAcl(FileSystemSecurity sec, bool directory) {
    if (((SecurityIdentifier)sec.GetOwner(typeof(SecurityIdentifier))).Value!="S-1-5-32-544" || !sec.AreAccessRulesProtected) return false;
    var rules=sec.GetAccessRules(true,true,typeof(SecurityIdentifier));
    if(rules.Count!=2) return false;
    var seen=new HashSet<string>();
    foreach(FileSystemAccessRule r in rules) {
      string sid=((SecurityIdentifier)r.IdentityReference).Value;
      if((sid!="S-1-5-18" && sid!="S-1-5-32-544") || !seen.Add(sid) || r.IsInherited ||
         r.AccessControlType!=AccessControlType.Allow || r.FileSystemRights!=FileSystemRights.FullControl ||
         r.PropagationFlags!=PropagationFlags.None ||
         r.InheritanceFlags!=(directory ? InheritanceFlags.ObjectInherit|InheritanceFlags.ContainerInherit : InheritanceFlags.None)) return false;
    }
    return true;
  }
  static int Main(string[] args) {
    if(args.Length==1 && args[0]=="--probe-machine-temp") {
      if(WindowsIdentity.GetCurrent().Owner.Value!="S-1-5-32-544") return 31;
      string exe=Process.GetCurrentProcess().MainModule.FileName;
      if(!ExactAcl(File.GetAccessControl(exe),false)) return 32;
      if(!ExactAcl(Directory.GetAccessControl(Path.GetDirectoryName(exe)),true)) return 33;
      return 0;
    }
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
    $machineDefinitions = @()
    if ($MachineCompileOnly) {
        # Only compile machine-specific Pascal branches. The fixture cannot
        # run machine maintenance and the lifecycle uses noncanonical custom
        # all-users folders. Real native machine tests are separate.
        $fixtureMachine = Join-Path $root 'TsugiMachineUpdater.exe'
        Copy-Item -LiteralPath (Join-Path $stage 'current/Tsugi.exe') -Destination $fixtureMachine
        $machineDefinitions = @("/DMachineUpdater=$fixtureMachine","/DMachineUpdaterSha256=$((Get-FileHash -LiteralPath $fixtureMachine).Hash.ToLowerInvariant())")
    }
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

    if ($LifecycleOnly) {
        $rendererDir=Join-Path $stage 'current/web/static/js'
        New-Item -ItemType Directory -Path $rendererDir -Force | Out-Null
        foreach ($name in @('a-only.1111111111.js','modified.2222222222.js','shared.3333333333.js')) {
            [IO.File]::WriteAllText((Join-Path $rendererDir $name), 'fixture A ' + $name)
        }
    }
    & (Join-Path $PSScriptRoot 'write-tsugi-renderer-inventory.ps1') -Stage $stage -Version $Version -Commit ('0'*40)

    & $compilerPath "/DStageDir=$stage" "/DOutputDir=$out" "/DAppVersion=$Version" @machineDefinitions $script
    if ($LASTEXITCODE -ne 0) { throw "Pinned Inno full-script compile gate failed: $LASTEXITCODE" }
    if (-not (Test-Path -LiteralPath (Join-Path $out 'Tsugi-windows-x64-setup.exe') -PathType Leaf)) { throw 'Compile-only gate produced no output' }
    Write-Host 'PASS: full production installer script compiled with pinned Inno 6.7.4.'
    if ($LifecycleOnly) {
        if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'LifecycleOnly must run on a disposable hosted Windows account' }
        $setup = Join-Path $out 'Tsugi-windows-x64-setup.exe'

        $outB=Join-Path $root 'out-b'
        New-Item -ItemType Directory -Path $outB | Out-Null
        Remove-Item -LiteralPath (Join-Path $rendererDir 'a-only.1111111111.js'),(Join-Path $rendererDir 'modified.2222222222.js')
        [IO.File]::WriteAllText((Join-Path $rendererDir 'shared.3333333333.js'),'fixture B same name')
        [IO.File]::WriteAllText((Join-Path $rendererDir 'new.4444444444.js'),'fixture B new asset')
        $fixtureBuild=(Get-Content -LiteralPath (Join-Path $stage 'BUILD-INFO.json') -Raw | ConvertFrom-Json)
        $fixtureBuild.commit='1'*40
        $fixtureBuild | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'BUILD-INFO.json') -Encoding utf8
        & (Join-Path $PSScriptRoot 'write-tsugi-renderer-inventory.ps1') -Stage $stage -Version $Version -Commit ('1'*40)
        & $compilerPath "/DStageDir=$stage" "/DOutputDir=$outB" "/DAppVersion=$Version" @machineDefinitions $script
        if ($LASTEXITCODE -ne 0) { throw 'Renderer B Setup compile failed' }
        $setupB=Join-Path $outB 'Tsugi-windows-x64-setup.exe'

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

            # Fresh default: no /CURRENTUSER, /ALLUSERS or /DIR. A real
            # standard account must land in the user Programs directory,
            # register HKCU only and install the fast-update marker.
            $profileDir=Join-Path $env:LOCALAPPDATA 'TSUGI'
            New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
            $defaultSentinel=Join-Path $profileDir 'installer-scope-test.txt'
            [IO.File]::WriteAllText($defaultSentinel,'preserve scope migration data')
            $defaultArgs='/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon'
            Check-Exit (Start-Process -FilePath $setup -ArgumentList $defaultArgs -Wait -PassThru).ExitCode $true 'Fresh default Setup'
            if ((Test-Path $hklm) -or -not (Test-Path $hkcu)) { throw 'Fresh default did not select per-user scope' }
            $defaultRoot=(Get-ItemProperty -LiteralPath $hkcu).InstallLocation.TrimEnd('\')
            if ($defaultRoot -ine (Join-Path $env:LOCALAPPDATA 'Programs\TSUGI')) { throw "Fresh default uses unexpected root: $defaultRoot" }
            if (-not (Test-Path (Join-Path $defaultRoot '.tsugi-versioned-user')) -or
                -not (Test-Path (Join-Path $defaultRoot 'TsugiLauncher.exe'))) { throw 'Fresh default not fast-update-capable' }
            Check-Shortcut $defaultRoot $true
            Check-Exit (Start-Process -FilePath $setup -ArgumentList $defaultArgs -Wait -PassThru).ExitCode $true 'Existing per-user default repair'
            if ((Test-Path $hklm) -or (Get-ItemProperty -LiteralPath $hkcu).InstallLocation.TrimEnd('\') -ine $defaultRoot) { throw 'Default repair changed per-user scope/root' }
            Check-Exit (Remove-Fixture $defaultRoot) $true 'Fresh default uninstall'
            if ((Test-Path $hkcu) -or (Test-Path $hklm) -or [IO.File]::ReadAllText($defaultSentinel) -cne 'preserve scope migration data') { throw 'Default uninstall changed user data or retained registration' }
            Write-Host 'PASS: fresh no-override Setup defaults to user Programs, HKCU, stable launcher; default repair preserves scope and uninstall preserves profile.'

            # Real standard legacy Setup creates its own registry and valid log.
            $legacyArgs="/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR=`"$target`""
            Check-Exit (Start-Process -FilePath $legacy -ArgumentList $legacyArgs -Wait -PassThru).ExitCode $true 'Standard legacy Setup'
            $oldDat=@(Get-ChildItem -LiteralPath $target -Filter 'unins*.dat' -File)
            if ($oldDat.Count -ne 1) { throw 'Standard old log is ambiguous' }
            $logPath=$oldDat[0].FullName
            $normalBytes=[IO.File]::ReadAllBytes($logPath)
            if (([BitConverter]::ToUInt32($normalBytes,332) -band 65) -ne 0) { throw 'Standard legacy log requires unexpected elevation' }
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
            Check-Exit (Install-Fixture $target) $true 'Genuine standard old-to-versioned migration'
            if (-not (Test-Path $profileSentinel)) { throw 'Standard migration lost profile' }
            Write-Host 'PASS: elevated original Inno log and malformed CRC rejected before mutation; genuine standard legacy migrated'

            $entry=Get-ItemProperty -LiteralPath $hkcu
            if (Test-Path $hklm) { throw 'Per-user Setup registered All Users' }
            if ($entry.InstallLocation.TrimEnd('\') -ne $target.TrimEnd('\')) { throw 'Per-user registration does not retain selected folder' }

            $stateKey='HKCU:\Software\G1NYU\TSUGI\InstallerState'
            $stateName='RendererInventoryV1'
            $inventoryA=Get-ItemPropertyValue -LiteralPath $stateKey -Name $stateName
            if ($inventoryA -notmatch 'a-only\.1111111111\.js' -or $inventoryA -notmatch ('0'*40)) { throw 'A ownership missing after successful Setup' }
            $assetA=Join-Path $target 'current/web/static/js/a-only.1111111111.js'
            $assetModified=Join-Path $target 'current/web/static/js/modified.2222222222.js'
            $assetShared=Join-Path $target 'current/web/static/js/shared.3333333333.js'
            $assetUnknown=Join-Path $target 'current/web/static/js/unknown.5555555555.js'
            $modifiedBytes=[IO.File]::ReadAllBytes($assetModified)
            $modifiedBytes[0]=$modifiedBytes[0] -bxor 1
            [IO.File]::WriteAllBytes($assetModified,$modifiedBytes)
            $modifiedHash=(Get-FileHash $assetModified).Hash
            [IO.File]::WriteAllText($assetUnknown,'unknown user content')
            $unknownHash=(Get-FileHash $assetUnknown).Hash
            $setup=$setupB
            # First corrupt the digest; a successful B repair must keep A extras
            # because no trustworthy prior inventory can be parsed.
            $corruptPrefix=if ($inventoryA[0] -eq '0') {'1'} else {'0'}
            Set-ItemProperty -LiteralPath $stateKey -Name $stateName -Value ($corruptPrefix + $inventoryA.Substring(1))
            Check-Exit (Install-Fixture $target) $true 'Repair with corrupt renderer inventory'
            if (-not (Test-Path $assetA)) { throw 'Corrupt inventory allowed obsolete deletion' }
            # A syntactically valid digest with a path escaping the allowed
            # renderer namespace also cannot claim ownership.
            $payload=$inventoryA.Substring(65).Replace('current\web\static\js\a-only.1111111111.js','current\music-tools\compile-only.txt')
            $forgedDigest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::Unicode.GetBytes($payload))).ToLowerInvariant()
            Set-ItemProperty -LiteralPath $stateKey -Name $stateName -Value ($forgedDigest + "`n" + $payload)
            Check-Exit (Install-Fixture $target) $true 'Repair with out-of-scope inventory entry'
            if (-not (Test-Path $assetA) -or -not (Test-Path (Join-Path $target 'current/music-tools/compile-only.txt'))) { throw 'Invalid inventory allowed out-of-scope deletion' }
            # Restore the verified prior committed A record to reproduce the
            # failed-B-commit then successful retry pathway.
            Set-ItemProperty -LiteralPath $stateKey -Name $stateName -Value $inventoryA
            $refuse=Join-Path $target 'fixture-refuse-commit'
            New-Item -ItemType File -Path $refuse | Out-Null
            $failedB=Install-Fixture $target
            if ($failedB -ne 100 -or -not (Test-Path $assetA) -or
                (Get-ItemPropertyValue -LiteralPath $stateKey -Name $stateName) -cne $inventoryA) { throw 'Failed B commit discarded prior ownership or payload' }
            Remove-Item -LiteralPath $refuse
            Check-Exit (Install-Fixture $target) $true 'A to B renderer repair retry'
            if ((Test-Path $assetA) -or (Get-FileHash $assetModified).Hash -cne $modifiedHash -or
                (Get-FileHash $assetUnknown).Hash -cne $unknownHash -or
                [IO.File]::ReadAllText($assetShared) -cne 'fixture B same name') { throw 'Renderer retirement did not preserve modified, shared or unknown content' }
            $inventoryB=Get-ItemPropertyValue -LiteralPath $stateKey -Name $stateName
            if ($inventoryB -match 'a-only\.1111111111\.js' -or $inventoryB -notmatch 'new\.4444444444\.js' -or $inventoryB -notmatch ('1'*40)) { throw 'B ownership record did not replace A after commit' }
            Write-Host 'PASS: A to B persisted renderer inventory; corrupt/out-of-scope record preserved files; failed commit retained A record; retry retired exact A-only file and preserved tampered/shared/unknown'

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
            if (Get-ItemProperty -LiteralPath $stateKey -Name $stateName -ErrorAction SilentlyContinue) { throw 'Installer renderer ownership value survived uninstall' }
            if ((Get-FileHash $assetUnknown).Hash -cne $unknownHash) { throw 'Unknown renderer content removed by uninstaller' }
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
param([string]$root,[string]$setup,[string]$legacy,[string]$stickyLog,[string]$setupB)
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
            $args="-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$worker`" -root `"$work`" -setup `"$setup`" -legacy `"$legacy`" -stickyLog `"$stickyLog`" -setupB `"$setupB`""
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
        # The lowest default must not convert an existing all-users install.
        # No explicit scope flag and no /DIR: Inno uses its previous registry scope/root.
        $allProfile=Join-Path $env:LOCALAPPDATA 'TSUGI'
        New-Item -ItemType Directory -Path $allProfile -Force | Out-Null
        $allSentinel=Join-Path $allProfile ('scope-profile-'+[Guid]::NewGuid().ToString('N')+'.txt')
        [IO.File]::WriteAllText($allSentinel,'preserve original user profile')
        try {
            Check-Exit (Start-Process -FilePath $setup -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon' -Wait -PassThru).ExitCode $true 'Existing all-users default repair'
            if ((Test-Path $hkcu) -or (Get-ItemProperty -LiteralPath $hklm).InstallLocation.TrimEnd('\') -ine $allTarget.TrimEnd('\')) { throw 'Default repair changed existing all-users scope/root' }
            Check-Shortcut $allTarget $false
            Check-Exit (Remove-Fixture $allTarget) $true 'All-users uninstall'
            if ([IO.File]::ReadAllText($allSentinel) -cne 'preserve original user profile') { throw 'All-users maintenance modified user profile' }
            Write-Host 'PASS: explicit All Users remains supported; no-override repair retains existing all-users scope; profile preserved.'
        } finally { Remove-Item -LiteralPath $allSentinel -ErrorAction SilentlyContinue }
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
    if (Test-Path -LiteralPath $script -PathType Leaf) { Remove-Item -LiteralPath $script -Force }
}
