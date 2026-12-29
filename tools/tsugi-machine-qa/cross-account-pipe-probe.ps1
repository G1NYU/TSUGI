# Disposable real cross-account named-pipe transport probe. No TSUGI runtime
# source changes or privileged command execution beyond this fixture.
param()
$ErrorActionPreference='Stop'
if(-not $IsWindows -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Hosted Windows fixture only'}
$root=Join-Path $env:SystemDrive ('TSUGI-PIPE-QA-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root|Out-Null
$cs=Join-Path $root 'PipeProbe.cs'
@'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class PipeProbe {
 [StructLayout(LayoutKind.Sequential)] struct SA { public uint Len; public IntPtr Sd; public int Inherit; }
 [StructLayout(LayoutKind.Sequential)] struct OL { public IntPtr Internal,High; public uint Offset,OffsetHigh; public IntPtr Event; }
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s,uint rev,out IntPtr sd,IntPtr size);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateNamedPipeW(string name,uint open,uint mode,uint max,uint outSize,uint inSize,uint timeout,ref SA sa);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFileW(string name,uint access,uint sharing,IntPtr sa,uint creation,uint flag,IntPtr template);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetNamedPipeServerProcessId(SafeFileHandle pipe,out uint pid);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool ConnectNamedPipe(SafeFileHandle pipe,IntPtr ol);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool ReadFile(SafeFileHandle pipe,IntPtr buffer,uint count,IntPtr done,IntPtr ol);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool WriteFile(SafeFileHandle pipe,IntPtr buffer,uint count,IntPtr done,IntPtr ol);
 [DllImport("kernel32.dll",SetLastError=true)] static extern SafeWaitHandle CreateEventW(IntPtr sa,bool manual,bool initial,IntPtr name);
 [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(SafeWaitHandle h,uint ms);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetOverlappedResult(SafeFileHandle pipe,IntPtr ol,out uint count,bool wait);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool CancelIoEx(SafeFileHandle pipe,IntPtr ol);
 public static SafeFileHandle Server(string name,string sid,uint rights) {
  string sddl="O:BAD:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;0x"+rights.ToString("x8")+";;;"+sid+")S:(ML;;NW;;;ME)";
  IntPtr sd;
  if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl,1,out sd,IntPtr.Zero)) throw new InvalidOperationException("SDDL error="+Marshal.GetLastWin32Error());
  try {
   SA sa=new SA{Len=(uint)Marshal.SizeOf<SA>(),Sd=sd};
   var pipe=CreateNamedPipeW(name,3|0x00080000|0x40000000,8,1,4100,4100,0,ref sa);
   if(pipe.IsInvalid) throw new InvalidOperationException("Server create error="+Marshal.GetLastWin32Error());
   return pipe;
  } finally { LocalFree(sd); }
 }
 // Return Win32 status; exact error code, no generic translation.
 static int Operate(SafeFileHandle pipe,int op,ref byte value) {
  using(var e=CreateEventW(IntPtr.Zero,true,false,IntPtr.Zero)) {
   IntPtr p=Marshal.AllocHGlobal(Marshal.SizeOf<OL>()), data=Marshal.AllocHGlobal(1);
   try {
    Marshal.StructureToPtr(new OL{Event=e.DangerousGetHandle()},p,false); Marshal.WriteByte(data,value);
    bool ok=op==0?ConnectNamedPipe(pipe,p):op==1?ReadFile(pipe,data,1,IntPtr.Zero,p):WriteFile(pipe,data,1,IntPtr.Zero,p);
    int err=ok?0:Marshal.GetLastWin32Error(); uint count=0;
    if(op==0 && (ok||err==535)) return 0;
    if(!ok && err!=997)return err;
    if(!ok && WaitForSingleObject(e,5000)!=0){CancelIoEx(pipe,p);GetOverlappedResult(pipe,p,out count,true);return 1460;}
    if(!GetOverlappedResult(pipe,p,out count,false))return Marshal.GetLastWin32Error();
    if(op==1)value=Marshal.ReadByte(data);
    return op==0||count==1?0:9999;
   } finally {Marshal.FreeHGlobal(data);Marshal.FreeHGlobal(p);}
  }
 }
 public static string ServerRoundTrip(SafeFileHandle pipe) {
  byte v=0;
  int connected=Operate(pipe,0,ref v);
  int read=connected==0?Operate(pipe,1,ref v):-1;
  int got=v; v=42;
  int write=read==0?Operate(pipe,2,ref v):-1;
  return "server connect="+connected+" read="+read+" got="+got+" write="+write;
 }
 public static string Client(string name,uint access) {
  var pipe=CreateFileW(name,access,0,IntPtr.Zero,3,0x40000000|0x00100000|0x00010000,IntPtr.Zero);
  int open=pipe.IsInvalid?Marshal.GetLastWin32Error():0;
  using(pipe) {
   if(open!=0)return "client open="+open;
   uint pid; int endpoint=GetNamedPipeServerProcessId(pipe,out pid)?0:Marshal.GetLastWin32Error();
   byte v=127;int write=Operate(pipe,2,ref v);int read=write==0?Operate(pipe,1,ref v):-1;
   return "client open=0 endpoint="+endpoint+" pid="+pid+" write="+write+" read="+read+" got="+v;
  }
 }
}
'@|Set-Content -LiteralPath $cs -Encoding utf8
Add-Type -Path $cs
$worker=Join-Path $root 'worker.ps1'
@'
param([string]$Source,[string]$Pipe,[uint32]$Access)
$ErrorActionPreference='Stop'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if([Security.Principal.WindowsPrincipal]::new($identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Not standard account'}
Add-Type -Path $Source
[PipeProbe]::Client($Pipe,$Access)
'@|Set-Content -LiteralPath $worker -Encoding utf8
$name='tsugip'+[Guid]::NewGuid().ToString('N').Substring(0,12)
$pw=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'Aa1!') -AsPlainText -Force
$u=New-LocalUser -Name $name -Password $pw -Description 'Disposable TSUGI cross-account pipe probe'
$sid=$u.SID.Value
$usersSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
if(@(Get-LocalGroupMember -SID $usersSid|Where-Object {$_.SID.Value -ceq $sid}).Count -eq 0){Add-LocalGroupMember -SID $usersSid -Member $u}
& icacls.exe $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($sid):(OI)(CI)RX"|Out-Null
if($LASTEXITCODE -ne 0){throw 'Fixture ACL grant failed'}
$cred=[PSCredential]::new("$env:COMPUTERNAME\$name",$pw)
foreach($mask in @([uint32]0x00100003,[uint32]0x00100083,[uint32]0x00120083)){
  $pipe='\\.\pipe\TSUGI-machine-probe-'+[Guid]::NewGuid().ToString('N')
  $server=[PipeProbe]::Server($pipe,$sid,$mask)
  $out=Join-Path $root "$mask.out"
  $err=Join-Path $root "$mask.err"
  try{
    $p=Start-Process -FilePath (Get-Command pwsh).Source -Credential $cred -LoadUserProfile -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+$worker+'"'),'-Source',('"'+$cs+'"'),'-Pipe',('"'+$pipe+'"'),'-Access',[string]$mask) -WorkingDirectory $root -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    $serverResult=[PipeProbe]::ServerRoundTrip($server)
    if(-not $p.WaitForExit(20000)){throw 'Ordinary probe did not exit'}
    $client=Get-Content -LiteralPath $out -Raw
    Write-Host ('PIPE_PROBE mask=0x{0:x8} {1} {2}' -f $mask,$serverResult,$client.Trim())
    if($p.ExitCode -ne 0){Get-Content -LiteralPath $err|Write-Host;throw 'Ordinary probe execution error'}
  }finally{$server.Dispose()}
}
