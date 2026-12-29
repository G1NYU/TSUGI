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
function Assert-Links([string]$Root,[switch]$AllUsers,[switch]$Legacy,[switch]$Machine) {
    $exe = if (($AllUsers -and -not $Machine) -or $Legacy) { Join-Path $Root 'current/Tsugi.exe' } else { Join-Path $Root 'TsugiLauncher.exe' }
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
    $uninstallLog=Join-Path $env:RUNNER_TEMP ("tsugi-machine-uninstall-"+[guid]::NewGuid().ToString('N')+'.log')
    $p = Start-Process -FilePath $uninstallers[0].FullName -ArgumentList ('/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="'+$uninstallLog+'"') -PassThru -Wait
    Write-Host "Actual uninstaller exit=$($p.ExitCode)"
    if(Test-Path -LiteralPath $uninstallLog){Get-Content -LiteralPath $uninstallLog -Tail 160|Write-Host}
    if(-not $ExpectFailure -and (Test-Path -LiteralPath (Join-Path $Root 'TsugiLauncher.exe'))){
        $states=Join-Path $Root '.tsugi-machine-versions'
        if(Test-Path -LiteralPath $states){Get-ChildItem -LiteralPath $states -Force|ForEach-Object{Write-Host "Remaining owned state name=$($_.Name) type=$($_.PSIsContainer)"}; $j=Join-Path $states 'active-version.json';if(Test-Path -LiteralPath $j){Get-Content -LiteralPath $j -Raw|Write-Host}}
    }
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
    $path=Join-Path $Root '.tsugi-machine-versions/active-version.json'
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
    return Join-Path $Root ".tsugi-machine-versions/tsugi-package-stage-$($Version.nonce)"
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

# All coordination below is test-only and does not participate in production
# updater authorization. The elevated host executes only fixed reviewed code.
function Write-MachineSignal([string]$Path,[string]$Kind,[string]$Nonce,[hashtable]$Fields=@{}) {
    if ($Nonce -cnotmatch '^[0-9a-f]{32}$' -or $Kind -cnotmatch '^[a-z0-9-]{1,48}$' -or (Test-Path -LiteralPath $Path)) { throw 'Invalid/duplicate QA signal' }
    $value=[ordered]@{format=1; kind=$Kind; nonce=$Nonce; fields=$Fields}
    $temp=$Path+'.tmp'
    if (Test-Path -LiteralPath $temp) { throw 'Unexpected QA signal temp already exists' }
    [IO.File]::WriteAllText($temp,($value | ConvertTo-Json -Depth 8 -Compress),[Text.UTF8Encoding]::new($false))
    [IO.File]::Move($temp,$Path)
}
function Wait-MachineSignal([string]$Path,[string]$Kind,[string]$Nonce,[int]$TimeoutMs=120000,[Diagnostics.Process]$Worker) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        if (Test-Path -LiteralPath $Path -PathType Leaf) {
            $item=Get-Item -LiteralPath $Path
            if ($item.Length -gt 16384 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe QA signal file' }
            $v=Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
            if ($v.format -ne 1 -or $v.kind -cne $Kind -or $v.nonce -cne $Nonce) { throw 'Unexpected QA signal' }
            return $v.fields
        }
        if ($Worker -and $Worker.HasExited) { throw "QA worker exited before $Kind (code $($Worker.ExitCode))" }
        Start-Sleep -Milliseconds 50
    } while ($clock.ElapsedMilliseconds -lt $TimeoutMs)
    throw "Timeout waiting for QA signal $Kind"
}
function Assert-MachineProtocol($Witness) {
    $expected=if($Witness.Version -ceq '1.1.10'){'refs/heads/research/tsugi-machine-fixture-a-1.1.10'}elseif($Witness.Version -ceq '1.1.11'){'refs/heads/research/tsugi-machine-fixture-b-1.1.11'}else{$null}
    if ($Witness.Build.launcher_protocol -ne 1 -or
        $null -eq $Witness.Build.PSObject.Properties['machine_launcher_protocol'] -or
        ($Witness.Build.machine_launcher_protocol -isnot [int] -and $Witness.Build.machine_launcher_protocol -isnot [long]) -or
        $Witness.Build.machine_launcher_protocol -ne 1 -or
        $null -eq $Witness.Build.PSObject.Properties['machine_fixture_only'] -or $Witness.Build.machine_fixture_only -ne $true -or
        $Witness.Build.ref -cne $expected -or -not $expected) { throw 'Expected exact private diagnostic machine protocol 1 candidate' }
}
function Assert-MachineLayout([string]$Root,$Witness,[string]$HelperSha) {
    Assert-Marker (Join-Path $Root '.tsugi-versioned-machine') ("TSUGI-VERSIONED-MACHINE-1" + [char]10)
    Assert-Hash (Join-Path $Root 'TsugiLauncher.exe') $Witness.Files['current/Tsugi.exe']
    Assert-Hash (Join-Path $Root 'TsugiMachineUpdater.exe') $HelperSha
    if ((Get-Item -LiteralPath (Join-Path $Root '.tsugi-machine-gate')).Length -ne 0) { throw 'Machine gate must be empty' }
    foreach($name in @('.tsugi-versioned-user','.tsugi-versioned-gate','.tsugi-versions','.portable')) {
        if(Test-Path -LiteralPath (Join-Path $Root $name)){throw "Wrong scope state present: $name"}
    }
}
function Assert-ExactProcessOwner([int]$Id,[string]$Exe,[string]$Digest,[string]$Sid,[int]$Session,[switch]$AllowHidden,[switch]$Elevated) {
    $p=Get-Process -Id $Id
    if ($p.HasExited -or -not $p.Path -or -not (Same-Path $p.Path $Exe) -or $p.SessionId -ne $Session) { throw 'Unexpected exact process path/session' }
    Assert-Hash $p.Path $Digest
    $record=Get-CimInstance Win32_Process -Filter "ProcessId=$Id"
    $owner=Invoke-CimMethod -InputObject $record -MethodName GetOwnerSid
    if ($owner.ReturnValue -ne 0 -or $owner.Sid -cne $Sid) { throw 'Actual process owner SID mismatch' }
    if ([TsugiMachineAccessProbe]::Elevated($Id) -ne [bool]$Elevated) { throw 'Actual process elevation mismatch' }
    $p.Refresh()
    if (-not $AllowHidden -and ($p.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($p.MainWindowHandle) -or [TsugiAcceptanceWin]::ClassName($p.MainWindowHandle) -ceq '#32770')) { throw 'Process not real visible app window' }
    return $p
}
if (-not ('TsugiMachineAccessProbe' -as [type])) { Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class TsugiMachineAccessProbe {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError=true)] static extern SafeFileHandle OpenProcess(uint access, bool inherit, int pid);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenProcessToken(SafeFileHandle process, uint access, out SafeFileHandle token);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetTokenInformation(SafeFileHandle token, int cls, out int value, uint length, out uint needed);
  public static int Observe(int pid) {
    using(var process=OpenProcess(0x00101000,false,pid)) {
      return process.IsInvalid ? Marshal.GetLastWin32Error() : 0;
    }
  }
  public static bool Elevated(int pid) {
    using(var process=OpenProcess(0x1000,false,pid)) {
      if(process.IsInvalid) throw new InvalidOperationException("Cannot query process");
      SafeFileHandle token;
      if(!OpenProcessToken(process,8,out token)) throw new InvalidOperationException("Cannot query token");
      using(token) {
        int value; uint needed;
        if(!GetTokenInformation(token,20,out value,4,out needed)) throw new InvalidOperationException("Cannot query token elevation");
        return value != 0;
      }
    }
  }
  public static int Open(string path, uint access) {
    using(var handle = CreateFileW(path, access, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
      return handle.IsInvalid ? Marshal.GetLastWin32Error() : 0;
    }
  }
}
'@ }
function Assert-NoStandardWrites([string]$Root,[string]$Stage) {
    # Probe the effective ordinary user's rights without writing any bytes,
    # renaming or deleting files. Test before any app/helper holds machine
    # handles; a sharing violation is not acceptable as ACL evidence.
    $files=@('TsugiLauncher.exe','TsugiMachineUpdater.exe','.tsugi-versioned-machine','.tsugi-machine-gate','current/Tsugi.exe','BUILD-INFO.json','.tsugi-machine-versions/active-version.json')
    foreach($relative in $files) {
        $path=Join-Path $Root $relative
        if ([TsugiMachineAccessProbe]::Open($path,[uint32]2147483648) -ne 0) { throw "Ordinary user cannot read $relative" }
        foreach($mask in @([uint32]1073741824,[uint32]65536,[uint32]262144,[uint32]524288)) {
            if ([TsugiMachineAccessProbe]::Open($path,$mask) -ne 5) { throw "File ACL did not explicitly deny access=$mask on $relative" }
        }
    }
    foreach($relative in @('.', 'current', '.tsugi-machine-versions')) {
        $path=Join-Path $Root $relative
        foreach($mask in @([uint32]2,[uint32]4,[uint32]64,[uint32]65536,[uint32]262144,[uint32]524288)) {
            if ([TsugiMachineAccessProbe]::Open($path,$mask) -ne 5) { throw "Directory ACL did not explicitly deny access=$mask on $relative" }
        }
    }
    if($Stage){
        foreach($relative in @('current/Tsugi.exe','BUILD-INFO.json')){
            $path=Join-Path $Stage $relative
            if([TsugiMachineAccessProbe]::Open($path,[uint32]2147483648) -ne 0){throw 'Ordinary user cannot read committed stage'}
            foreach($mask in @([uint32]1073741824,[uint32]65536,[uint32]262144,[uint32]524288)){if([TsugiMachineAccessProbe]::Open($path,$mask) -ne 5){throw 'Committed stage file ACL permits mutation'}}
        }
        foreach($path in @($Stage,(Join-Path $Stage 'current'))){
            foreach($mask in @([uint32]2,[uint32]4,[uint32]64,[uint32]65536,[uint32]262144,[uint32]524288)){if([TsugiMachineAccessProbe]::Open($path,$mask) -ne 5){throw 'Committed stage directory ACL permits mutation'}}
        }
    }
    Write-Host 'PASS actual ordinary account read plus explicit ACL denial of write/delete/ownership/security changes on protected root, gate, helper, launcher, journal and payload.'
}

