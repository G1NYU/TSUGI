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
    if ($manifest.launch.mainClass -cne 'mango.host.MainKt' -or $manifest.launch.agentJar -cne 'host/agent.jar' -or $manifest.launch.verifierClass -cne 'VerifyPassiveJar' -or $manifest.launch.verifierClasspath -cne 'host/verifier') { throw 'Wrong production runtime launch metadata' }
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($f in $manifest.files) {
        $rel=[string]$f.path
        if ($rel -cnotmatch '^(?:jre|host|licenses)/[A-Za-z0-9._+/-]+$' -or (($rel -split '/') -contains '..') -or !$seen.Add($rel) -or $rel -eq 'host/runtime.jar') { throw 'Unsafe or duplicate public runtime file' }
        $file=Get-Item -LiteralPath (Join-Path $javaRoot $rel)
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -ne [long]$f.bytes -or (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$f.sha256) { throw 'Public runtime file mismatch' }
    }
    if (@(Get-ChildItem -LiteralPath $javaRoot -File -Recurse).Count -ne $seen.Count+1) { throw 'Unexpected public runtime files' }
    $probe=Join-Path $root 'probe-source'
    if ((Get-FileHash -LiteralPath (Join-Path $probe 'probe.jar') -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$config.probe_sha256) { throw 'Authored probe hash mismatch' }
    $stageRoot=Join-Path $env:TEMP 'shared-runtime-probe'
    $authoredJar=Join-Path $root 'authored-source/cdb803e573a0d80f59f8cdcc79a20752ef1203c60c90d8346c3347c39b869cab.jar'
    if ((Get-FileHash -LiteralPath $authoredJar -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'cdb803e573a0d80f59f8cdcc79a20752ef1203c60c90d8346c3347c39b869cab' -or (Get-Item -LiteralPath $authoredJar).Length -ne 9658) {throw 'Exact authored generic source mismatch'}
    function Invoke-OwnedProbe([string]$mode,[bool]$shouldPass){
        $lines=@(& $exe $javaRoot $probe $stageRoot $mode $authoredJar 2>&1 | ForEach-Object { "$_" })
        $code=$LASTEXITCODE
        $lines|Write-Host
        if ($shouldPass) {
            if ($code -ne 0 -or @($lines|Where-Object {$_ -ceq 'A_B_A_SHARED_RUNTIME_JOB0_GREEN'}).Count -ne 1 -or @($lines|Where-Object {$_ -ceq 'SHARED_RUNTIME_SOURCE_BOUNDARY_GREEN'}).Count -ne 3 -or @($lines|Where-Object {$_ -ceq 'ordinary fixture process exit0; Job active0 naturally'}).Count -ne 6 -or @($lines|Where-Object {$_ -ceq 'ACTUAL_GENERIC_SIGNED_AUTHORED_FACTORY_AND_BOTH_SELECTED_CALLBACKS_JOB0_GREEN'}).Count -ne 1) {throw 'Exact shared runtime A/B/A failure'}
        } elseif ($code -eq 0 -or @($lines|Where-Object {$_ -ceq 'SHARED_RUNTIME_PROBE_REFUSED'}).Count -ne 1 -or @($lines|Where-Object {$_ -ceq 'A_B_A_SHARED_RUNTIME_JOB0_GREEN'}).Count -ne 0) {throw 'Tamper not refused'}
        return ,$lines
    }
    $first=Invoke-OwnedProbe 'first' $true
    $reuse=Invoke-OwnedProbe 'reuse' $true
    $firstID=@($first|Where-Object {$_ -cmatch '^runtime_file_id=[0-9a-f]{32}$'})
    $reuseID=@($reuse|Where-Object {$_ -cmatch '^runtime_file_id=[0-9a-f]{32}$'})
    if ($firstID.Count -ne 1 -or $reuseID.Count -ne 1 -or $firstID[0] -cne $reuseID[0] -or @($first|Where-Object {$_ -cmatch '^public runtime generation copied_bytes=[1-9][0-9]* recovered=0$'}).Count -ne 1 -or @($reuse|Where-Object {$_ -ceq 'public runtime generation copied_bytes=0 recovered=0'}).Count -ne 1) {throw 'No exact persistent public runtime reuse proof'}
    $generation=@(Get-ChildItem -LiteralPath (Join-Path $stageRoot 'reader-runtime') -Directory | Where-Object {$_.Name -cmatch '^g-[a-z2-7]{52}$'})
    if ($generation.Count -ne 1) {throw 'Expected one exact published generation'}
    $manifestFile=Join-Path $generation[0].FullName 'manifest.json'
    [byte[]]$original=[IO.File]::ReadAllBytes($manifestFile)
    [byte[]]$damaged=$original.Clone()
    $damaged[0]=$damaged[0] -bxor 1
    [IO.File]::WriteAllBytes($manifestFile,$damaged)
    $null=Invoke-OwnedProbe 'reuse' $false
    if (!([Convert]::ToHexString([IO.File]::ReadAllBytes($manifestFile)) -ceq [Convert]::ToHexString($damaged))) {throw 'Damaged shared generation silently changed'}
    [IO.File]::WriteAllBytes($manifestFile,$original)
    # This disposable public file must reject an unexpected extra explicit ACE.
    $savedAcl=Get-Acl -LiteralPath $manifestFile
    $changedAcl=Get-Acl -LiteralPath $manifestFile
    $extra=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545'),'Read','Allow')
    $changedAcl.AddAccessRule($extra)
    Set-Acl -LiteralPath $manifestFile -AclObject $changedAcl
    $null=Invoke-OwnedProbe 'reuse' $false
    Set-Acl -LiteralPath $manifestFile -AclObject $savedAcl
    if ((Get-FileHash -LiteralPath $manifestFile -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$config.manifest_sha256) {throw 'Exact runtime manifest not restored by fixture harness'}
    Write-Host 'PASS real first/restart public runtime file ID, A/B/A ACL isolation, same-size byte and unexpected ACL refusal'
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    Write-Host $_.ScriptStackTrace
    throw
} finally { Stop-Transcript | Out-Null }