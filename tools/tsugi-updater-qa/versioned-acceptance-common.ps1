# Windows-only acceptance helpers. Never run on a developer/production machine.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or [string]::IsNullOrWhiteSpace($env:RUNNER_TEMP) -or -not $IsWindows) {
    throw 'Versioned updater acceptance requires a fresh disposable Windows GitHub Actions runner.'
}
$script:AppId = 'G1NYU.TSUGI.Windows'
$script:UserReg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
$script:MachineReg = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
$script:OldCommit = 'cc76a6478a7bff236f82fdf638f1d326402568a9'
$script:OldDigest = '575f4d8ccb01c16be19ea5fe60e360935fd14e0792c0d074c6d5afedd27d93b5'
$script:OldVersion = '1.1.7'
function Same-Path([string]$A, [string]$B) {
    return [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($A).TrimEnd('\'), [IO.Path]::GetFullPath($B).TrimEnd('\'))
}
function File-Sha([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing file: $Path" }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Assert-Hash([string]$Path,[string]$Digest) {
    if ($Digest -cnotmatch '^[0-9a-f]{64}$' -or (File-Sha $Path) -cne $Digest) { throw "Unexpected SHA256: $Path" }
}
function Assert-Marker([string]$Path,[string]$Expected) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or [IO.File]::ReadAllText($Path) -cne $Expected) {
        throw "Unexpected marker: $Path"
    }
}
function Assert-FreshAccount {
    $data = Join-Path $env:LOCALAPPDATA 'TSUGI'
    $links = @(Get-Links) + @(Get-Links -AllUsers)
    if ((Test-Path -LiteralPath $script:UserReg) -or (Test-Path -LiteralPath $script:MachineReg) -or
        (Test-Path -LiteralPath $data) -or @($links | Where-Object { Test-Path -LiteralPath $_ }).Count -ne 0 -or
        @(Get-Process -Name 'Tsugi','TsugiLauncher' -ErrorAction SilentlyContinue).Count -ne 0) {
        throw 'Requires a fresh disposable account; refusing to alter existing install/profile/shortcuts.'
    }
}
function Get-ZipWitness([string]$Path,[string]$Digest,[string]$Commit,[string]$Version) {
    Assert-Hash $Path $Digest
    if ($Commit -cnotmatch '^[0-9a-f]{40}$' -or $Version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'Invalid expected candidate identity' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $sha = [Security.Cryptography.SHA256]::Create()
    $file = [IO.File]::Open($Path,'Open','Read','Read')
    try {
        $archive=[IO.Compression.ZipArchive]::new($file,[IO.Compression.ZipArchiveMode]::Read,$true)
        try {
            $paths = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            $files = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
            foreach($entry in $archive.Entries) {
                $name = $entry.FullName
                if ([IO.Path]::IsPathRooted($name) -or $name -match '[\\:]|(^|/)\.\.?(/|$)' -or -not $paths.Add($name.TrimEnd('/'))) { throw "Invalid or duplicate fixture path: $name" }
                if ($name.EndsWith('/')) { continue }
                if ($name -cnotin @('.portable','BUILD-INFO.json','LICENSE','README-TEST.txt') -and -not $name.StartsWith('current/',[StringComparison]::Ordinal)) { throw "Unexpected fixture root entry: $name" }
                $stream=$entry.Open()
                try { $files.Add($name,[Convert]::ToHexString($sha.ComputeHash($stream)).ToLowerInvariant()) }
                finally { $stream.Dispose() }
            }
            if (-not $files.ContainsKey('current/Tsugi.exe') -or -not $files.ContainsKey('BUILD-INFO.json') -or -not $files.ContainsKey('.portable')) { throw 'Fixture missing required identity' }
            if ($archive.GetEntry('.portable').Length -ne 0) { throw 'Portable marker must be empty' }
            $reader = [IO.StreamReader]::new($archive.GetEntry('BUILD-INFO.json').Open())
            try { $build = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
            if ($build.repository -cne 'G1NYU/TSUGI' -or $build.commit -cne $Commit -or $build.releaseVersion -cne $Version -or
                $build.distribution -cne 'tsugi' -or $build.edition -cne 'kai' -or $build.architecture -cne 'windows-x64' -or $build.package_format -ne 1) {
                throw 'Fixture portable identity does not match independently pinned source/version.'
            }
            if ([version]$Version -gt [version]'1.1.7' -and ($null -eq $build.PSObject.Properties['launcher_protocol'] -or ($build.launcher_protocol -isnot [int] -and $build.launcher_protocol -isnot [long]) -or $build.launcher_protocol -ne 1)) { throw 'Fixture requires numeric launcher_protocol:1' }
            return [pscustomobject]@{ Path=$Path; Digest=$Digest; Commit=$Commit; Version=$Version; Files=$files; Build=$build; Bytes=(Get-Item -LiteralPath $Path).Length }
        } finally { $archive.Dispose() }
    } finally { $file.Dispose(); $sha.Dispose() }
}
function Assert-Payload([string]$Root,$Witness,[switch]$Portable) {
    if (-not (Test-Path -LiteralPath (Join-Path $Root 'current') -PathType Container)) { throw 'No payload directory' }
    $actual = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($item in Get-ChildItem -LiteralPath (Join-Path $Root 'current') -Recurse -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected redirected payload path: $($item.FullName)" }
        if ($item.PSIsContainer) { continue }
        $relative = [IO.Path]::GetRelativePath($Root,$item.FullName).Replace('\','/')
        if (-not $actual.Add($relative) -or -not $Witness.Files.ContainsKey($relative)) { throw "Unexpected installed payload file: $relative" }
        Assert-Hash $item.FullName $Witness.Files[$relative]
    }
    foreach ($name in $Witness.Files.Keys) {
        if ($name.StartsWith('current/',[StringComparison]::Ordinal) -and -not $actual.Contains($name)) { throw "Installed payload missing $name" }
    }
    foreach ($name in @('BUILD-INFO.json','LICENSE')) { Assert-Hash (Join-Path $Root $name) $Witness.Files[$name] }
    if ($Portable -or (Split-Path -Leaf $Root) -cmatch '^tsugi-package-stage-[0-9a-f]{32}$') {
        Assert-Hash (Join-Path $Root 'README-TEST.txt') $Witness.Files['README-TEST.txt']
    }
    if ($Portable) {
        Assert-Marker (Join-Path $Root '.portable') ''
        if (Test-Path -LiteralPath (Join-Path $Root '.tsugi-installed')) { throw 'Portable test incorrectly created installation marker' }
    } else {
        Assert-Marker (Join-Path $Root '.tsugi-installed') ("TSUGI-INSTALLATION-1" + [char]10)
        if (Test-Path -LiteralPath (Join-Path $Root '.portable')) { throw 'Installed payload incorrectly marked portable' }
    }
    Write-Host "PASS exact payload commit=$($Witness.Commit) version=$($Witness.Version) files=$($actual.Count)"
}
function Assert-Registration([string]$Root,[string]$Version,[switch]$AllUsers) {
    $scope = if ($AllUsers) { $script:MachineReg } else { $script:UserReg }
    $other = if ($AllUsers) { $script:UserReg } else { $script:MachineReg }
    if (Test-Path -LiteralPath $other) { throw 'Duplicate/wrong installation scope' }
    $entry = Get-ItemProperty -LiteralPath $scope
    if ($entry.DisplayName -notlike 'TSUGI*' -or $entry.DisplayName -like 'TSUGI Kai*' -or
        $entry.DisplayVersion -cne $Version -or -not (Same-Path $entry.InstallLocation $Root)) {
        throw "Wrong installed registration identity: $($entry.DisplayVersion)"
    }
}
function Get-Links([switch]$AllUsers) {
    $programs = if ($AllUsers) { [Environment]::GetFolderPath('CommonPrograms') } elseif ($env:TSUGI_QA_PROGRAMS) { $env:TSUGI_QA_PROGRAMS } else { [Environment]::GetFolderPath('Programs') }
    $desktop = if ($AllUsers) { [Environment]::GetFolderPath('CommonDesktopDirectory') } elseif ($env:TSUGI_QA_DESKTOP) { $env:TSUGI_QA_DESKTOP } else { [Environment]::GetFolderPath('DesktopDirectory') }
    return @((Join-Path $programs 'TSUGI\TSUGI.lnk'),(Join-Path $desktop 'TSUGI.lnk'))
}
function Assert-Links([string]$Root,[switch]$AllUsers,[switch]$Legacy) {
    $exe = if ($AllUsers -or $Legacy) { Join-Path $Root 'current/Tsugi.exe' } else { Join-Path $Root 'TsugiLauncher.exe' }
    $working = Split-Path -Parent $exe
    $shell = New-Object -ComObject WScript.Shell
    $propertyShell = New-Object -ComObject Shell.Application
    foreach($link in Get-Links -AllUsers:$AllUsers) {
        if (-not (Test-Path -LiteralPath $link -PathType Leaf)) { throw "Missing shortcut: $link" }
        $saved = $shell.CreateShortcut($link)
        if (-not (Same-Path $saved.TargetPath $exe) -or -not (Same-Path $saved.WorkingDirectory $working)) { throw "Shortcut executable/working directory mismatch: $link" }
        if ($saved.IconLocation -notmatch '^(.*),\s*0\s*$' -or -not (Same-Path ([Environment]::ExpandEnvironmentVariables($Matches[1].Trim().Trim('"'))) $exe)) { throw "Shortcut icon mismatch: $link" }
        $folder = $propertyShell.NameSpace((Split-Path -Parent $link))
        $item = if ($folder) { $folder.ParseName((Split-Path -Leaf $link)) } else { $null }
        if (-not $item -or [string]$item.ExtendedProperty('System.AppUserModel.ID') -cne $script:AppId) { throw "Shortcut AppID mismatch: $link" }
    }
}
function Assert-AppId([string]$Exe) {
    $p = Start-Process -FilePath $Exe -ArgumentList @('--check-windows-app-id',$script:AppId) -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "App identity probe failed: $Exe" }
}
function Install-Verified([string]$Setup,[string]$Digest,[string]$Root,[switch]$AllUsers,[switch]$ExpectFailure) {
    Assert-Hash $Setup $Digest
    $scope = if ($AllUsers) { '/ALLUSERS' } else { '/CURRENTUSER' }
    $arguments = $scope + ' /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon /DIR="' + $Root + '"'
    $p = Start-Process -FilePath $Setup -ArgumentList $arguments -PassThru -Wait
    if ($ExpectFailure) {
        if ($p.ExitCode -eq 0) { throw 'Setup unexpectedly succeeded despite active/locked installation.' }
    } elseif ($p.ExitCode -ne 0) { throw "Setup failed: $($p.ExitCode)" }
    return $p.ExitCode
}
function Remove-VerifiedInstall([string]$Root,[switch]$AllUsers,[switch]$ExpectFailure) {
    $entry = Get-ItemProperty -LiteralPath $(if ($AllUsers) { $script:MachineReg } else { $script:UserReg })
    if (-not (Same-Path $entry.InstallLocation $Root)) { throw 'Refusing uninstaller for a different install root' }
    $uninstallers = @(Get-ChildItem -LiteralPath $Root -File -Filter 'unins*.exe')
    if ($uninstallers.Count -ne 1) { throw 'Expected one known Inno uninstaller' }
    $p = Start-Process -FilePath $uninstallers[0].FullName -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru -Wait
    if ($ExpectFailure) {
        if ($p.ExitCode -eq 0) { throw 'Uninstall unexpectedly accepted a locked/tampered install.' }
    } elseif ($p.ExitCode -ne 0) { throw "Uninstall failed: $($p.ExitCode)" }
}
# Native visible HWND, not a process-name timing proxy.
if (-not ('TsugiAcceptanceWin' -as [type])) { Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TsugiAcceptanceWin {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder value, int count);
    public static string ClassName(IntPtr hwnd) { var value=new StringBuilder(256); return GetClassNameW(hwnd,value,value.Capacity)>0?value.ToString():String.Empty; }
}
'@ }
function Wait-ExactApp([string]$Exe,[string]$Digest,[int]$NotPid=0,[int]$TimeoutMs=45000) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        $apps=@(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object {
            $_.Id -ne $NotPid -and $_.Path -and (Same-Path $_.Path $Exe)
        })
        if ($apps.Count -gt 1) { throw 'More than one exact TSUGI app process' }
        if ($apps.Count -eq 1) {
            $p=$apps[0]; $p.Refresh()
            if (-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero -and
                [TsugiAcceptanceWin]::IsWindowVisible($p.MainWindowHandle) -and [TsugiAcceptanceWin]::ClassName($p.MainWindowHandle) -cne '#32770' -and $p.MainWindowTitle -match '^(?i:TSUGI)$') {
                $observed=[Diagnostics.Stopwatch]::GetTimestamp()
                Assert-Hash $p.Path $Digest
                $p | Add-Member -NotePropertyName TsugiObservedAt -NotePropertyValue $observed -Force
                return $p
            }
        }
        Start-Sleep -Milliseconds 30
    } while ($clock.ElapsedMilliseconds -lt $TimeoutMs)
    throw "Actual exact TSUGI window absent: $Exe"
}

# Stable launcher may display a real modal error dialog for refused startup.
# Dismiss only the exact disposable launcher's own #32770 Tsugi dialog.
# Never mistake an error MessageBox for a visible actual app window.
function Wait-DeniedLauncher($Process,[string]$ExpectedExe) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        $Process.Refresh()
        if ($Process.HasExited) {
            if ($Process.ExitCode -eq 0) { throw 'Refused launcher returned success' }
            return
        }
        if (-not (Same-Path $Process.Path $ExpectedExe)) { throw 'Wrong process to dismiss' }
        $hwnd=$Process.MainWindowHandle
        if ($hwnd -ne [IntPtr]::Zero -and [TsugiAcceptanceWin]::IsWindowVisible($hwnd)) {
            if ([TsugiAcceptanceWin]::ClassName($hwnd) -cne '#32770' -or $Process.MainWindowTitle -cnotmatch '^(?i:TSUGI)$') { throw 'Locked stable launcher opened an unexpected non-error window' }
            if (-not $Process.CloseMainWindow() -or -not $Process.WaitForExit(10000) -or $Process.ExitCode -eq 0) { throw 'Locked launcher error dialog did not dismiss with failure' }
            return
        }
        Start-Sleep -Milliseconds 50
    } while ($clock.ElapsedMilliseconds -lt 10000)
    throw 'Locked stable launcher did not fail or show its own error dialog'
}
function Close-ExactApp($Process,[string]$Exe) {
    $Process.Refresh()
    if ($Process.HasExited -or -not (Same-Path $Process.Path $Exe)) { throw 'Wrong process to close' }
    if (-not $Process.CloseMainWindow() -or -not $Process.WaitForExit(45000)) { throw 'App failed graceful close; no force kill or promotion.' }
}
function Wait-Profile([string]$Directory) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    while (-not (Test-Path -LiteralPath $Directory -PathType Container)) {
        if ($clock.ElapsedMilliseconds -gt 30000) { throw 'Real WebView2 profile absent' }
        Start-Sleep -Milliseconds 100
    }
}
function New-ProfileWitness([string]$Data,[string]$Id) {
    Wait-Profile (Join-Path $Data 'WebView2')
    $a=Join-Path $Data "installed-updater-$Id.txt"
    $b=Join-Path $Data "WebView2/installed-updater-$Id.txt"
    [IO.File]::WriteAllText($a,"profile-$Id")
    [IO.File]::WriteAllText($b,"webview-$Id")
    return [pscustomobject]@{Data=$a;DataHash=(File-Sha $a);WebView=$b;WebViewHash=(File-Sha $b)}
}
function Assert-Profile($Profile) {
    Assert-Hash $Profile.Data $Profile.DataHash
    Assert-Hash $Profile.WebView $Profile.WebViewHash
}
function Read-Journal([string]$Root) {
    $path=Join-Path $Root '.tsugi-versions/active-version.json'
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Version journal absent' }
    # Read a complete old/new atomic snapshot without denying DELETE sharing;
    # our observer must never itself block the production MoveFileEx commit.
    $share=[IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
    $file=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,$share)
    try {
        $reader=[IO.StreamReader]::new($file)
        try { $record=$reader.ReadToEnd() | ConvertFrom-Json } finally {$reader.Dispose()}
    } finally {$file.Dispose()}
    if ($record.format -ne 1 -or $record.active.commit -cnotmatch '^[0-9a-f]{40}$' -or $record.active.layout -cnotin @('legacy','staged')) { throw 'Unexpected journal schema' }
    return $record
}
function Get-StageRoot([string]$Root,$Version) {
    if ($Version.layout -cne 'staged' -or $Version.nonce -cnotmatch '^[0-9a-f]{32}$' -or
        $Version.package_sha256 -cnotmatch '^[0-9a-f]{64}$' -or $Version.tree_sha256 -cnotmatch '^[0-9a-f]{64}$') { throw 'Unexpected staged version identity' }
    return Join-Path $Root ".tsugi-versions/tsugi-package-stage-$($Version.nonce)"
}
function Assert-Committed([string]$Root,$Witness,[switch]$Legacy,[switch]$AllowTrial) {
    $j=Read-Journal $Root
    if ($j.active.commit -cne $Witness.Commit -or (-not $AllowTrial -and $null -ne $j.trial)) { throw 'Unexpected committed version or stranded pending trial' }
    if ($Legacy) {
        if ($j.active.layout -cne 'legacy') { throw 'Expected legacy committed version' }
        return $Root
    }
    if ($j.active.layout -cne 'staged' -or $j.active.package_sha256 -cne $Witness.Digest) { throw 'Active stage differs from exact verified package' }
    return Get-StageRoot $Root $j.active
}
function Read-GitBlob([string]$Object) {
    # Standard-user worker receives only these exact old bytes from its
    # read-only parent-owned fixture directory, not access to .git or secrets.
    if ($env:TSUGI_QA_PINNED_HELPER_DIR) {
        $allowed=@{
            "$($script:OldCommit):packages/desktop/app/src/tsugi_update_handoff.ps1"='tsugi_update_handoff.ps1'
            "$($script:OldCommit):packages/desktop/app/src/tsugi_update_bootstrap.ps1"='tsugi_update_bootstrap.ps1'
        }
        if (-not $allowed.ContainsKey($Object)) { throw 'Worker may read only exact published updater blobs' }
        $pins=Get-Content -LiteralPath (Join-Path $env:TSUGI_QA_PINNED_HELPER_DIR 'pins.json') -Raw | ConvertFrom-Json
        if ($pins.commit -cne $script:OldCommit) { throw 'Worker helper bundle commit mismatch' }
        $name=$allowed[$Object]
        $path=Join-Path $env:TSUGI_QA_PINNED_HELPER_DIR $name
        $digest=$pins.files.PSObject.Properties[$name].Value
        Assert-Hash $path $digest
        return ,[IO.File]::ReadAllBytes($path)
    }
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=(Get-Command git).Source
    $psi.ArgumentList.Add('cat-file'); $psi.ArgumentList.Add('blob'); $psi.ArgumentList.Add($Object)
    $psi.UseShellExecute=$false; $psi.RedirectStandardOutput=$true
    $p=[Diagnostics.Process]::Start($psi)
    $bytes=[IO.MemoryStream]::new()
    try {
        $p.StandardOutput.BaseStream.CopyTo($bytes)
        $p.WaitForExit()
        if ($p.ExitCode -ne 0) { throw "Cannot read pinned helper: $Object" }
        return ,$bytes.ToArray()
    } finally {$bytes.Dispose();$p.Dispose()}
}
# Invoke the exact old source helper with the same pin and READY/permit protocol
# as native; only the network and renderer click boundary is simulated.
function Invoke-PublishedHandoff([string]$Root,$Old,[string]$Setup,[string]$SetupSha,$Witness) {
    Assert-Hash $Setup $SetupSha
    $helperBytes=Read-GitBlob "$($script:OldCommit):packages/desktop/app/src/tsugi_update_handoff.ps1"
    $bootstrapBytes=Read-GitBlob "$($script:OldCommit):packages/desktop/app/src/tsugi_update_bootstrap.ps1"
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes([Text.Encoding]::UTF8.GetString($bootstrapBytes)))
    foreach ($arg in @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$encoded)) { $psi.ArgumentList.Add($arg) }
    $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true
    $psi.WorkingDirectory=[IO.Path]::GetTempPath()
    $psi.RedirectStandardInput=$true; $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true
    $psi.EnvironmentVariables['TSUGI_HANDOFF_SCRIPT']=[Convert]::ToBase64String($helperBytes)
    . (Join-Path $PSScriptRoot 'pin-test-installer.ps1')
    $pin=Open-TestVerifiedInstaller $Setup $SetupSha ([Text.Encoding]::UTF8.GetString($helperBytes))
    $helper=[Diagnostics.Process]::Start($psi)
    $errors=$helper.StandardError.ReadToEndAsync()
    try {
        $payload=[ordered]@{
            parent=$Old.Id;installer=$Setup;root=$Root;commit=$Witness.Commit;tag="v$($Witness.Version)"
            fileIdentity=[TsugiInstallerPin]::Identity($pin)
        } | ConvertTo-Json -Compress
        $wire=[Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload)) + [char]10)
        $pipe=$helper.StandardInput.BaseStream
        $pipe.Write($wire,0,$wire.Length); $pipe.Flush()
        $ready=$helper.StandardOutput.ReadLineAsync()
        if (-not $ready.Wait(30000) -or $ready.Result -cne 'READY') { throw 'Published helper did not issue READY' }
        $pin.Dispose(); $pin=$null
        $blocked=$false
        try { $write=[IO.File]::Open($Setup,'Open','Write','ReadWrite');$write.Dispose() } catch {$blocked=$true}
        if (-not $blocked) { throw 'Helper released verified Setup pin before install' }
        $remaining=$helper.StandardOutput.ReadToEndAsync()
        $clock=[Diagnostics.Stopwatch]::StartNew()
        $pipe.WriteByte(1);$pipe.Flush();$helper.StandardInput.Close()
        $exe=Join-Path $Root 'current/Tsugi.exe'
        Close-ExactApp $Old $exe
        if (-not $helper.WaitForExit(360000)) { throw 'Published helper still active; do not race Setup.' }
        if ($helper.ExitCode -ne 0) { throw "Published helper failed: $($helper.ExitCode): $($errors.Result)" }
        $next=Wait-ExactApp $exe $Witness.Files['current/Tsugi.exe'] $Old.Id
        Write-Host "MIGRATION_CLOSE_TO_VISIBLE_MS=$($clock.ElapsedMilliseconds) old=$($Old.Id) new=$($next.Id)"
        return $next
    } finally { if ($pin) { $pin.Dispose() }; if ($helper.HasExited) { $helper.Dispose() } }
}

