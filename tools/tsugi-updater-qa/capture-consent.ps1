# Native UI-only witness. Never issue native requests from this helper.
param([Parameter(Mandatory)][int]$AppPid,[Parameter(Mandatory)][ValidateSet('yes','no')][string]$Answer)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true'){throw 'Disposable hosted UI witness only'}
$root=Split-Path -Parent $env:RUNNER_TEMP
if((Split-Path -Leaf $env:RUNNER_TEMP) -cne 'worker-temp' -or (Split-Path -Leaf $root) -cnotmatch '^TSUGI-QA-[0-9a-f]{32}$' -or (Split-Path -Parent $root) -cne ($env:SystemDrive+'\') -or $PSScriptRoot -cne (Join-Path $root 'scripts')){throw 'Wrong disposable native UI witness path'}
$me=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if($me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Ordinary worker required'}
$app=Get-Process -Id $AppPid
if($app.ProcessName -cne 'Tsugi' -or $app.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Wrong actual app process'}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CaptureConsent {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p,IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumProc p,IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h,int id);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr w,StringBuilder l,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
  static string Text(IntPtr h){var s=new StringBuilder(2048);GetWindowText(h,s,s.Capacity);return s.ToString();}
  static string ChildText(IntPtr h,int pid){uint actual;GetWindowThreadProcessId(h,out actual);if(actual!=(uint)pid)return "";var s=new StringBuilder(2048);UIntPtr result;return SendMessageTimeout(h,0x000D,(UIntPtr)(uint)s.Capacity,s,2,500,out result)!=IntPtr.Zero?s.ToString():"";}
  static string Class(IntPtr h){var s=new StringBuilder(256);GetClassName(h,s,s.Capacity);return s.ToString();}
  public static IntPtr Find(int pid) {
    IntPtr result=IntPtr.Zero;int count=0;
    EnumWindows((h,p)=>{
      uint actual;GetWindowThreadProcessId(h,out actual);
      if(actual==(uint)pid&&IsWindowVisible(h)&&Class(h)=="#32770"&&Text(h)=="TSUGI captured chapter pages"){
        string prompt="";
        EnumChildWindows(h,(child,q)=>{if(Class(child)=="Static")prompt+="\n"+ChildText(child,pid);return true;},IntPtr.Zero);
        if(prompt.Contains("Read 2 captured image slots from https://fixture.example.com?")&&prompt.Contains("without site cookies, login or redirects")&&prompt.Contains("will never mark the chapter finished")){result=h;count++;}
      }
      return true;
    },IntPtr.Zero);
    return count==1?result:IntPtr.Zero;
  }
  public static bool Choose(IntPtr dialog,int id,int pid){
    uint actual;GetWindowThreadProcessId(dialog,out actual);
    if(actual!=(uint)pid||Find(pid)!=dialog||!IsWindow(dialog))return false;
    IntPtr button=GetDlgItem(dialog,id);
    if(button==IntPtr.Zero||!IsWindowVisible(button)||!IsWindowEnabled(button)||Class(button)!="Button")return false;
    GetWindowThreadProcessId(button,out actual);
    if(actual!=(uint)pid)return false;
    return PostMessage(button,0xF5,IntPtr.Zero,IntPtr.Zero); // BM_CLICK exact owned native Yes/No
  }
}
'@
$clock=[Diagnostics.Stopwatch]::StartNew()
$dialog=[IntPtr]::Zero
do {
  $app.Refresh();if($app.HasExited){throw 'Exact app exited'}
  $dialog=[CaptureConsent]::Find($AppPid)
  if($dialog -ne [IntPtr]::Zero){break}
  Start-Sleep -Milliseconds 100
}while($clock.ElapsedMilliseconds -lt 20000)
if($dialog -eq [IntPtr]::Zero){throw 'Exact real native chapter consent missing'}
$id=if($Answer -ceq 'yes'){6}else{7}
if(![CaptureConsent]::Choose($dialog,$id,$AppPid)){throw 'Exact native consent control missing'}
$clock.Restart()
while([CaptureConsent]::IsWindow($dialog) -and $clock.ElapsedMilliseconds -lt 5000){Start-Sleep -Milliseconds 50}
if([CaptureConsent]::IsWindow($dialog)){throw 'Native dialog did not dismiss'}
Write-Host "PASS exact native chapter consent $Answer."
