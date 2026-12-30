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
    if ($manifest.legacyServerRemoval.sourceManifestSha256 -cne '6707953afe256cfd2ca4bd44f8995a5e50c5c95f664e6ed3ae1891f52d3f0a9a' -or $manifest.legacyServerRemoval.removedEntries -lt 100 -or $manifest.revision -cne 'bf76f3514c1385195b56f04f364afd60b74418f1' -or $manifest.files.Count -ne 256) { throw 'Adapted Mango source/runtime identity mismatch' }
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($f in $manifest.files) {
        $rel=[string]$f.path
        if ($rel -cnotmatch '^(?:(?:jre|host|licenses)/[A-Za-z0-9._+/-]+|fixture\.jar)$' -or (($rel -split '/') -contains '..') -or !$seen.Add($rel)) { throw 'Unsafe or duplicate Java fixture file' }
        $file=Get-Item -LiteralPath (Join-Path $javaRoot $rel)
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -ne [long]$f.bytes -or (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$f.sha256) { throw 'Java fixture file mismatch' }
    }
    if (@(Get-ChildItem -LiteralPath $javaRoot -File -Recurse).Count -ne $seen.Count+1) { throw 'Unexpected Java fixture files' }
    Write-Host "Verified exact actual adapted Mango fixture bundle files: $($seen.Count)"
    $manifestTsv=Join-Path $env:TEMP 'owned-java-manifest.tsv'
    $manifest.files | ForEach-Object { '{0}' -f ($_.path + [char]9 + [string]$_.bytes + [char]9 + $_.sha256) } | Set-Content -LiteralPath $manifestTsv -Encoding ascii
    $fixtureProfile=Join-Path $env:TEMP ('TSUGI-native-reader-fixture-'+[Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $fixtureProfile | Out-Null
    $hostRoot=Join-Path $fixtureProfile 'reader-host'
    $seenWitness=@()
    foreach($mode in @('first','reuse','recover','wrong-manifest','bad-root-acl','bad-stage-acl','reuse','bad-bytes','bad-pending')){
        # Real separate native processes, same exact disposable user and
        # owner-only host root. No app process reuse or network traffic.
        $out=@(& $exe --mango $javaRoot $manifestTsv $hostRoot $mode 2>&1)
        $code=$LASTEXITCODE
        $out|ForEach-Object {Write-Host $_}
        if($code -ne 0){throw "Persistent generation mode failed: $mode ($code)"}
        if($mode -cin @('first','reuse','recover')){
            $w=@($out|Where-Object {$_ -cmatch '^GENERATION_WITNESS mode=(first|reuse|recover) pid=[0-9]+ profile=TSUGI\.fixture\.[0-9a-f]{32} stage_id=[0-9a-f]{32} copied=[0-9]+$'})
            if($w.Count -ne 1 -or -not ($out -match 'PERSISTENT_GENERATION_ACTUAL_INVENTORY_JOB0_OK') -or -not ($out -match 'ordinary fixture process exit0; Job active0 naturally') -or -not ($out -match 'GENERATION_INVENTORY elapsed_ms=[0-9]+ working_set_bytes=[0-9]+ private_bytes=[0-9]+')){throw 'Missing exact separate-process generation/inventory witness'}
            $m=[regex]::Match([string]$w[0],'^GENERATION_WITNESS mode=(?<mode>first|reuse|recover) pid=(?<pid>[0-9]+) profile=(?<profile>TSUGI\.fixture\.[0-9a-f]{32}) stage_id=(?<id>[0-9a-f]{32}) copied=(?<bytes>[0-9]+)$')
            if(!$m.Success){throw 'Invalid generation identity witness'}
            # Native internal identifiers only on disposable hosted fixture.
            $seenWitness+=@{mode=[string]$m.Groups['mode'].Value;processId=[long]$m.Groups['pid'].Value;profile=[string]$m.Groups['profile'].Value;stageId=[string]$m.Groups['id'].Value;copied=[long]$m.Groups['bytes'].Value}
        }else{
            $expected=switch($mode){
                'wrong-manifest' {'PERSISTENT_WRONG_MANIFEST_REFUSED'}
                'bad-root-acl' {'PERSISTENT_ROOT_ACL_REFUSED'}
                'bad-stage-acl' {'PERSISTENT_STAGE_ACL_REFUSED'}
                'bad-bytes' {'PERSISTENT_STAGE_BYTES_REFUSED_NO_REPLACEMENT'}
                'bad-pending' {'PERSISTENT_INTERRUPTED_DAMAGED_PENDING_REFUSED'}
                default {throw 'Unknown test refusal mode'}
            }
            if(-not ($out -contains $expected) -or ($out -match 'PERSISTENT_GENERATION_ACTUAL_INVENTORY_JOB0_OK')){throw "Missing fail-closed generation witness: $mode"}
        }
    }
    $longProfile=Join-Path $env:TEMP ('TSUGI-native-reader-fixture-'+[Guid]::NewGuid().ToString('N')+('x'*40))
    New-Item -ItemType Directory -Path $longProfile|Out-Null
    $longRoot=Join-Path $longProfile 'reader-host'
    $longOut=@(& $exe --mango $javaRoot $manifestTsv $longRoot 'long-path' 2>&1)
    $longCode=$LASTEXITCODE
    $longOut|ForEach-Object {Write-Host $_}
    if($longCode -ne 0 -or -not ($longOut -contains 'PERSISTENT_LONG_PROFILE_EXPLICITLY_REFUSED') -or ($longOut -match 'PERSISTENT_GENERATION_ACTUAL_INVENTORY_JOB0_OK')){
        throw 'Unsupported long native-owned profile was not explicitly refused before staging'
    }
    if($seenWitness.Count -ne 4 -or $seenWitness[0].copied -ne 199626003 -or @($seenWitness|Select-Object -Skip 1|Where-Object {$_.copied -ne 0}).Count -ne 0 -or
       @($seenWitness|ForEach-Object {$_.profile}|Select-Object -Unique).Count -ne 1 -or
       @($seenWitness|ForEach-Object {$_.stageId}|Select-Object -Unique).Count -ne 1 -or
       $seenWitness[0].processId -eq $seenWitness[1].processId){
        throw 'Generation/profile object identity or no-copy witness changed across real separate processes'
    }
    $seenWitness|ConvertTo-Json -Depth 3|Set-Content -LiteralPath (Join-Path $evidence 'generation-witness.json') -Encoding utf8
    Write-Host 'PASS persistent exact immutable generation across app-process restart, complete pending recovery and fail-closed damage/ACL/manifest rejection'
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    Write-Host $_.ScriptStackTrace
    throw
} finally { Stop-Transcript | Out-Null }