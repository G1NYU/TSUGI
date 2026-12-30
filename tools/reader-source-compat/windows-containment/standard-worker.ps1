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
    $manifestPath=Join-Path $javaRoot 'manifest.json'
    if ((Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$config.manifest_sha256) {throw 'Exact accepted adapted fixture manifest mismatch'}
    $manifest=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.revision -cne 'bf76f3514c1385195b56f04f364afd60b74418f1' -or $manifest.provenance.sourceCommit -cne '787a51b5af56231e61ab87ddb1e61fa705f6465f' -or $manifest.provenance.linuxWitnessSha256 -cne '09cb90c75b737543642cde50b6069d9d4c3505cb4587bcd2a0ce9040c97cc1d3' -or $manifest.provenance.linuxManifestSha256 -cne '086e71742602f24aa42e2dd504eb37753dbed034697a393030f214eec62351e2' -or $manifest.provenance.windowsJreZipSha256 -cne '01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e' -or $manifest.files.Count -lt 256 -or $manifest.files.Count -gt 2048 -or $manifest.classpath.Count -lt 1 -or $manifest.classpath.Count -gt 128) { throw 'Exact locked authored thin runtime identity mismatch' }
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($f in $manifest.files) {
        $rel=[string]$f.path
        if ($rel -cnotmatch '^(?:(?:jre|host|licenses)/[A-Za-z0-9._+/-]+|fixture\.jar)$' -or (($rel -split '/') -contains '..') -or !$seen.Add($rel)) { throw 'Unsafe or duplicate Java fixture file' }
        $file=Get-Item -LiteralPath (Join-Path $javaRoot $rel)
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -ne [long]$f.bytes -or (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$f.sha256) { throw 'Java fixture file mismatch' }
    }
    $cpSeen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($rel in $manifest.classpath) {
        if ([string]$rel -cnotmatch '^host/[A-Za-z0-9._+-]+\.jar$' -or !$cpSeen.Add([string]$rel) -or !$seen.Contains([string]$rel)) {throw 'Thin classpath must be exact manifest owned'}
    }
    if ($cpSeen.Count -ne @($manifest.files | Where-Object { $_.path -clike 'host/*.jar' }).Count) {throw 'Unlisted thin JAR'}
    if (@(Get-ChildItem -LiteralPath $javaRoot -File -Recurse).Count -ne $seen.Count+1) { throw 'Unexpected Java fixture files' }
    Write-Host "Verified exact actual adapted Mango fixture bundle files: $($seen.Count)"
    $manifestTsv=Join-Path $env:TEMP 'owned-java-manifest.tsv'
    $manifest.files | ForEach-Object { '{0}' -f ($_.path + [char]9 + [string]$_.bytes + [char]9 + $_.sha256) } | Set-Content -LiteralPath $manifestTsv -Encoding ascii
    & $exe --mango $javaRoot $manifestTsv 2>&1 | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "Containment returned $LASTEXITCODE" }
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    Write-Host $_.ScriptStackTrace
    throw
} finally { Stop-Transcript | Out-Null }