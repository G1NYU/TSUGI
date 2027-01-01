# Inert standard-account probe based on proven standard installer worker.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$InputFile,[ValidateSet('Test','Cleanup')][string]$Mode='Test')
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Windows CI worker only' }
$config=Get-Content -LiteralPath $InputFile -Raw | ConvertFrom-Json
$root=[IO.Path]::GetFullPath([string]$config.root)
$inputLeaf=if($Mode -ceq 'Cleanup'){'cleanup-input.json'}else{'worker-input.json'}
if ($config.format -ne 1 -or $config.fixture_only -ne $true -or (Split-Path -Leaf $root) -cnotmatch '^TSUGI-QA-[0-9a-f]{32}$' -or
    -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($InputFile),(Join-Path $root $inputLeaf))) { throw 'Invalid standard worker fixture input' }
if($Mode -ceq 'Cleanup' -and ($config.mode -cne 'Cleanup' -or ![string]::Equals($root,[IO.Path]::GetFullPath((Join-Path ($env:SystemDrive+'\') (Split-Path -Leaf $root))),[StringComparison]::OrdinalIgnoreCase))){throw 'Exact direct disposable cleanup root required'}
$evidence=Join-Path $root 'worker-evidence'
$log=Join-Path $evidence 'standard-worker.log'

# No path argument beyond the independently parent-authorized disposable root.
# Traverse and validate the entire private leaf before deleting anything.
function Find-ExactPrivateLeaf([string]$OwnedRoot) {
  $rootDir=Get-Item -LiteralPath $OwnedRoot -Force -ErrorAction Stop
  $temp=Get-Item -LiteralPath (Join-Path $OwnedRoot 'worker-temp') -Force -ErrorAction Stop
  foreach($d in @($rootDir,$temp)){if(!$d.PSIsContainer -or ($d.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Cleanup ancestor must be a plain directory'}}
  $rows=@(Get-ChildItem -LiteralPath $temp.FullName -Force -ErrorAction Stop|Where-Object {$_.Name -ieq 'scancore-native-owned'})
  if($rows.Count -ne 1 -or $rows[0].Name -cne 'scancore-native-owned' -or !$rows[0].PSIsContainer -or ($rows[0].Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Exact plain private leaf required'}
  return $rows[0].FullName
}
function Assert-PrivateTreePlain([string]$PrivateLeaf,[scriptblock]$SingleLinkProof) {
  $prefix=$PrivateLeaf.TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
  $stack=[Collections.Generic.Stack[string]]::new();$stack.Push($PrivateLeaf);$files=0;$dirs=0
  while($stack.Count -gt 0){
    $path=$stack.Pop();$d=Get-Item -LiteralPath $path -Force -ErrorAction Stop
    if(!$d.PSIsContainer -or ($d.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Private cleanup directory is not plain'}
    $dirs++;if($dirs -gt 2048){throw 'Private cleanup directory cap'}
    foreach($item in (Get-ChildItem -LiteralPath $d.FullName -Force -ErrorAction Stop)){
      if(!$item.FullName.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Private cleanup non-descendant/reparse refused'}
      if($item.PSIsContainer){$stack.Push($item.FullName);continue}
      $files++;if($files -gt 8192 -or !(& $SingleLinkProof $item.FullName)){throw 'Private cleanup file cap, unknown or multiple links'}
    }
  }
  if($files -lt 1 -or $dirs -lt 1){throw 'Expected actual private native tree'}
  return @{files=$files;directories=$dirs}
}
function Wait-ExactCleanupAuthorization([string]$OwnedRoot,[string]$ExpectedNonce,[scriptblock]$SingleLinkProof) {
  # Parent writes the fixed immutable go file only after independent profile
  # observation. The helper never accepts an alternate path or supplied URL.
  if($ExpectedNonce -cnotmatch '^[a-f0-9]{32}$'){throw 'Invalid cleanup authorization nonce'}
  $deadline=[Diagnostics.Stopwatch]::StartNew()
  while($deadline.ElapsedMilliseconds -lt 30000){
    $go=@(Get-ChildItem -LiteralPath $OwnedRoot -Force -ErrorAction Stop|Where-Object {$_.Name -ieq 'cleanup-go.txt'})
    if($go.Count -eq 0){Start-Sleep -Milliseconds 100;continue}
    if($go.Count -ne 1 -or $go[0].Name -cne 'cleanup-go.txt' -or $go[0].PSIsContainer -or ($go[0].Attributes -band [IO.FileAttributes]::ReparsePoint) -or $go[0].Length -ne 32 -or !(& $SingleLinkProof $go[0].FullName)){throw 'Exact parent authorization file is not plain'}
    $nonce=[Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($go[0].FullName))
    if($nonce -cne $ExpectedNonce){throw 'Parent authorization nonce mismatch'}
    return
  }
  throw 'Exact parent cleanup authorization timeout; retained'
}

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
    if($Mode -ceq 'Cleanup'){
        if($profile -ine [IO.Path]::GetFullPath([string]$config.profilePath)){throw 'Cleanup profile does not match the previously observed exact profile'}
        $cleanupProof=Join-Path $evidence 'cleanup-proof.json'
        if(Test-Path -LiteralPath $cleanupProof){throw 'Cleanup receipt already exists'}
        # Read-only native file identity query under the actual standard user.
        # FILE_FLAG_OPEN_REPARSE_POINT and a single hardlink are mandatory;
        # no privileged fsutil, ACL mutation, ownership transfer, or path grant.
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class TsugiPrivateCleanupFile {
  [StructLayout(LayoutKind.Sequential)] struct FileInfo {
    public uint Attributes, CreationLow, CreationHigh, AccessLow, AccessHigh,
      WriteLow, WriteHigh, VolumeSerial, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
  static extern SafeFileHandle CreateFileW(string path,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
  [DllImport("kernel32.dll", ExactSpelling=true, SetLastError=true)]
  static extern bool GetFileInformationByHandle(SafeFileHandle file,out FileInfo info);
  public static bool SingleLinkPlain(string path) {
    using (var file=CreateFileW(path,0x80,1,IntPtr.Zero,3,0x00200000,IntPtr.Zero)) {
      return !file.IsInvalid && GetFileInformationByHandle(file,out FileInfo info) &&
        (info.Attributes & 0x410)==0 && info.Links==1;
    }
  }
}
'@
        Wait-ExactCleanupAuthorization $root ([string]$config.nonce) {param($Path) [TsugiPrivateCleanupFile]::SingleLinkPlain($Path)}
        $leaf=Find-ExactPrivateLeaf $root
        $checked=Assert-PrivateTreePlain $leaf {param($Path) [TsugiPrivateCleanupFile]::SingleLinkPlain($Path)}
        # The trusted parent already verified no worker-owned process survives;
        # this fixed leaf is now exclusively owned by this disposable account.
        Remove-Item -LiteralPath $leaf -Recurse -Force -ErrorAction Stop
        $rows=@(Get-ChildItem -LiteralPath (Join-Path $root 'worker-temp') -Force -ErrorAction Stop|Where-Object {$_.Name -ieq 'scancore-native-owned'})
        if($rows.Count){throw 'Exact private leaf survived owner cleanup'}
        $receipt=@{schema=1;admin=$admin;sid=$id.User.Value;session=$session;station=$station;desktop=$desktop;privateLeafRemoved=$true;parentAuthorizationConfirmed=$true;filesChecked=$checked.files;directoriesChecked=$checked.directories}|ConvertTo-Json
        $stream=[IO.File]::Open($cleanupProof,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try{$writer=[IO.StreamWriter]::new($stream,[Text.UTF8Encoding]::new($false));try{$writer.Write($receipt)}finally{$writer.Dispose()}}finally{$stream.Dispose()}
        return
    }
    @{admin=$admin;sid=$id.User.Value;session=$session;station=$station;desktop=$desktop} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'standard-token.json') -Encoding utf8
    $exe=Join-Path $root 'core-test.exe'
    if((Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant() -cne [string]$config.hash){throw 'Exact core test copy'}
    $env:TSUGI_SCANCORE_NATIVE_QA_ROOT=$root
    # No ambient source credentials or configurable native runtime override.
    if(@(Get-ChildItem Env:|Where-Object {$_.Name -like 'TSUGI_NATIVE_READER_*' -or $_.Name -match '(?i)^(HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS|CLASSPATH)$'}).Count){throw 'Unexpected native reader override/proxy'}
    if(Test-Path Env:TSUGI_SCANCORE_PEPPER_LIVE_QA){throw 'Unexpected inherited live QA selector'}
    $env:TSUGI_SCANCORE_PEPPER_LIVE_QA='approved-official-peppercarrot-v1'
    $test='read_scancore_parent::factory::launcher::windows::authored_launch_fixture::scancore_native_launcher_actual_peppercarrot_live'
    $proc=Start-Process -FilePath $exe -ArgumentList @('--ignored','--exact',$test,'--nocapture','--test-threads=1') -NoNewWindow -WorkingDirectory $root -RedirectStandardOutput (Join-Path $evidence 'native-test.log') -RedirectStandardError (Join-Path $evidence 'native-test-error.log') -PassThru
    if(!$proc.WaitForExit(330000)){throw 'Native fixture timeout; no replacement child'}
    if($proc.ExitCode -ne 0){throw 'Exact actual native fixture failed'}
} catch {throw}
