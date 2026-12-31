# Authored exact native actor replay, in the existing genuine standard-token harness.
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
    $profileRecord=Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($id.User.Value)"
    $profile=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$profileRecord.ProfileImagePath))
    if (-not (Test-Path -LiteralPath $profile -PathType Container)) { throw 'Worker user profile did not load correctly' }
    $env:USERPROFILE=$profile
    $env:USERNAME=($id.Name -split '\\')[-1]
    $env:HOMEDRIVE=[IO.Path]::GetPathRoot($profile).TrimEnd('\')
    $env:HOMEPATH=$profile.Substring($env:HOMEDRIVE.Length)
    $env:LOCALAPPDATA=Join-Path $profile 'AppData/Local'
    $env:APPDATA=Join-Path $profile 'AppData/Roaming'
    $env:TEMP=Join-Path $root 'worker-temp'
    $env:TMP=$env:TEMP
    $env:RUNNER_TEMP=$env:TEMP
    @{admin=$admin;sid=$id.User.Value;session=$session;station=$station;desktop=$desktop} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Encoding utf8
    $exe=Join-Path $root 'tsugi_core_test.exe'
    if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -cne $config.hash) {throw 'Exact compiled test executable mismatch'}
    $env:PATH="$root;$env:PATH"
    $env:TSUGI_NATIVE_READER_RUNTIME_QA_ROOT=Join-Path $root 'app/reader-runtime'
    $env:TSUGI_NATIVE_READER_POLICY_QA_ROOT=Join-Path $root 'app/reader-policies'
    $env:TSUGI_BAETOON_FIXTURE_ROOT=Join-Path $root 'publisher'
    if ((Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_RUNTIME_QA_ROOT/manifest.json").Hash.ToLowerInvariant() -cne 'fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_POLICY_QA_ROOT/catalog.json").Hash.ToLowerInvariant() -cne '912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_BAETOON_FIXTURE_ROOT/publisher.jar").Hash.ToLowerInvariant() -cne '2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458') {throw 'Exact runtime/catalog/publisher fixture mismatch'}
    # Native parent is firewall-blocked; runtime uses actual zero-cap AppContainer.
    # The test-only authored callback receives every extension network request.
    $lines=@(& $exe 'actual_baetoon_actor_authored_page_and_resume' --ignored --nocapture --test-threads=1 2>&1 | ForEach-Object { "$_" })
    $code=$LASTEXITCODE;$lines|Write-Host
    $stages=@('BAETOON_FIXTURE_SIGNED_ADMISSION_AND_FACTORY_PASSED','BAETOON_FIXTURE_CATALOGUE_DETAILS_AND_MANIFEST_PASSED','BAETOON_FIXTURE_FIRST_MIDDLE_DECODE_AND_PROGRESS_PASSED','BAETOON_FIXTURE_EXACT_RESTART_AND_UNFINISHED_PROGRESS_PASSED')
    if ($code -ne 0 -or !($lines -match 'test result: ok\. 1 passed; 0 failed;')) {throw 'Native actor fixture failed'}
    foreach ($stage in $stages) {if (@($lines | Where-Object { $_ -ceq $stage }).Count -ne 1) {throw "Missing exact native actor stage: $stage"}}
    Write-Host 'PASS real standard-token contained native actor and authored first/middle/restart proof'
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    throw
} finally { Stop-Transcript | Out-Null }