# Independent computation from the production FNV-1a profile mutex contract.
# Use BigInteger to model unsigned 64-bit wrapping deterministically in pwsh.
function Get-ProfileMutexName([string]$Path) {
    $dataPath=[IO.Path]::GetFullPath($Path).ToLowerInvariant()
    $hash=[System.Numerics.BigInteger]::Parse('14695981039346656037')
    $prime=[System.Numerics.BigInteger]::Parse('1099511628211')
    $mask=[System.Numerics.BigInteger]::Parse('18446744073709551615')
    foreach ($byte in [Text.Encoding]::UTF8.GetBytes($dataPath)) {
        $hash=(($hash -bxor [System.Numerics.BigInteger]$byte) * $prime) -band $mask
    }
    return ('Local\AIOStreamsDesktop-' + ([uint64]$hash).ToString('x16'))
}
) {
        Assert-Hash (Join-Path $Root 'README-TEST.txt') $Witness.Files['README-TEST.txt']
    }
    if ($Portable) {
        Assert-Marker (Join-Path $Root '.portable') ''
        if (Test-Path -LiteralPath (Join-Path $Root '.tsugi-installed')) { throw 'Portable test incorrectly created installation marker' }
    } else {
        Assert-Marker (Join-Path $Root '.tsugi-installed') ("TSUGI-INSTALLATION-1" + [char]10)
        if (Test-Path -LiteralPath (Join-Path $Root '.portable')) { throw 'Installed payload incorrectly marked portable' }
    }
    Write-Host "PASS exact payload commit=$($Witness.Commit) version=$($Witness.Version) files=$($actual.Count)"
}
function Assert-Registration([string]$Root,[string]$Version,[switch]$AllUsers) {
    $scope = if ($AllUsers) { $script:MachineReg } else { $script:UserReg }
    $other = if ($AllUsers) { $script:UserReg } else { $script:MachineReg }
    if (Test-Path -LiteralPath $other) { throw 'Duplicate/wrong installation scope' }
    $entry = Get-ItemProperty -LiteralPath $scope
    if ($entry.DisplayName -notlike 'TSUGI*' -or $entry.DisplayName -like 'TSUGI Kai*' -or
        $entry.DisplayVersion -cne $Version -or -not (Same-Path $entry.InstallLocation $Root)) {
        throw "Wrong installed registration identity: $($entry.DisplayVersion)"
    }
}
function Get-Links([switch]$AllUsers) {
    $programs = if ($AllUsers) { [Environment]::GetFolderPath('CommonPrograms') } elseif ($env:TSUGI_QA_PROGRAMS) { $env:TSUGI_QA_PROGRAMS } else { [Environment]::GetFolderPath('Programs') }
    $desktop = if ($AllUsers) { [Environment]::GetFolderPath('CommonDesktopDirectory') } elseif ($env:TSUGI_QA_DESKTOP) { $env:TSUGI_QA_DESKTOP } else { [Environment]::GetFolderPath('DesktopDirectory') }
    return @((Join-Path $programs 'TSUGI\TSUGI.lnk'),(Join-Path $desktop 'TSUGI.lnk'))
}
function Assert-Links([string]$Root,[switch]$AllUsers,[switch]$Legacy) {
    $exe = if ($AllUsers -or $Legacy) { Join-Path $Root 'current/Tsugi.exe' } else { Join-Path $Root 'TsugiLauncher.exe' }
    $working = Split-Path -Parent $exe
    $shell = New-Object -ComObject WScript.Shell
    $propertyShell = New-Object -ComObject Shell.Application
    foreach($link in Get-Links -AllUsers:$AllUsers) {
        if (-not (Test-Path -LiteralPath $link -PathType Leaf)) { throw "Missing shortcut: $link" }
        $saved = $shell.CreateShortcut($link)
        if (-not (Same-Path $saved.TargetPath $exe) -or -not (Same-Path $saved.WorkingDirectory $working)) { throw "Shortcut executable/working directory mismatch: $link" }
        if ($saved.IconLocation -notmatch '^(.*),\s*0\s*$' -or -not (Same-Path ([Environment]::ExpandEnvironmentVariables($Matches[1].Trim().Trim('"'))) $exe)) { throw "Shortcut icon mismatch: $link" }
        $folder = $propertyShell.NameSpace((Split-Path -Parent $link))
        $item = if ($folder) { $folder.ParseName((Split-Path -Leaf $link)) } else { $null }
        if (-not $item -or [string]$item.ExtendedProperty('System.AppUserModel.ID') -cne $script:AppId) { throw "Shortcut AppID mismatch: $link" }
    }
}
function Assert-AppId([string]$Exe) {
    $p = Start-Process -FilePath $Exe -ArgumentList @('--check-windows-app-id',$script:AppId) -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "App identity probe failed: $Exe" }
}
function Install-Verified([string]$Setup,[string]$Digest,[string]$Root,[switch]$AllUsers,[switch]$ExpectFailure) {
    Assert-Hash $Setup $Digest
    $scope = if ($AllUsers) { '/ALLUSERS' } else { '/CURRENTUSER' }
    $arguments = $scope + ' /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon /DIR="' + $Root + '"'
    $p = Start-Process -FilePath $Setup -ArgumentList $arguments -PassThru -Wait
    if ($ExpectFailure) {
        if ($p.ExitCode -eq 0) { throw 'Setup unexpectedly succeeded despite active/locked installation.' }
    } elseif ($p.ExitCode -ne 0) { throw "Setup failed: $($p.ExitCode)" }
    return $p.ExitCode
}
function Remove-VerifiedInstall([string]$Root,[switch]$AllUsers,[switch]$ExpectFailure) {
    $entry = Get-ItemProperty -LiteralPath $(if ($AllUsers) { $script:MachineReg } else { $script:UserReg })
    if (-not (Same-Path $entry.InstallLocation $Root)) { throw 'Refusing uninstaller for a different install root' }
    $uninstallers = @(Get-ChildItem -LiteralPath $Root -File -Filter 'unins*.exe')
    if ($uninstallers.Count -ne 1) { throw 'Expected one known Inno uninstaller' }
    $p = Start-Process -FilePath $uninstallers[0].FullName -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru -Wait
    if ($ExpectFailure) {
        if ($p.ExitCode -eq 0) { throw 'Uninstall unexpectedly accepted a locked/tampered install.' }
    } elseif ($p.ExitCode -ne 0) { throw "Uninstall failed: $($p.ExitCode)" }
}
# Native visible HWND, not a process-name timing proxy.
if (-not ('TsugiAcceptanceWin' -as [type])) { Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TsugiAcceptanceWin {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
}
'@ }
function Wait-ExactApp([string]$Exe,[string]$Digest,[int]$NotPid=0,[int]$TimeoutMs=45000) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        $apps=@(Get-Process -Name 'Tsugi' -ErrorAction SilentlyContinue | Where-Object {
            $_.Id -ne $NotPid -and $_.Path -and (Same-Path $_.Path $Exe)
        })
        if ($apps.Count -gt 1) { throw 'More than one exact TSUGI app process' }
        if ($apps.Count -eq 1) {
            $p=$apps[0]; $p.Refresh()
            if (-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero -and
                [TsugiAcceptanceWin]::IsWindowVisible($p.MainWindowHandle) -and $p.MainWindowTitle -match '^(?i:TSUGI)$') {
                $observed=[Diagnostics.Stopwatch]::GetTimestamp()
                Assert-Hash $p.Path $Digest
                $p | Add-Member -NotePropertyName TsugiObservedAt -NotePropertyValue $observed -Force
                return $p
            }
        }
        Start-Sleep -Milliseconds 30
    } while ($clock.ElapsedMilliseconds -lt $TimeoutMs)
    throw "Actual exact TSUGI window absent: $Exe"
}
function Close-ExactApp($Process,[string]$Exe) {
    $Process.Refresh()
    if ($Process.HasExited -or -not (Same-Path $Process.Path $Exe)) { throw 'Wrong process to close' }
    if (-not $Process.CloseMainWindow() -or -not $Process.WaitForExit(45000)) { throw 'App failed graceful close; no force kill or promotion.' }
}
function Wait-Profile([string]$Directory) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    while (-not (Test-Path -LiteralPath $Directory -PathType Container)) {
        if ($clock.ElapsedMilliseconds -gt 30000) { throw 'Real WebView2 profile absent' }
        Start-Sleep -Milliseconds 100
    }
}
function New-ProfileWitness([string]$Data,[string]$Id) {
    Wait-Profile (Join-Path $Data 'WebView2')
    $a=Join-Path $Data "installed-updater-$Id.txt"
    $b=Join-Path $Data "WebView2/installed-updater-$Id.txt"
    [IO.File]::WriteAllText($a,"profile-$Id")
    [IO.File]::WriteAllText($b,"webview-$Id")
    return [pscustomobject]@{Data=$a;DataHash=(File-Sha $a);WebView=$b;WebViewHash=(File-Sha $b)}
}
function Assert-Profile($Profile) {
    Assert-Hash $Profile.Data $Profile.DataHash
    Assert-Hash $Profile.WebView $Profile.WebViewHash
}
function Read-Journal([string]$Root) {
    $path=Join-Path $Root '.tsugi-versions/active-version.json'
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Version journal absent' }
    # Read a complete old/new atomic snapshot without denying DELETE sharing;
    # our observer must never itself block the production MoveFileEx commit.
    $share=[IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
    $file=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,$share)
    try {
        $reader=[IO.StreamReader]::new($file)
        try { $record=$reader.ReadToEnd() | ConvertFrom-Json } finally {$reader.Dispose()}
    } finally {$file.Dispose()}
    if ($record.format -ne 1 -or $record.active.commit -cnotmatch '^[0-9a-f]{40}$' -or $record.active.layout -cnotin @('legacy','staged')) { throw 'Unexpected journal schema' }
    return $record
}
function Get-StageRoot([string]$Root,$Version) {
    if ($Version.layout -cne 'staged' -or $Version.nonce -cnotmatch '^[0-9a-f]{32}$' -or
        $Version.package_sha256 -cnotmatch '^[0-9a-f]{64}$' -or $Version.tree_sha256 -cnotmatch '^[0-9a-f]{64}$') { throw 'Unexpected staged version identity' }
    return Join-Path $Root ".tsugi-versions/tsugi-package-stage-$($Version.nonce)"
}
function Assert-Committed([string]$Root,$Witness,[switch]$Legacy,[switch]$AllowTrial) {
    $j=Read-Journal $Root
    if ($j.active.commit -cne $Witness.Commit -or (-not $AllowTrial -and $null -ne $j.trial)) { throw 'Unexpected committed version or stranded pending trial' }
    if ($Legacy) {
        if ($j.active.layout -cne 'legacy') { throw 'Expected legacy committed version' }
        return $Root
    }
    if ($j.active.layout -cne 'staged' -or $j.active.package_sha256 -cne $Witness.Digest) { throw 'Active stage differs from exact verified package' }
    return Get-StageRoot $Root $j.active
}
function Read-GitBlob([string]$Object) {
    # Standard-user worker receives only these exact old bytes from its
    # read-only parent-owned fixture directory, not access to .git or secrets.
    if ($env:TSUGI_QA_PINNED_HELPER_DIR) {
        $allowed=@{
            "$($script:OldCommit):packages/desktop/app/src/tsugi_update_handoff.ps1"='tsugi_update_handoff.ps1'
            "$($script:OldCommit):packages/desktop/app/src/tsugi_update_bootstrap.ps1"='tsugi_update_bootstrap.ps1'
        }
        if (-not $allowed.ContainsKey($Object)) { throw 'Worker may read only exact published updater blobs' }
        $pins=Get-Content -LiteralPath (Join-Path $env:TSUGI_QA_PINNED_HELPER_DIR 'pins.json') -Raw | ConvertFrom-Json
        if ($pins.commit -cne $script:OldCommit) { throw 'Worker helper bundle commit mismatch' }
        $name=$allowed[$Object]
        $path=Join-Path $env:TSUGI_QA_PINNED_HELPER_DIR $name
        $digest=$pins.files.PSObject.Properties[$name].Value
        Assert-Hash $path $digest
        return ,[IO.File]::ReadAllBytes($path)
    }
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=(Get-Command git).Source
    $psi.ArgumentList.Add('cat-file'); $psi.ArgumentList.Add('blob'); $psi.ArgumentList.Add($Object)
    $psi.UseShellExecute=$false; $psi.RedirectStandardOutput=$true
    $p=[Diagnostics.Process]::Start($psi)
    $bytes=[IO.MemoryStream]::new()
    try {
        $p.StandardOutput.BaseStream.CopyTo($bytes)
        $p.WaitForExit()
        if ($p.ExitCode -ne 0) { throw "Cannot read pinned helper: $Object" }
        return ,$bytes.ToArray()
    } finally {$bytes.Dispose();$p.Dispose()}
}
# Invoke the exact old source helper with the same pin and READY/permit protocol
# as native; only the network and renderer click boundary is simulated.
function Invoke-PublishedHandoff([string]$Root,$Old,[string]$Setup,[string]$SetupSha,$Witness) {
    Assert-Hash $Setup $SetupSha
    $helperBytes=Read-GitBlob "$($script:OldCommit):packages/desktop/app/src/tsugi_update_handoff.ps1"
    $bootstrapBytes=Read-GitBlob "$($script:OldCommit):packages/desktop/app/src/tsugi_update_bootstrap.ps1"
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes([Text.Encoding]::UTF8.GetString($bootstrapBytes)))
    foreach ($arg in @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$encoded)) { $psi.ArgumentList.Add($arg) }
    $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true
    $psi.WorkingDirectory=[IO.Path]::GetTempPath()
    $psi.RedirectStandardInput=$true; $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true
    $psi.EnvironmentVariables['TSUGI_HANDOFF_SCRIPT']=[Convert]::ToBase64String($helperBytes)
    . (Join-Path $PSScriptRoot 'pin-test-installer.ps1')
    $pin=Open-TestVerifiedInstaller $Setup $SetupSha ([Text.Encoding]::UTF8.GetString($helperBytes))
    $helper=[Diagnostics.Process]::Start($psi)
    $errors=$helper.StandardError.ReadToEndAsync()
    try {
        $payload=[ordered]@{
            parent=$Old.Id;installer=$Setup;root=$Root;commit=$Witness.Commit;tag="v$($Witness.Version)"
            fileIdentity=[TsugiInstallerPin]::Identity($pin)
        } | ConvertTo-Json -Compress
        $wire=[Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload)) + [char]10)
        $pipe=$helper.StandardInput.BaseStream
        $pipe.Write($wire,0,$wire.Length); $pipe.Flush()
        $ready=$helper.StandardOutput.ReadLineAsync()
        if (-not $ready.Wait(30000) -or $ready.Result -cne 'READY') { throw 'Published helper did not issue READY' }
        $pin.Dispose(); $pin=$null
        $blocked=$false
        try { $write=[IO.File]::Open($Setup,'Open','Write','ReadWrite');$write.Dispose() } catch {$blocked=$true}
        if (-not $blocked) { throw 'Helper released verified Setup pin before install' }
        $remaining=$helper.StandardOutput.ReadToEndAsync()
        $clock=[Diagnostics.Stopwatch]::StartNew()
        $pipe.WriteByte(1);$pipe.Flush();$helper.StandardInput.Close()
        $exe=Join-Path $Root 'current/Tsugi.exe'
        Close-ExactApp $Old $exe
        if (-not $helper.WaitForExit(360000)) { throw 'Published helper still active; do not race Setup.' }
        if ($helper.ExitCode -ne 0) { throw "Published helper failed: $($helper.ExitCode): $($errors.Result)" }
        $next=Wait-ExactApp $exe $Witness.Files['current/Tsugi.exe'] $Old.Id
        Write-Host "MIGRATION_CLOSE_TO_VISIBLE_MS=$($clock.ElapsedMilliseconds) old=$($Old.Id) new=$($next.Id)"
        return $next
    } finally { if ($pin) { $pin.Dispose() }; if ($helper.HasExited) { $helper.Dispose() } }
}

# Independent computation from the production FNV-1a profile mutex contract.
# Use BigInteger to model unsigned 64-bit wrapping deterministically in pwsh.
function Get-ProfileMutexName([string]$Path) {
    $dataPath=[IO.Path]::GetFullPath($Path).ToLowerInvariant()
    $hash=[System.Numerics.BigInteger]::Parse('14695981039346656037')
    $prime=[System.Numerics.BigInteger]::Parse('1099511628211')
    $mask=[System.Numerics.BigInteger]::Parse('18446744073709551615')
    foreach ($byte in [Text.Encoding]::UTF8.GetBytes($dataPath)) {
        $hash=(($hash -bxor [System.Numerics.BigInteger]$byte) * $prime) -band $mask
    }
    return ('Local\AIOStreamsDesktop-' + ([uint64]$hash).ToString('x16'))
}