# Test-only, minimal simulation of the process handle returned by production
# ShellExecuteEx. Run only if the genuine ordinary fixture account proved
# ACCESS_DENIED reading the exact disposable admin helper's query/sync handle.
if (-not ('TsugiFixtureObserverGrant' -as [type])) { Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security.Principal;
public static class TsugiFixtureObserverGrant {
  const uint ObserveOnly=0x00101000;
  [StructLayout(LayoutKind.Sequential)]
  struct Trustee { public IntPtr multiple; public int op,form,type; public IntPtr name; }
  [StructLayout(LayoutKind.Sequential)]
  struct Entry { public uint permissions; public int mode; public uint inheritance; public Trustee trustee; }
  [StructLayout(LayoutKind.Sequential)]
  struct AclSize { public uint Count,Used,Free; }
  [DllImport("advapi32.dll",SetLastError=true)]
  static extern uint GetSecurityInfo(IntPtr handle,int type,uint info,out IntPtr owner,out IntPtr group,out IntPtr dacl,out IntPtr sacl,out IntPtr sd);
  [DllImport("advapi32.dll",SetLastError=true)]
  static extern uint SetSecurityInfo(IntPtr handle,int type,uint info,IntPtr owner,IntPtr group,IntPtr dacl,IntPtr sacl);
  [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern uint SetEntriesInAclW(uint count,ref Entry entry,IntPtr oldAcl,out IntPtr newAcl);
  [DllImport("advapi32.dll",SetLastError=true)]
  static extern bool GetAclInformation(IntPtr acl,out AclSize size,uint length,int cls);
  [DllImport("advapi32.dll",SetLastError=true)]
  static extern bool GetAce(IntPtr acl,uint index,out IntPtr ace);
  [DllImport("kernel32.dll")]
  static extern IntPtr LocalFree(IntPtr p);
  static uint Allowed(IntPtr acl,SecurityIdentifier sid) {
    AclSize info;
    if(acl==IntPtr.Zero || !GetAclInformation(acl,out info,(uint)Marshal.SizeOf<AclSize>(),2))
      throw new InvalidOperationException("Cannot inspect process DACL");
    uint result=0;
    for(uint i=0;i<info.Count;i++) {
      IntPtr ace;
      if(!GetAce(acl,i,out ace)) throw new InvalidOperationException("Cannot inspect ACE");
      if(Marshal.ReadByte(ace)==0 && new SecurityIdentifier(IntPtr.Add(ace,8)).Equals(sid))
        result|=unchecked((uint)Marshal.ReadInt32(ace,4));
    }
    return result;
  }
  public static void Grant(IntPtr exactOwnedProcess,string callerSid) {
    var sid=new SecurityIdentifier(callerSid);
    IntPtr owner,group,dacl,sacl,sd=IntPtr.Zero,newAcl=IntPtr.Zero,sidMemory=IntPtr.Zero,readback=IntPtr.Zero;
    try {
      if(GetSecurityInfo(exactOwnedProcess,6,4,out owner,out group,out dacl,out sacl,out sd)!=0 || dacl==IntPtr.Zero)
        throw new InvalidOperationException("Cannot read exact process DACL");
      uint previous=Allowed(dacl,sid);
      byte[] bytes=new byte[sid.BinaryLength];
      sid.GetBinaryForm(bytes,0);
      sidMemory=Marshal.AllocHGlobal(bytes.Length);
      Marshal.Copy(bytes,0,sidMemory,bytes.Length);
      var entry=new Entry { permissions=ObserveOnly,mode=1,inheritance=0,
        trustee=new Trustee{multiple=IntPtr.Zero,op=0,form=0,type=1,name=sidMemory} };
      if(SetEntriesInAclW(1,ref entry,dacl,out newAcl)!=0 || newAcl==IntPtr.Zero ||
        SetSecurityInfo(exactOwnedProcess,6,4,IntPtr.Zero,IntPtr.Zero,newAcl,IntPtr.Zero)!=0)
        throw new InvalidOperationException("Exact fixture observation grant failed");
      if(GetSecurityInfo(exactOwnedProcess,6,4,out owner,out group,out dacl,out sacl,out readback)!=0 ||
        Allowed(dacl,sid)!=(previous|ObserveOnly))
        throw new InvalidOperationException("Fixture process DACL readback differs from observation-only grant");
    } finally {
      if(readback!=IntPtr.Zero)LocalFree(readback);
      if(newAcl!=IntPtr.Zero)LocalFree(newAcl);
      if(sd!=IntPtr.Zero)LocalFree(sd);
      if(sidMemory!=IntPtr.Zero)Marshal.FreeHGlobal(sidMemory);
    }
  }
}
'@ }
