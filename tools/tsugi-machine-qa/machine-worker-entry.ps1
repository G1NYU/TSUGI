# Entry point invoked only by disposable standard-user QA parent.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$InputFile)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Windows CI worker only' }
$config=Get-Content -LiteralPath $InputFile -Raw | ConvertFrom-Json
$root=[IO.Path]::GetFullPath([string]$config.root)
if ($config.format -ne 1 -or $config.fixture_only -ne $true -or (Split-Path -Leaf $root) -cnotmatch '^TSUGI-MACHINE-QA-[0-9a-f]{32} -or
    -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($InputFile),(Join-Path $root ([string]$config.role+'-input.json')))) { throw 'Invalid standard worker fixture input' }
if ($config.role -cnotin @('primary','secondary')) { throw 'Unexpected worker role' }
$evidence=Join-Path $root ($config.role+'-evidence')
$log=Join-Path $evidence 'standard-worker.log'
Start-Transcript -LiteralPath $log -Force | Out-Null
try {
    $id=[Security.Principal.WindowsIdentity]::GetCurrent()
    $principal=[Security.Principal.WindowsPrincipal]::new($id)
    $admin=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $session=[Diagnostics.Process]::GetCurrentProcess().SessionId
    Write-Host "Worker token admin=$admin session=$session expectedSession=$($config.parentSession)"
    if ($admin -or $id.User.Value -cne $config.workerSid -or $session -ne $config.parentSession) { throw 'Wrong/elevated/nonmatching standard worker token or session' }
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TsugiWorkerDesktop {
  [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
  static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder value, uint length, out uint needed);
  static string Name(IntPtr handle) {
    var value = new StringBuilder(256);
    uint needed;
    if (handle == IntPtr.Zero || !GetUserObjectInformationW(handle,2,value,512,out needed)) {
      throw new InvalidOperationException("Could not read real window station/desktop name");
    }
    return value.ToString();
  }
  public static string Station() { return Name(GetProcessWindowStation()); }
  public static string Desktop() { return Name(GetThreadDesktop(GetCurrentThreadId())); }
}
'@
    $station=[TsugiWorkerDesktop]::Station()
    $desktop=[TsugiWorkerDesktop]::Desktop()
    Write-Host "Worker station=$station desktop=$desktop"
    if ($station -cne 'WinSta0' -or $desktop -cne 'Default') { throw "Worker desktop not visible interactive WinSta0/Default: $station/$desktop" }
    # The worker may inherit the administrative parent's USERPROFILE/AppData
    # environment even though CreateProcessWithLogonW loaded a different hive.
    # Resolve actual SID's ProfileList path BEFORE any known-folder lookup.
    $profileRecord=Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($id.User.Value)"
    $profile=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$profileRecord.ProfileImagePath))
    if (-not (Test-Path -LiteralPath $profile -PathType Container)) { throw 'Worker user profile did not load correctly' }
    $env:USERPROFILE=$profile
    $env:USERNAME=($id.Name -split '\\')[-1]
    $env:HOMEDRIVE=[IO.Path]::GetPathRoot($profile).TrimEnd('\')
    $env:HOMEPATH=$profile.Substring($env:HOMEDRIVE.Length)
    # Derive the new user's normal paths from its own validated profile,
    # then resolve that loaded HKCU's User Shell Folders (fresh local account).
    $env:LOCALAPPDATA=Join-Path $profile 'AppData/Local'
    $env:APPDATA=Join-Path $profile 'AppData/Roaming'
    $known=Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' -ErrorAction SilentlyContinue
    function Resolve-WorkerFolder([string]$Name,[string]$Fallback) {
        $raw=if ($known -and $known.PSObject.Properties[$Name]) { [string]$known.PSObject.Properties[$Name].Value } else { $Fallback }
        $path=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($raw))
        if (-not $path.StartsWith($profile + '\',[StringComparison]::OrdinalIgnoreCase)) { throw "Known folder $Name escaped validated worker profile" }
        return $path
    }
    $local=Resolve-WorkerFolder 'Local AppData' $env:LOCALAPPDATA
    $roaming=Resolve-WorkerFolder 'AppData' $env:APPDATA
    $env:LOCALAPPDATA=$local
    $env:APPDATA=$roaming
    $env:TSUGI_QA_PROGRAMS=Resolve-WorkerFolder 'Programs' (Join-Path $roaming 'Microsoft/Windows/Start Menu/Programs')
    $env:TSUGI_QA_DESKTOP=Resolve-WorkerFolder 'Desktop' (Join-Path $profile 'Desktop')
    $env:TEMP=Join-Path $root ($config.role+'-temp')
    $env:TMP=$env:TEMP
    $env:RUNNER_TEMP=$env:TEMP
    $env:GITHUB_ACTIONS='true'
    @{admin=$admin;sid=$id.User.Value;session=$session;station=$station;desktop=$desktop;profile=$profile;localAppData=$local} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Encoding utf8
    Write-Host "PASS genuine standard-user worker with loaded own profile and real interactive desktop."
    & (Join-Path $root 'scripts/machine-worker.ps1') -Config $config
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    Write-Host $_.ScriptStackTrace
    throw
} finally { Stop-Transcript | Out-Null }
 -or
    -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($InputFile),(Join-Path $root 'worker-input.json'))) { throw 'Invalid standard worker fixture input' }
