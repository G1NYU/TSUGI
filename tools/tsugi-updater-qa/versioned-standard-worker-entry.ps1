# Entry point invoked only by disposable standard-user QA parent.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$InputFile)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Windows CI worker only' }
$config=Get-Content -LiteralPath $InputFile -Raw | ConvertFrom-Json
$root=[IO.Path]::GetFullPath([string]$config.root)
if ($config.format -ne 1 -or $config.fixture_only -ne $true -or (Split-Path -Leaf $root) -cnotmatch '^TSUGI-QA-[0-9a-f]{32}$' -or
    -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($InputFile),(Join-Path $root 'worker-input.json'))) { throw 'Invalid standard worker fixture input' }
$evidence=Join-Path $root 'worker-evidence'
$log=Join-Path $evidence 'standard-worker.log'
Start-Transcript -LiteralPath $log -Force | Out-Null
try {
    $id=[Security.Principal.WindowsIdentity]::GetCurrent()
    $principal=[Security.Principal.WindowsPrincipal]::new($id)
    $admin=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $session=[Diagnostics.Process]::GetCurrentProcess().SessionId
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
    if ($station -cne 'WinSta0' -or $desktop -cne 'Default') { throw "Worker desktop not visible interactive WinSta0/Default: $station/$desktop" }
    # CreateProcessWithLogonW loads the user's actual registry hive.
    # Derive paths from that token/profile, never inherit admin TEMP or profile.
    $local=[Environment]::GetFolderPath('LocalApplicationData')
    $roaming=[Environment]::GetFolderPath('ApplicationData')
    $profile=[Environment]::GetFolderPath('UserProfile')
    if ([string]::IsNullOrWhiteSpace($local) -or [string]::IsNullOrWhiteSpace($profile) -or
        -not $local.StartsWith($profile + '\',[StringComparison]::OrdinalIgnoreCase) -or
        -not $roaming.StartsWith($profile + '\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Standard worker profile did not load correctly' }
    $profileRecord=Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($id.User.Value)"
    if (-not [StringComparer]::OrdinalIgnoreCase.Equals([Environment]::ExpandEnvironmentVariables($profileRecord.ProfileImagePath),$profile)) { throw 'Loaded profile path disagrees with worker user SID' }
    $env:LOCALAPPDATA=$local
    $env:APPDATA=$roaming
    $env:USERPROFILE=$profile
    $env:TEMP=Join-Path $root 'worker-temp'
    $env:TMP=$env:TEMP
    $env:RUNNER_TEMP=$env:TEMP
    $env:GITHUB_ACTIONS='true'
    $env:TSUGI_QA_PINNED_HELPER_DIR=Join-Path $root 'published-helper'
    @{admin=$admin;sid=$id.User.Value;session=$session;station=$station;desktop=$desktop;profile=$profile;localAppData=$local} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Encoding utf8
    Write-Host "PASS genuine standard-user worker with loaded own profile and real interactive desktop."
    if (-not $config.probeOnly) {
        $settings=@{}
        foreach ($prop in $config.settings.PSObject.Properties) { $settings[$prop.Name]=$prop.Value }
        & (Join-Path $root 'scripts/versioned-acceptance.ps1') @settings
    }
} finally { Stop-Transcript | Out-Null }
