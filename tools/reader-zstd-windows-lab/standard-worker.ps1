# Inert standard-account probe based on proven standard installer worker.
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
    $exe=Join-Path $root 'containment.exe'
    if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -cne $config.hash) { throw 'Worker executable hash mismatch' }
    $javaRoot=Join-Path $root 'java-assets'
    $manifest=Get-Content -LiteralPath (Join-Path $javaRoot 'manifest.json') -Raw | ConvertFrom-Json
    if ($manifest.fixture_blob -cne 'a30e564d5e2bd25d1deb60e433fb51aaafc40b85' -or $manifest.runtime_archive_sha256 -cne '01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e') { throw 'Java source/runtime identity mismatch' }
    if ($manifest.codec_library_sha256 -cne '9087601589884feb784c3cb78ba69cbda3c74907b6a6f20aaaf8082e34fa1401' -or $manifest.codec_jar_sha256 -cne '70c169b6fb10c4106cfbdb0ce117838fc4bf29974316860a66185a1392056821' -or $manifest.kotlin_jar_sha256 -cne '8836ccffd3585fadda9901244b20d42901d2f3cd581058d8434e2ffabcf3a3e7') { throw 'Codec artifact identity mismatch' }
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($f in $manifest.files) {
        $rel=[string]$f.path
        if ($rel -cnotmatch '^(jre|classes|libs|native|licenses)/[A-Za-z0-9._+/-]+$' -or (($rel -split '/') -contains '..') -or !$seen.Add($rel)) { throw 'Unsafe or duplicate Java fixture file' }
        $file=Get-Item -LiteralPath (Join-Path $javaRoot $rel)
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -ne [long]$f.bytes -or (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$f.sha256) { throw 'Java fixture file mismatch' }
    }
    if (@(Get-ChildItem -LiteralPath $javaRoot -File -Recurse).Count -ne $seen.Count+1) { throw 'Unexpected Java fixture files' }
    Write-Host "Verified exact authored Java and JRE files: $($seen.Count)"
    & $exe --java $javaRoot 2>&1 | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "Containment returned $LASTEXITCODE" }
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    Write-Host $_.ScriptStackTrace
    throw
} finally { Stop-Transcript | Out-Null }