$evidence=Join-Path $root 'worker-evidence'
$log=Join-Path $evidence 'standard-worker.log'
Start-Transcript -LiteralPath $log -Force | Out-Null
try {
    $id=[Security.Principal.WindowsIdentity]::GetCurrent()
    $principal=[Security.Principal.WindowsPrincipal]::new($id)
    $admin=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $session=[Diagnostics.Process]::GetCurrentProcess().SessionId
    Write-Host "Worker token admin=$admin session=$session expectedSession=$($config.parentSession)"
    if ($admin -or $id.User.Value -cne $config.workerSid -or $session -ne $config.parentSession) { throw 'Wrong/elevated/nonmatching standard worker token or session' }
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TsugiWorkerDesktop {
  [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
  static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder value, uint length, out uint needed);
  static string Name(IntPtr handle) {
    var value = new StringBuilder(256);
    uint needed;
    if (handle == IntPtr.Zero || !GetUserObjectInformationW(handle,2,value,512,out needed)) {
      throw new InvalidOperationException("Could not read real window station/desktop name");
    }
    return value.ToString();
  }
  public static string Station() { return Name(GetProcessWindowStation()); }
  public static string Desktop() { return Name(GetThreadDesktop(GetCurrentThreadId())); }
}
'@
    $station=[TsugiWorkerDesktop]::Station()
    $desktop=[TsugiWorkerDesktop]::Desktop()
    Write-Host "Worker station=$station desktop=$desktop"
    if ($station -cne 'WinSta0' -or $desktop -cne 'Default') { throw "Worker desktop not visible interactive WinSta0/Default: $station/$desktop" }
    # The worker may inherit the administrative parent's USERPROFILE/AppData
    # environment even though CreateProcessWithLogonW loaded a different hive.
    # Resolve actual SID's ProfileList path BEFORE any known-folder lookup.
    $profileRecord=Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($id.User.Value)"
    $profile=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$profileRecord.ProfileImagePath))
    if (-not (Test-Path -LiteralPath $profile -PathType Container)) { throw 'Worker user profile did not load correctly' }
    $env:USERPROFILE=$profile
    $env:USERNAME=($id.Name -split '\\')[-1]
    $env:HOMEDRIVE=[IO.Path]::GetPathRoot($profile).TrimEnd('\')
    $env:HOMEPATH=$profile.Substring($env:HOMEDRIVE.Length)
    # Derive the new user's normal paths from its own validated profile,
    # then resolve that loaded HKCU's User Shell Folders (fresh local account).
    $env:LOCALAPPDATA=Join-Path $profile 'AppData/Local'
    $env:APPDATA=Join-Path $profile 'AppData/Roaming'
    $known=Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' -ErrorAction SilentlyContinue
    function Resolve-WorkerFolder([string]$Name,[string]$Fallback) {
        $raw=if ($known -and $known.PSObject.Properties[$Name]) { [string]$known.PSObject.Properties[$Name].Value } else { $Fallback }
        $path=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($raw))
        if (-not $path.StartsWith($profile + '\',[StringComparison]::OrdinalIgnoreCase)) { throw "Known folder $Name escaped validated worker profile" }
        return $path
    }
    $local=Resolve-WorkerFolder 'Local AppData' $env:LOCALAPPDATA
    $roaming=Resolve-WorkerFolder 'AppData' $env:APPDATA
    $env:LOCALAPPDATA=$local
    $env:APPDATA=$roaming
    $env:TSUGI_QA_PROGRAMS=Resolve-WorkerFolder 'Programs' (Join-Path $roaming 'Microsoft/Windows/Start Menu/Programs')
    $env:TSUGI_QA_DESKTOP=Resolve-WorkerFolder 'Desktop' (Join-Path $profile 'Desktop')
    $env:TEMP=Join-Path $root 'worker-temp'
    $env:TMP=$env:TEMP
    $env:RUNNER_TEMP=$env:TEMP
    $env:GITHUB_ACTIONS='true'
    @{admin=$admin;sid=$id.User.Value;session=$session;station=$station;desktop=$desktop;profile=$profile;localAppData=$local} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Encoding utf8
    Write-Host "PASS genuine standard-user worker with loaded own profile and real interactive desktop."
    if (-not $config.probeOnly) {
        $settings=@{}
        foreach ($prop in $config.settings.PSObject.Properties) { $settings[$prop.Name]=$prop.Value }
        & (Join-Path $root 'scripts/public-ota-acceptance.ps1') @settings
    }
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    Write-Host $_.ScriptStackTrace
    throw
} finally { Stop-Transcript | Out-Null }
