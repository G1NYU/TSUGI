# Actual ordinary-user portable launch of the exact immutable early package.
# No install, fixture activation, user data, package rewrite or weakened HWND test.
param([Parameter(Mandatory)][string]$AppRoot,[Parameter(Mandatory)][string]$Evidence,
 [Parameter(Mandatory)][string]$ExeSha256,[Parameter(Mandatory)][string]$NodeExe,
 [Parameter(Mandatory)][string]$CommonSha256,[Parameter(Mandatory)][string]$CommonScript,
 [Parameter(Mandatory)][string]$CandidateCommit,[Parameter(Mandatory)][string]$PayloadSha256,
 [Parameter(Mandatory)][string]$OriginalRun)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if(-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $CandidateCommit -cne '5fb4758c4229792da80754ab63f764571a0b7f90' -or $PayloadSha256 -cne '8dd3df0fd2eb7cd6e488dc51e8d252878a4adb3c2a1a261ebc3b1520f15b65c5' -or $OriginalRun -cne '52836706360') {throw 'Exact isolated portable QA only'}
. $CommonScript
Assert-Hash $CommonScript $CommonSha256
$exe=Join-Path $AppRoot 'current/Tsugi.exe'
Assert-Hash $exe $ExeSha256
$version=(Get-Item -LiteralPath $exe).VersionInfo
if($version.ProductName -cne 'Tsugi' -or $version.OriginalFilename -cne 'Tsugi.exe' -or $version.ProductVersion -cne '1.1.12' -or $version.FileVersion -cne '1.1.12'){throw 'Wrong actual portable executable identity'}
$info=Get-Content -LiteralPath (Join-Path $AppRoot 'BUILD-INFO.json') -Raw|ConvertFrom-Json
if($info.repository -cne 'G1NYU/TSUGI' -or $info.commit -cne $CandidateCommit -or [string]$info.run_id -cne $OriginalRun -or $info.releaseVersion -cne '1.1.12' -or $info.edition -cne 'kai' -or $info.distribution -cne 'tsugi'){throw 'Wrong exact portable build identity'}
$data=Join-Path $AppRoot 'data'
if(-not (Test-Path -LiteralPath (Join-Path $AppRoot '.portable') -PathType Leaf) -or (Test-Path -LiteralPath $data)){throw 'Portable profile not empty'}
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class PortableActualWindow {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
  public delegate bool EnumProc(IntPtr hwnd,IntPtr extra);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc fn,IntPtr extra);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder title,int length);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd,uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attr,out int value,int size);
  public static bool Qualifies(IntPtr hwnd,uint wanted) {
    if(hwnd==IntPtr.Zero||!IsWindow(hwnd)||!IsWindowVisible(hwnd))return false;
    uint owner;if(GetWindowThreadProcessId(hwnd,out owner)==0||owner!=wanted)return false;
    var title=new StringBuilder(128);GetWindowText(hwnd,title,title.Capacity);
    if(!String.Equals(title.ToString(),"Tsugi",StringComparison.OrdinalIgnoreCase))return false;
    int cloaked;if(DwmGetWindowAttribute(hwnd,14,out cloaked,4)!=0||cloaked!=0)return false;
    RECT rect;if(!GetWindowRect(hwnd,out rect)||rect.Right-rect.Left<400||rect.Bottom-rect.Top<300||MonitorFromWindow(hwnd,0)==IntPtr.Zero)return false;
    return true;
  }
  public static IntPtr[] Find(uint wanted) {
    var rows=new List<IntPtr>();EnumWindows((hwnd,extra)=>{if(Qualifies(hwnd,wanted))rows.Add(hwnd);return true;},IntPtr.Zero);return rows.ToArray();
  }
  public static int[] Bounds(IntPtr hwnd) { RECT rect;if(!GetWindowRect(hwnd,out rect))throw new Exception("Own window bounds unavailable");return new int[]{rect.Left,rect.Top,rect.Right,rect.Bottom}; }
}
'@
function Descendants([int]$AppPid){
  $rows=@(Get-CimInstance Win32_Process)
  $seen=[Collections.Generic.HashSet[int]]::new();[void]$seen.Add($AppPid)
  do{$changed=$false;foreach($row in $rows){if($seen.Contains([int]$row.ParentProcessId) -and $seen.Add([int]$row.ProcessId)){$changed=$true}}}while($changed)
  @($rows|Where-Object {$seen.Contains([int]$_.ProcessId)})
}
function Stable-OwnedWindow([Diagnostics.Process]$App,[Diagnostics.Stopwatch]$Clock,[long]$DeadlineMs){
  $last=[IntPtr]::Zero;$samples=0
  do{
    $App.Refresh();if($App.HasExited){throw "Exact portable exited before native readiness: $($App.ExitCode)"}
    $windows=@([PortableActualWindow]::Find([uint32]$App.Id))
    if($windows.Count -eq 1 -and $windows[0] -ne [IntPtr]::Zero -and [PortableActualWindow]::Qualifies($windows[0],[uint32]$App.Id)){
      if($windows[0] -eq $last){$samples++}else{$last=$windows[0];$samples=1}
      if($samples -ge 5){return $last}
    }else{$last=[IntPtr]::Zero;$samples=0}
    Start-Sleep -Milliseconds 150
  }while($Clock.ElapsedMilliseconds -lt $DeadlineMs)
  $App.Refresh();throw "Exact portable did not hold a single own visible un-cloaked Tsugi HWND for five consecutive observations (title=$($App.MainWindowTitle))."
}
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start();$port=([Net.IPEndPoint]$listener.LocalEndpoint).Port;$listener.Stop()
if($port -lt 1024){throw 'Invalid local CDP port'}
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$process=$null
try{
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$port --remote-debugging-address=127.0.0.1"
  $clock=[Diagnostics.Stopwatch]::StartNew()
  $process=Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -PassThru -RedirectStandardOutput (Join-Path $Evidence 'portable-stdout.log') -RedirectStandardError (Join-Path $Evidence 'portable-stderr.log')
  $window=Stable-OwnedWindow $process $clock 45000
  $visibleMs=[long]$clock.ElapsedMilliseconds
  Write-Host "PASS exact process-owned visible native Tsugi HWND stable in ${visibleMs}ms."
  # Do not connect to a debug port owned by anyone else. Require actual
  # WebView2 descendant listener before any CDP read.
  $cdpOwner=0
  do{
    $process.Refresh();if($process.HasExited){throw 'Portable exited before actual WebView ready'}
    $owned=Descendants $process.Id
    $sockets=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    if($sockets.Count -gt 0){
      $pids=@($sockets|Select-Object -ExpandProperty OwningProcess -Unique)
      if($pids.Count -ne 1 -or @($owned|Where-Object {$_.ProcessId -eq $pids[0] -and $_.Name -ieq 'msedgewebview2.exe'}).Count -ne 1 -or @($sockets|Where-Object {$_.LocalAddress -notin @('127.0.0.1','::1')}).Count -ne 0){throw 'Debug listener not exact owned loopback WebView2'}
      $cdpOwner=[int]$pids[0];break
    }
    Start-Sleep -Milliseconds 100
  }while($clock.ElapsedMilliseconds -lt 45000)
  if($cdpOwner -eq 0){throw 'No actual owned WebView2 debug listener'}
  $dom=Join-Path $Evidence 'portable-home.json'
  & $NodeExe (Join-Path $PSScriptRoot 'portable-home.mjs') ([string]$port) $dom
  if($LASTEXITCODE -ne 0){throw 'Actual packaged WebView Home renderer failed'}
  $renderer=Get-Content -LiteralPath $dom -Raw|ConvertFrom-Json
  if($renderer.actualHome -ne $true -or $renderer.rendererCommittedReady -ne $true -or $renderer.stableSamples -ne 5){throw 'Missing actual renderer readiness witness'}
  $readyMs=[long]$clock.ElapsedMilliseconds
  if($readyMs -gt 45000){throw 'Actual packaged Home renderer exceeded the 45 second readiness deadline'}
  $finalWindow=Stable-OwnedWindow $process $clock ($clock.ElapsedMilliseconds+5000)
  if($window -ne $finalWindow -or -not [PortableActualWindow]::Qualifies($finalWindow,[uint32]$process.Id)){throw 'Own visible HWND changed or disappeared after committed actual renderer'}
  if(-not (Test-Path -LiteralPath $data -PathType Container)){throw 'Exact portable did not create its own isolated data profile'}
  Assert-Hash $exe $ExeSha256
  $owned=Descendants $process.Id
  if(@($owned|Where-Object {$_.Name -ieq 'java.exe' -or $_.Name -ieq 'javaw.exe' -or [string]$_.CommandLine -match 'Suwayomi-Server\.jar'}).Count -ne 0){throw 'Unexpected legacy/Java process on fresh portable Home'}
  @{sourceCommit=$CandidateCommit;sourceRun=$OriginalRun;edition='kai';distribution='tsugi';releaseVersion='1.1.12';payloadSha256=$PayloadSha256;exeSha256=$ExeSha256;title='Tsugi';processId=$process.Id;windowHandle=$finalWindow.ToInt64();windowBounds=[PortableActualWindow]::Bounds($finalWindow);visibleNativeWindow=$true;freshPortableProfile=$true;stableNativeSamples=5;launchMs=$visibleMs;rendererReadyMs=$readyMs;rendererCommittedReady=$true;actualHome=$true;javaOnHome=0;cdpOwnedPid=$cdpOwner} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Evidence 'NATIVE-LAUNCH-INFO.json') -Encoding utf8
  Write-Host "PASS actual portable own visible HWND and committed Home renderer; visible=${visibleMs}ms, renderer=${readyMs}ms, Java0."
}finally{
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  if($process -and -not $process.HasExited){[void]$process.CloseMainWindow();if(-not $process.WaitForExit(5000)){Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue;[void]$process.WaitForExit(3000)}}
}
