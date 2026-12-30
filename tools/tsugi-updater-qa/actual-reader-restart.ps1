# Actual Windows native Reader entry point acceptance. Run only inside the
# already-established, disposable standard-account worker. No registry/profile
# migration, fixture activation or production installer occurs here.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$AppRoot,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ExeSha256,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$CandidateCommit,
  [Parameter(Mandatory)][string]$NodeExe,
  [Parameter(Mandatory)][string]$Evidence,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$RendererSource,
  [Parameter(Mandatory)][long]$RendererArtifact,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$RendererArchiveSha256,
  [Parameter(Mandatory)][string]$CommonScript,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$CommonSha256
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true'){throw 'Disposable hosted Windows CI worker only'}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Actual Reader must run as ordinary user'}
$workerTemp=[IO.Path]::GetFullPath($env:RUNNER_TEMP)
$lab=Split-Path -Parent $workerTemp
if((Split-Path -Leaf $workerTemp) -cne 'worker-temp' -or (Split-Path -Leaf $lab) -cnotmatch '^TSUGI-QA-[0-9a-f]{32}$' -or
   (Split-Path -Parent $lab) -cne ($env:SystemDrive+'\')){throw 'Wrong disposable standard-worker root'}
$profile=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string](Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($identity.User.Value)").ProfileImagePath))
if(!$env:LOCALAPPDATA.StartsWith($profile+'\',[StringComparison]::OrdinalIgnoreCase) -or $env:USERPROFILE -cne $profile){throw 'Wrong loaded standard-user profile'}
function Under([string]$Path,[string]$Root) {
  $full=[IO.Path]::GetFullPath($Path)
  if(!$full.StartsWith($Root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Fixture path escaped isolated worker'}
  $full
}
$AppRoot=Under $AppRoot $workerTemp
$NodeExe=Under $NodeExe $lab
$CommonScript=Under $CommonScript $lab
$Evidence=Under $Evidence $lab
$exe=Join-Path $AppRoot 'Tsugi.exe'
if((Get-FileHash -LiteralPath $CommonScript -Algorithm SHA256).Hash.ToLowerInvariant() -cne $CommonSha256){throw 'Wrong pinned process utility'}
. $CommonScript
Assert-Hash $exe $ExeSha256
foreach($name in @('TSUGI_NATIVE_READER_FIXTURE_PROFILE','TSUGI_NATIVE_READER_FIXTURE_BUNDLE')){if(Test-Path ('Env:'+$name)){throw 'Unexpected fixture activation in genuine production route'}}
$data=Join-Path $env:LOCALAPPDATA 'AIOStreams Desktop'
if((Test-Path -LiteralPath $data) -or (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'TSUGI'))){throw 'Expected fresh standard profile'}
# Seed only original authored inert files, never a faux database or user's previous data.
$legacyRoot=Join-Path $data 'reading'
$legacySentinel=Join-Path $legacyRoot 'old-reader-sentinel.dat'
New-Item -ItemType Directory -Path $legacyRoot | Out-Null
[IO.File]::WriteAllBytes($legacySentinel,[Text.Encoding]::UTF8.GetBytes('TSUGI authored legacy preservation witness v1'))
$legacyHash=(Get-FileHash -LiteralPath $legacySentinel -Algorithm SHA256).Hash.ToLowerInvariant()
function Assert-LegacyPreserved {
  Assert-Hash $legacySentinel $legacyHash
  $items=@(Get-ChildItem -LiteralPath $legacyRoot -Force -Recurse)
  if($items.Count -ne 1 -or $items[0].FullName -cne $legacySentinel -or ($items[0].Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Old Reader profile inventory changed'}
  if(Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'TSUGI/reading')){throw 'Unexpected alternate legacy Reader profile'}
}
function Assert-NoNativeExternalTcp([int]$AppPid) {
  $connections=@(& netstat.exe -ano -p tcp)
  if($LASTEXITCODE -ne 0){throw 'Could not sample native TCP connections'}
  foreach($line in $connections){
    if($line -match '^\s*TCP\s+\S+\s+(\S+)\s+(ESTABLISHED|SYN_SENT)\s+([0-9]+)\s*$' -and [int]$Matches[3] -eq $AppPid){
      $remote=$Matches[1]
      if($remote -notmatch '^(127\.\d+\.\d+\.\d+|\[::1\]):\d+$'){throw 'Unexpected native non-loopback TCP during disconnected Reader UI checks'}
    }
  }
}
$nativeDiagnosticInputs=[Collections.Generic.List[string]]::new()
$report=[ordered]@{result='pending';candidate_commit=$CandidateCommit;exe_sha256=$ExeSha256;renderer_source=$RendererSource;renderer_artifact=$RendererArtifact;renderer_archive_sha256=$RendererArchiveSha256;real_standard_account=$true;production_feature_route=$true;iterations=@()}
$app=$null
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TsugiContainedTokenWitness {
  const uint PROCESS_QUERY_LIMITED_INFORMATION=0x1000, TOKEN_QUERY=8;
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int info,IntPtr buffer,uint size,out uint needed);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid,uint n);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,[MarshalAs(UnmanagedType.Bool)]out bool result);
  public sealed class Proof {
    public bool AppContainer {get;set;}
    public int CapabilityCount {get;set;}
    public int IntegrityRid {get;set;}
    public bool InJob {get;set;}
  }
  static IntPtr Query(IntPtr token,int kind) {
    uint needed;
    GetTokenInformation(token,kind,IntPtr.Zero,0,out needed);
    if(needed==0||needed>1048576)throw new InvalidOperationException("Invalid bounded token information size");
    IntPtr result=Marshal.AllocHGlobal((int)needed);
    if(!GetTokenInformation(token,kind,result,needed,out needed)){Marshal.FreeHGlobal(result);throw new InvalidOperationException("Token information failed");}
    return result;
  }
  public static Proof Read(uint pid) {
    IntPtr process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,pid);
    if(process==IntPtr.Zero)throw new InvalidOperationException("Cannot query exact owned host process");
    try {
      IntPtr token;
      if(!OpenProcessToken(process,TOKEN_QUERY,out token))throw new InvalidOperationException("Cannot query exact owned host token");
      try {
        IntPtr app=IntPtr.Zero, caps=IntPtr.Zero, level=IntPtr.Zero;
        try {
          app=Query(token,29); caps=Query(token,30); level=Query(token,25);
          IntPtr sid=Marshal.ReadIntPtr(level);
          if(sid==IntPtr.Zero)throw new InvalidOperationException("Token integrity SID missing");
          IntPtr countPtr=GetSidSubAuthorityCount(sid);
          if(countPtr==IntPtr.Zero)throw new InvalidOperationException("Token integrity SID invalid");
          int count=Marshal.ReadByte(countPtr);
          if(count<1)throw new InvalidOperationException("Token integrity RID missing");
          IntPtr ridPtr=GetSidSubAuthority(sid,(uint)(count-1));
          if(ridPtr==IntPtr.Zero)throw new InvalidOperationException("Token integrity RID invalid");
          bool inJob;
          if(!IsProcessInJob(process,IntPtr.Zero,out inJob))throw new InvalidOperationException("Cannot query exact owned host Job");
          return new Proof{AppContainer=Marshal.ReadInt32(app)!=0,CapabilityCount=Marshal.ReadInt32(caps),IntegrityRid=Marshal.ReadInt32(ridPtr),InJob=inJob};
        } finally {if(app!=IntPtr.Zero)Marshal.FreeHGlobal(app);if(caps!=IntPtr.Zero)Marshal.FreeHGlobal(caps);if(level!=IntPtr.Zero)Marshal.FreeHGlobal(level);}
      } finally {CloseHandle(token);}
    } finally {CloseHandle(process);}
  }
}
public static class TsugiOwnedLocalDialog {
  delegate bool EnumProc(IntPtr hwnd,IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr root,EnumProc cb,IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd,System.Text.StringBuilder text,int max);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr hwnd,System.Text.StringBuilder text,int max);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr hwnd,int id);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr SendMessageTimeoutW(IntPtr h,uint msg,UIntPtr wp,IntPtr lp,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool PostMessageW(IntPtr h,uint msg,UIntPtr wp,IntPtr lp);
  static string Name(IntPtr hwnd,bool window) {
    var sb=new System.Text.StringBuilder(512);
    if(window)GetWindowTextW(hwnd,sb,sb.Capacity);else GetClassNameW(hwnd,sb,sb.Capacity);
    return sb.ToString();
  }
  static string ControlText(IntPtr hwnd) {
    IntPtr buffer=Marshal.AllocHGlobal(4096);
    try{
      UIntPtr result;
      if(SendMessageTimeoutW(hwnd,0x000D,(UIntPtr)2048,buffer,2,2000,out result)==IntPtr.Zero)return String.Empty;
      return Marshal.PtrToStringUni(buffer,Math.Min(2047,(int)result.ToUInt64()))??String.Empty;
    }finally{Marshal.FreeHGlobal(buffer);}
  }
  static bool Owns(IntPtr hwnd,uint expected){uint pid;return GetWindowThreadProcessId(hwnd,out pid)!=0&&pid==expected;}
  static IntPtr Find(uint expected,string title){
    var matches=new System.Collections.Generic.List<IntPtr>();
    EnumWindows((h,l)=>{if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="#32770"&&Name(h,true)==title)matches.Add(h);return true;},IntPtr.Zero);
    if(matches.Count>1)throw new InvalidOperationException("Multiple exact local dialogs");
    return matches.Count==1?matches[0]:IntPtr.Zero;
  }
  public static bool AnyVisible(uint expected) {
    bool found=false;EnumWindows((h,l)=>{if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="#32770"){found=true;return false;}return true;},IntPtr.Zero);return found;
  }
  static void Click(IntPtr hwnd,uint expected,int id){
    var button=GetDlgItem(hwnd,id);
    if(button==IntPtr.Zero||!Owns(button,expected)||!IsWindowVisible(button)||Name(button,false)!="Button")throw new InvalidOperationException("Exact dialog button absent");
    if(!PostMessageW(button,0x00F5,UIntPtr.Zero,IntPtr.Zero))throw new InvalidOperationException("Exact dialog click failed");
  }
  public static bool Choose(uint expected,string file){
    var dialog=Find(expected,"Choose a local CBZ comic");if(dialog==IntPtr.Zero)return false;
    var edits=new System.Collections.Generic.List<IntPtr>();var filename=new System.Collections.Generic.List<IntPtr>();
    EnumChildWindows(dialog,(h,l)=>{
      if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Edit"){
        edits.Add(h);
        if(GetDlgCtrlID(h)==1152||GetDlgCtrlID(GetParent(h))==1148)filename.Add(h);
      }return true;
    },IntPtr.Zero);
    var candidates=filename.Count>0?filename:edits;
    if(candidates.Count!=1)throw new InvalidOperationException("No singular exact file-name edit in owned native picker");
    IntPtr ptr=Marshal.StringToHGlobalUni(file);
    try{UIntPtr result;if(SendMessageTimeoutW(candidates[0],0x000C,UIntPtr.Zero,ptr,2,2000,out result)==IntPtr.Zero)throw new InvalidOperationException("Native filename edit failed");}
    finally{Marshal.FreeHGlobal(ptr);}
    if(ControlText(candidates[0])!=file)throw new InvalidOperationException("Native selected filename mismatch");
    Click(dialog,expected,1);return true;
  }
  // This helper is called only from the isolated standard-account fixture
  // with the exact title/message independently pinned by the admitted
  // authored registry contract. Never accept a renderer-supplied message.
  static IntPtr FindVerifiedReview(uint expected,string title,string exactMessage){
    if(String.IsNullOrWhiteSpace(title)||title.Length>120||String.IsNullOrWhiteSpace(exactMessage)||exactMessage.Length>1500)
      throw new InvalidOperationException("Invalid bounded authored review contract");
    var dialog=Find(expected,title);if(dialog==IntPtr.Zero)return IntPtr.Zero;
    string normalized=exactMessage.Replace("\r\n","\n");
    int matches=0;
    EnumChildWindows(dialog,(h,l)=>{
      if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Static"&&ControlText(h).Replace("\r\n","\n")==normalized)matches++;
      return true;
    },IntPtr.Zero);
    if(matches!=1)throw new InvalidOperationException("The exact authored native extension review text differs");
    return dialog;
  }
  public static bool ReviewVisible(uint expected,string title,string exactMessage){
    return FindVerifiedReview(expected,title,exactMessage)!=IntPtr.Zero;
  }
  public static bool ReviewConsent(uint expected,string title,string exactMessage,bool approve){
    var dialog=FindVerifiedReview(expected,title,exactMessage);if(dialog==IntPtr.Zero)return false;
    Click(dialog,expected,approve?6:7);
    return true;
  }
  public static bool Confirm(uint expected){
    var dialog=Find(expected,"Tsugi local comic import");if(dialog==IntPtr.Zero)return false;
    string expectedText="Import TSUGI Local UI Fixture into your local Reader library? 3 reviewed pages will be copied into private storage. Your original CBZ will not be changed.";
    int matches=0;
    EnumChildWindows(dialog,(h,l)=>{if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Static"&&ControlText(h)==expectedText)matches++;return true;},IntPtr.Zero);
    if(matches!=1)throw new InvalidOperationException("Exact reviewed local import confirmation differs");
    Click(dialog,expected,6);return true;
  }
}


public static class TsugiGenerationFileWitness {
  [StructLayout(LayoutKind.Sequential)]
  struct FileInfo {
    public uint Attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME Creation,LastAccess,LastWrite;
    public uint VolumeSerial,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
  }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr CreateFileW(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool GetFileInformationByHandle(IntPtr handle,out FileInfo info);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static string FileIdentity(string path){
    // Query a previously hash-verified ordinary owned fixture executable,
    // never run it or follow a reparse point/alternate file name.
    IntPtr h=CreateFileW(path,0x80,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero);
    if(h==new IntPtr(-1))throw new InvalidOperationException("Cannot query exact protected generation file");
    try {
      FileInfo info;
      if(!GetFileInformationByHandle(h,out info)||(info.Attributes&0x400)!=0||info.Links!=1)
        throw new InvalidOperationException("Generation file identity not ordinary/singular");
      return info.VolumeSerial.ToString("x8")+":"+info.IndexHigh.ToString("x8")+info.IndexLow.ToString("x8");
    }finally{CloseHandle(h);}
  }
}

'@
function Assert-NoLegacyRuntime([Diagnostics.Process]$App,[switch]$RequireState) {
  $App.Refresh()
  if($App.HasExited){throw 'Exact Reader app disappeared'}
  $rows=@(Get-CimInstance Win32_Process -Filter "SessionId=$($App.SessionId)" -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate)
  $desc=[Collections.Generic.HashSet[int]]::new()
  $null=$desc.Add($App.Id)
  do {
    $changed=$false
    foreach($row in $rows) {
      if($desc.Contains([int]$row.ParentProcessId) -and $row.CreationDate -ge $App.StartTime.AddSeconds(-1) -and $desc.Add([int]$row.ProcessId)){$changed=$true}
    }
  }while($changed)
  $actual=@($rows|Where-Object {$desc.Contains([int]$_.ProcessId)})
  if(@($actual|Where-Object {$_.Name -match '^(?i:javaw?\.exe)$' -or $_.CommandLine -match '(?i)Suwayomi-Server\.jar|suwayomi\.tachidesk'}).Count){throw 'Production local-only Reader unexpectedly woke Java or legacy server'}
  Assert-LegacyPreserved
  if($RequireState -and !(Test-Path -LiteralPath (Join-Path $data 'reading-native') -PathType Container)){throw 'Actual production native reading root absent'}
  if(@($actual|Where-Object {$_.Name -ieq 'msedgewebview2.exe'}).Count -lt 1){throw 'Actual bundled app WebView2 process missing'}
  return @($actual|ForEach-Object {@{pid=[int]$_.ProcessId;name=$_.Name}})
}
function Start-Actual {
  $l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $l.Start()
  try{$script:port=$l.LocalEndpoint.Port}finally{$l.Stop()}
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$script:port --remote-debugging-address=127.0.0.1"
  $launchTag=[Guid]::NewGuid().ToString('N')
  $stdout=Join-Path $workerTemp ('native-app-'+$launchTag+'.stdout.log')
  $stderr=Join-Path $workerTemp ('native-app-'+$launchTag+'.stderr.log')
  $nativeDiagnosticInputs.Add($stdout);$nativeDiagnosticInputs.Add($stderr)
  $p=Start-Process -FilePath $exe -WorkingDirectory $AppRoot -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $visible=Wait-ExactApp $exe $ExeSha256 0 90000
  if($p.Id -ne $visible.Id -or $p.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Actual portable app did not own expected window/session'}
  return $visible
}
# Independent authored PNGs; immutable originals authored for this test only.
$localFixturePath=Join-Path $workerTemp 'TSUGI Local UI Fixture.cbz'
if(Test-Path -LiteralPath $localFixturePath){throw 'Local CBZ fixture unexpectedly exists'}
$localPages=@(
  @{name='page0.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mOQrz+JFTGMSqAjAKe+hqF75ER1AAAAAElFTkSuQmCC';sha256='923d4220244931ea1fea8153388da174a11443262b99356e22995a36cfeaeaad'}
  @{name='page1.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mM4nWiMFTGMSqAjAF5vg6Hen3KYAAAAAElFTkSuQmCC';sha256='fe345739925a8ab4898bd3b08de93f303543bf4c0b8e9a16b36d84d5c7128957'}
  @{name='page2.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mPwWZuBFTGMSqAjAItvhGGyWIu+AAAAAElFTkSuQmCC';sha256='f5ebcb069af69b00079d6d0ca61debabce847d4092a70759c008cc73cfbf471e'}
)
$fs=[IO.File]::Open($localFixturePath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{
  $archive=[IO.Compression.ZipArchive]::new($fs,[IO.Compression.ZipArchiveMode]::Create,$true)
  try{
    foreach($page in $localPages){
      $bytes=[Convert]::FromBase64String($page.base64)
      if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant() -cne $page.sha256){throw 'Authored page digest changed'}
      $entry=$archive.CreateEntry([string]$page.name,[IO.Compression.CompressionLevel]::NoCompression)
      $entry.LastWriteTime=[DateTimeOffset]::new(2026,1,1,0,0,0,[TimeSpan]::Zero)
      $stream=$entry.Open()
      try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
    }
  }finally{$archive.Dispose()}
}finally{$fs.Dispose()}
$localArchiveSha=(Get-FileHash -LiteralPath $localFixturePath -Algorithm SHA256).Hash.ToLowerInvariant()
$localManifest=Join-Path $workerTemp 'local-reader-ui-fixture.json'
@{version=1;sourceId='0';title='TSUGI Local UI Fixture';chapter='Chapter 1';archive_sha256=$localArchiveSha;pages=@($localPages|ForEach-Object {@{width=8;height=12;sha256=$_.sha256}})}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $localManifest -Encoding utf8


function Invoke-ActualUi([string]$Mode,[string]$Output,[string]$Prior=''){
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe
  $psi.UseShellExecute=$false
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$script:port,$Mode,$localManifest,$Output)){ $psi.ArgumentList.Add($arg) }
  if($Prior){$psi.ArgumentList.Add($Prior)}
  $p=[Diagnostics.Process]::Start($psi)
  $out=$p.StandardOutput.ReadToEndAsync()
  $err=$p.StandardError.ReadToEndAsync()
  try{
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $hostObserved=$false
    $fileChosen=$false; $importConfirmed=$false
    $sampleAt=-1000
    while(!$p.WaitForExit(250)){
      if($Mode -ceq 'production-empty'){
        if([TsugiOwnedLocalDialog]::AnyVisible([uint32]$app.Id)){throw 'Unexpected native modal during disconnected status/update checks'}
        if($clock.ElapsedMilliseconds-$sampleAt -ge 1000){
          $null=Assert-NoLegacyRuntime $app
          Assert-NoNativeExternalTcp $app.Id
          $sampleAt=$clock.ElapsedMilliseconds
        }
      }
      if($Mode -ceq 'local'){
        if(!$fileChosen){$fileChosen=[TsugiOwnedLocalDialog]::Choose([uint32]$app.Id,$localFixturePath)}
        elseif(!$importConfirmed){$importConfirmed=[TsugiOwnedLocalDialog]::Confirm([uint32]$app.Id)}
      }
      if(!$hostObserved -and $Mode -cin @('first','resume','local','local-restart','registry','registry-restart','admission','admission-restart') -and (Test-Path -LiteralPath "$Output.page-ready" -PathType Leaf)){
        $actual=@(Assert-NoLegacyRuntime $app -RequireState)
        $expectedJava=if($Mode -ceq 'first'){1}else{0}
        if(@($actual|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count -ne $expectedJava){throw 'Actual chapter Java process count differs from online/offline contract'}
        $actual|ConvertTo-Json -Depth 10|Set-Content -LiteralPath "$Output.contained-host-token.json" -Encoding utf8
        [IO.File]::WriteAllText("$Output.host-verified",'verified')
        $hostObserved=$true
      }
      if($clock.ElapsedMilliseconds -gt 8*60*1000){throw 'Actual UI acceptance timed out'}
    }
    if($out.Wait(1000)){Write-Host $out.Result}
    if($p.ExitCode -ne 0){throw ('Actual UI failed: '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
    if($p.ExitCode -eq 0 -and $Mode -cin @('first','resume','local','local-restart','registry','registry-restart','admission','admission-restart') -and !$hostObserved){throw 'Actual chapter host lifecycle witness absent'}
    if($Mode -ceq 'local' -and (!$fileChosen -or !$importConfirmed)){throw 'Exact owned native picker and confirmation were not both witnessed'}
    if(!(Test-Path -LiteralPath $Output -PathType Leaf)){throw 'Actual UI witness file absent'}
    return Get-Content -LiteralPath $Output -Raw | ConvertFrom-Json
  }finally{$p.Dispose()}
}
try{
  $app=Start-Actual
  $homeReport=Invoke-ActualUi 'home-first' (Join-Path $Evidence 'home-first.json')
  $report.iterations+=@(@{phase='home';actual_ui=$homeReport;processes=@(Assert-NoLegacyRuntime $app)})
  $empty=Invoke-ActualUi 'production-empty' (Join-Path $Evidence 'empty.json')
  Assert-NoNativeExternalTcp $app.Id
  $report.iterations+=@(@{phase='empty-registry';actual_ui=$empty;processes=@(Assert-NoLegacyRuntime $app -RequireState);no_native_modal_or_external_tcp_in_passive_samples=$true})
  $localOutput=Join-Path $Evidence 'local.json'
  $local=Invoke-ActualUi 'local' $localOutput $localManifest
  Assert-Hash $localFixturePath $localArchiveSha
  $report.iterations+=@(@{phase='local-import-read';actual_ui=$local;processes=@(Assert-NoLegacyRuntime $app -RequireState);original_cbz_unchanged=$true})
  $localPid=$app.Id
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $app=Start-Actual
  if($app.Id -eq $localPid){throw 'Local archive resume did not reopen an independent app process'}
  $localResume=Invoke-ActualUi 'local-restart' (Join-Path $Evidence 'local-restart.json') $localOutput
  if($localResume.chapter_id -cne $local.chapter_id -or $localResume.phases.restarted_local.sha256 -cne $local.phases.local_partial.sha256){throw 'Local archive resume identity or decoded bytes changed'}
  Assert-Hash $localFixturePath $localArchiveSha
  $report.iterations+=@(@{phase='local-restarted';actual_ui=$localResume;processes=@(Assert-NoLegacyRuntime $app -RequireState);original_cbz_unchanged=$true})
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  Assert-LegacyPreserved
  $report.legacy_sentinel_sha256=$legacyHash
  $report.result='passed'
  Write-Host 'PASS actual ordinary production native Reader and local-only restart without Java or legacy data.'
}catch{
  $report.result='failed'
  $report.error=$_.Exception.Message
  throw
}finally{
  if($app -and !$app.HasExited){Close-ExactApp $app $exe}
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'actual-reader.json') -Encoding utf8
}
 -and [int]$Matches[3] -eq $AppPid){
      $remote=$Matches[1]
      if($remote -notmatch '^(127\.\d+\.\d+\.\d+|\[::1\]):\d+
$nativeDiagnosticInputs=[Collections.Generic.List[string]]::new()
$report=[ordered]@{result='pending';candidate_commit=$CandidateCommit;exe_sha256=$ExeSha256;renderer_source=$RendererSource;renderer_artifact=$RendererArtifact;renderer_archive_sha256=$RendererArchiveSha256;real_standard_account=$true;production_feature_route=$true;iterations=@()}
$app=$null
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TsugiContainedTokenWitness {
  const uint PROCESS_QUERY_LIMITED_INFORMATION=0x1000, TOKEN_QUERY=8;
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int info,IntPtr buffer,uint size,out uint needed);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid,uint n);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,[MarshalAs(UnmanagedType.Bool)]out bool result);
  public sealed class Proof {
    public bool AppContainer {get;set;}
    public int CapabilityCount {get;set;}
    public int IntegrityRid {get;set;}
    public bool InJob {get;set;}
  }
  static IntPtr Query(IntPtr token,int kind) {
    uint needed;
    GetTokenInformation(token,kind,IntPtr.Zero,0,out needed);
    if(needed==0||needed>1048576)throw new InvalidOperationException("Invalid bounded token information size");
    IntPtr result=Marshal.AllocHGlobal((int)needed);
    if(!GetTokenInformation(token,kind,result,needed,out needed)){Marshal.FreeHGlobal(result);throw new InvalidOperationException("Token information failed");}
    return result;
  }
  public static Proof Read(uint pid) {
    IntPtr process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,pid);
    if(process==IntPtr.Zero)throw new InvalidOperationException("Cannot query exact owned host process");
    try {
      IntPtr token;
      if(!OpenProcessToken(process,TOKEN_QUERY,out token))throw new InvalidOperationException("Cannot query exact owned host token");
      try {
        IntPtr app=IntPtr.Zero, caps=IntPtr.Zero, level=IntPtr.Zero;
        try {
          app=Query(token,29); caps=Query(token,30); level=Query(token,25);
          IntPtr sid=Marshal.ReadIntPtr(level);
          if(sid==IntPtr.Zero)throw new InvalidOperationException("Token integrity SID missing");
          IntPtr countPtr=GetSidSubAuthorityCount(sid);
          if(countPtr==IntPtr.Zero)throw new InvalidOperationException("Token integrity SID invalid");
          int count=Marshal.ReadByte(countPtr);
          if(count<1)throw new InvalidOperationException("Token integrity RID missing");
          IntPtr ridPtr=GetSidSubAuthority(sid,(uint)(count-1));
          if(ridPtr==IntPtr.Zero)throw new InvalidOperationException("Token integrity RID invalid");
          bool inJob;
          if(!IsProcessInJob(process,IntPtr.Zero,out inJob))throw new InvalidOperationException("Cannot query exact owned host Job");
          return new Proof{AppContainer=Marshal.ReadInt32(app)!=0,CapabilityCount=Marshal.ReadInt32(caps),IntegrityRid=Marshal.ReadInt32(ridPtr),InJob=inJob};
        } finally {if(app!=IntPtr.Zero)Marshal.FreeHGlobal(app);if(caps!=IntPtr.Zero)Marshal.FreeHGlobal(caps);if(level!=IntPtr.Zero)Marshal.FreeHGlobal(level);}
      } finally {CloseHandle(token);}
    } finally {CloseHandle(process);}
  }
}
public static class TsugiOwnedLocalDialog {
  delegate bool EnumProc(IntPtr hwnd,IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr root,EnumProc cb,IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd,System.Text.StringBuilder text,int max);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr hwnd,System.Text.StringBuilder text,int max);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr hwnd,int id);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr SendMessageTimeoutW(IntPtr h,uint msg,UIntPtr wp,IntPtr lp,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool PostMessageW(IntPtr h,uint msg,UIntPtr wp,IntPtr lp);
  static string Name(IntPtr hwnd,bool window) {
    var sb=new System.Text.StringBuilder(512);
    if(window)GetWindowTextW(hwnd,sb,sb.Capacity);else GetClassNameW(hwnd,sb,sb.Capacity);
    return sb.ToString();
  }
  static string ControlText(IntPtr hwnd) {
    IntPtr buffer=Marshal.AllocHGlobal(4096);
    try{
      UIntPtr result;
      if(SendMessageTimeoutW(hwnd,0x000D,(UIntPtr)2048,buffer,2,2000,out result)==IntPtr.Zero)return String.Empty;
      return Marshal.PtrToStringUni(buffer,Math.Min(2047,(int)result.ToUInt64()))??String.Empty;
    }finally{Marshal.FreeHGlobal(buffer);}
  }
  static bool Owns(IntPtr hwnd,uint expected){uint pid;return GetWindowThreadProcessId(hwnd,out pid)!=0&&pid==expected;}
  static IntPtr Find(uint expected,string title){
    var matches=new System.Collections.Generic.List<IntPtr>();
    EnumWindows((h,l)=>{if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="#32770"&&Name(h,true)==title)matches.Add(h);return true;},IntPtr.Zero);
    if(matches.Count>1)throw new InvalidOperationException("Multiple exact local dialogs");
    return matches.Count==1?matches[0]:IntPtr.Zero;
  }
  static void Click(IntPtr hwnd,uint expected,int id){
    var button=GetDlgItem(hwnd,id);
    if(button==IntPtr.Zero||!Owns(button,expected)||!IsWindowVisible(button)||Name(button,false)!="Button")throw new InvalidOperationException("Exact dialog button absent");
    if(!PostMessageW(button,0x00F5,UIntPtr.Zero,IntPtr.Zero))throw new InvalidOperationException("Exact dialog click failed");
  }
  public static bool Choose(uint expected,string file){
    var dialog=Find(expected,"Choose a local CBZ comic");if(dialog==IntPtr.Zero)return false;
    var edits=new System.Collections.Generic.List<IntPtr>();var filename=new System.Collections.Generic.List<IntPtr>();
    EnumChildWindows(dialog,(h,l)=>{
      if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Edit"){
        edits.Add(h);
        if(GetDlgCtrlID(h)==1152||GetDlgCtrlID(GetParent(h))==1148)filename.Add(h);
      }return true;
    },IntPtr.Zero);
    var candidates=filename.Count>0?filename:edits;
    if(candidates.Count!=1)throw new InvalidOperationException("No singular exact file-name edit in owned native picker");
    IntPtr ptr=Marshal.StringToHGlobalUni(file);
    try{UIntPtr result;if(SendMessageTimeoutW(candidates[0],0x000C,UIntPtr.Zero,ptr,2,2000,out result)==IntPtr.Zero)throw new InvalidOperationException("Native filename edit failed");}
    finally{Marshal.FreeHGlobal(ptr);}
    if(ControlText(candidates[0])!=file)throw new InvalidOperationException("Native selected filename mismatch");
    Click(dialog,expected,1);return true;
  }
  // This helper is called only from the isolated standard-account fixture
  // with the exact title/message independently pinned by the admitted
  // authored registry contract. Never accept a renderer-supplied message.
  static IntPtr FindVerifiedReview(uint expected,string title,string exactMessage){
    if(String.IsNullOrWhiteSpace(title)||title.Length>120||String.IsNullOrWhiteSpace(exactMessage)||exactMessage.Length>1500)
      throw new InvalidOperationException("Invalid bounded authored review contract");
    var dialog=Find(expected,title);if(dialog==IntPtr.Zero)return IntPtr.Zero;
    string normalized=exactMessage.Replace("\r\n","\n");
    int matches=0;
    EnumChildWindows(dialog,(h,l)=>{
      if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Static"&&ControlText(h).Replace("\r\n","\n")==normalized)matches++;
      return true;
    },IntPtr.Zero);
    if(matches!=1)throw new InvalidOperationException("The exact authored native extension review text differs");
    return dialog;
  }
  public static bool ReviewVisible(uint expected,string title,string exactMessage){
    return FindVerifiedReview(expected,title,exactMessage)!=IntPtr.Zero;
  }
  public static bool ReviewConsent(uint expected,string title,string exactMessage,bool approve){
    var dialog=FindVerifiedReview(expected,title,exactMessage);if(dialog==IntPtr.Zero)return false;
    Click(dialog,expected,approve?6:7);
    return true;
  }
  public static bool Confirm(uint expected){
    var dialog=Find(expected,"Tsugi local comic import");if(dialog==IntPtr.Zero)return false;
    string expectedText="Import TSUGI Local UI Fixture into your local Reader library? 3 reviewed pages will be copied into private storage. Your original CBZ will not be changed.";
    int matches=0;
    EnumChildWindows(dialog,(h,l)=>{if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Static"&&ControlText(h)==expectedText)matches++;return true;},IntPtr.Zero);
    if(matches!=1)throw new InvalidOperationException("Exact reviewed local import confirmation differs");
    Click(dialog,expected,6);return true;
  }
}


public static class TsugiGenerationFileWitness {
  [StructLayout(LayoutKind.Sequential)]
  struct FileInfo {
    public uint Attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME Creation,LastAccess,LastWrite;
    public uint VolumeSerial,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
  }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr CreateFileW(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool GetFileInformationByHandle(IntPtr handle,out FileInfo info);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static string FileIdentity(string path){
    // Query a previously hash-verified ordinary owned fixture executable,
    // never run it or follow a reparse point/alternate file name.
    IntPtr h=CreateFileW(path,0x80,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero);
    if(h==new IntPtr(-1))throw new InvalidOperationException("Cannot query exact protected generation file");
    try {
      FileInfo info;
      if(!GetFileInformationByHandle(h,out info)||(info.Attributes&0x400)!=0||info.Links!=1)
        throw new InvalidOperationException("Generation file identity not ordinary/singular");
      return info.VolumeSerial.ToString("x8")+":"+info.IndexHigh.ToString("x8")+info.IndexLow.ToString("x8");
    }finally{CloseHandle(h);}
  }
}

'@
function Assert-NoLegacyRuntime([Diagnostics.Process]$App,[switch]$RequireState) {
  $App.Refresh()
  if($App.HasExited){throw 'Exact Reader app disappeared'}
  $rows=@(Get-CimInstance Win32_Process -Filter "SessionId=$($App.SessionId)" -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate)
  $desc=[Collections.Generic.HashSet[int]]::new()
  $null=$desc.Add($App.Id)
  do {
    $changed=$false
    foreach($row in $rows) {
      if($desc.Contains([int]$row.ParentProcessId) -and $row.CreationDate -ge $App.StartTime.AddSeconds(-1) -and $desc.Add([int]$row.ProcessId)){$changed=$true}
    }
  }while($changed)
  $actual=@($rows|Where-Object {$desc.Contains([int]$_.ProcessId)})
  if(@($actual|Where-Object {$_.Name -match '^(?i:javaw?\.exe)$' -or $_.CommandLine -match '(?i)Suwayomi-Server\.jar|suwayomi\.tachidesk'}).Count){throw 'Production local-only Reader unexpectedly woke Java or legacy server'}
  if((Test-Path -LiteralPath (Join-Path $data 'reading')) -or (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'TSUGI/reading'))){throw 'Legacy reading root appeared'}
  if($RequireState -and !(Test-Path -LiteralPath (Join-Path $data 'reading-native') -PathType Container)){throw 'Actual production native reading root absent'}
  if(@($actual|Where-Object {$_.Name -ieq 'msedgewebview2.exe'}).Count -lt 1){throw 'Actual bundled app WebView2 process missing'}
  return @($actual|ForEach-Object {@{pid=[int]$_.ProcessId;name=$_.Name}})
}
function Start-Actual {
  $l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $l.Start()
  try{$script:port=$l.LocalEndpoint.Port}finally{$l.Stop()}
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$script:port --remote-debugging-address=127.0.0.1"
  $launchTag=[Guid]::NewGuid().ToString('N')
  $stdout=Join-Path $workerTemp ('native-app-'+$launchTag+'.stdout.log')
  $stderr=Join-Path $workerTemp ('native-app-'+$launchTag+'.stderr.log')
  $nativeDiagnosticInputs.Add($stdout);$nativeDiagnosticInputs.Add($stderr)
  $p=Start-Process -FilePath $exe -WorkingDirectory $AppRoot -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $visible=Wait-ExactApp $exe $ExeSha256 0 90000
  if($p.Id -ne $visible.Id -or $p.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Actual portable app did not own expected window/session'}
  return $visible
}
# Independent authored PNGs; immutable originals authored for this test only.
$localFixturePath=Join-Path $workerTemp 'TSUGI Local UI Fixture.cbz'
if(Test-Path -LiteralPath $localFixturePath){throw 'Local CBZ fixture unexpectedly exists'}
$localPages=@(
  @{name='page0.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mOQrz+JFTGMSqAjAKe+hqF75ER1AAAAAElFTkSuQmCC';sha256='923d4220244931ea1fea8153388da174a11443262b99356e22995a36cfeaeaad'}
  @{name='page1.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mM4nWiMFTGMSqAjAF5vg6Hen3KYAAAAAElFTkSuQmCC';sha256='fe345739925a8ab4898bd3b08de93f303543bf4c0b8e9a16b36d84d5c7128957'}
  @{name='page2.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mPwWZuBFTGMSqAjAItvhGGyWIu+AAAAAElFTkSuQmCC';sha256='f5ebcb069af69b00079d6d0ca61debabce847d4092a70759c008cc73cfbf471e'}
)
$fs=[IO.File]::Open($localFixturePath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{
  $archive=[IO.Compression.ZipArchive]::new($fs,[IO.Compression.ZipArchiveMode]::Create,$true)
  try{
    foreach($page in $localPages){
      $bytes=[Convert]::FromBase64String($page.base64)
      if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant() -cne $page.sha256){throw 'Authored page digest changed'}
      $entry=$archive.CreateEntry([string]$page.name,[IO.Compression.CompressionLevel]::NoCompression)
      $entry.LastWriteTime=[DateTimeOffset]::new(2026,1,1,0,0,0,[TimeSpan]::Zero)
      $stream=$entry.Open()
      try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
    }
  }finally{$archive.Dispose()}
}finally{$fs.Dispose()}
$localArchiveSha=(Get-FileHash -LiteralPath $localFixturePath -Algorithm SHA256).Hash.ToLowerInvariant()
$localManifest=Join-Path $workerTemp 'local-reader-ui-fixture.json'
@{version=1;sourceId='0';title='TSUGI Local UI Fixture';chapter='Chapter 1';archive_sha256=$localArchiveSha;pages=@($localPages|ForEach-Object {@{width=8;height=12;sha256=$_.sha256}})}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $localManifest -Encoding utf8


function Invoke-ActualUi([string]$Mode,[string]$Output,[string]$Prior=''){
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe
  $psi.UseShellExecute=$false
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$script:port,$Mode,$localManifest,$Output)){ $psi.ArgumentList.Add($arg) }
  if($Prior){$psi.ArgumentList.Add($Prior)}
  $p=[Diagnostics.Process]::Start($psi)
  $out=$p.StandardOutput.ReadToEndAsync()
  $err=$p.StandardError.ReadToEndAsync()
  try{
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $hostObserved=$false
    $fileChosen=$false; $importConfirmed=$false
    while(!$p.WaitForExit(250)){
      if($Mode -ceq 'local'){
        if(!$fileChosen){$fileChosen=[TsugiOwnedLocalDialog]::Choose([uint32]$app.Id,$localFixturePath)}
        elseif(!$importConfirmed){$importConfirmed=[TsugiOwnedLocalDialog]::Confirm([uint32]$app.Id)}
      }
      if(!$hostObserved -and $Mode -cin @('first','resume','local','local-restart','registry','registry-restart','admission','admission-restart') -and (Test-Path -LiteralPath "$Output.page-ready" -PathType Leaf)){
        $actual=@(Assert-NoLegacyRuntime $app -RequireState)
        $expectedJava=if($Mode -ceq 'first'){1}else{0}
        if(@($actual|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count -ne $expectedJava){throw 'Actual chapter Java process count differs from online/offline contract'}
        $actual|ConvertTo-Json -Depth 10|Set-Content -LiteralPath "$Output.contained-host-token.json" -Encoding utf8
        [IO.File]::WriteAllText("$Output.host-verified",'verified')
        $hostObserved=$true
      }
      if($clock.ElapsedMilliseconds -gt 8*60*1000){throw 'Actual UI acceptance timed out'}
    }
    if($out.Wait(1000)){Write-Host $out.Result}
    if($p.ExitCode -ne 0){throw ('Actual UI failed: '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
    if($p.ExitCode -eq 0 -and $Mode -cin @('first','resume','local','local-restart','registry','registry-restart','admission','admission-restart') -and !$hostObserved){throw 'Actual chapter host lifecycle witness absent'}
    if($Mode -ceq 'local' -and (!$fileChosen -or !$importConfirmed)){throw 'Exact owned native picker and confirmation were not both witnessed'}
    if(!(Test-Path -LiteralPath $Output -PathType Leaf)){throw 'Actual UI witness file absent'}
    return Get-Content -LiteralPath $Output -Raw | ConvertFrom-Json
  }finally{$p.Dispose()}
}
try{
  $app=Start-Actual
  $homeReport=Invoke-ActualUi 'home-first' (Join-Path $Evidence 'home-first.json')
  $report.iterations+=@(@{phase='home';actual_ui=$homeReport;processes=@(Assert-NoLegacyRuntime $app)})
  $empty=Invoke-ActualUi 'production-empty' (Join-Path $Evidence 'empty.json')
  $report.iterations+=@(@{phase='empty-registry';actual_ui=$empty;processes=@(Assert-NoLegacyRuntime $app -RequireState)})
  $localOutput=Join-Path $Evidence 'local.json'
  $local=Invoke-ActualUi 'local' $localOutput $localManifest
  Assert-Hash $localFixturePath $localArchiveSha
  $report.iterations+=@(@{phase='local-import-read';actual_ui=$local;processes=@(Assert-NoLegacyRuntime $app -RequireState);original_cbz_unchanged=$true})
  $localPid=$app.Id
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $app=Start-Actual
  if($app.Id -eq $localPid){throw 'Local archive resume did not reopen an independent app process'}
  $localResume=Invoke-ActualUi 'local-restart' (Join-Path $Evidence 'local-restart.json') $localOutput
  if($localResume.chapter_id -cne $local.chapter_id -or $localResume.phases.restarted_local.sha256 -cne $local.phases.local_partial.sha256){throw 'Local archive resume identity or decoded bytes changed'}
  Assert-Hash $localFixturePath $localArchiveSha
  $report.iterations+=@(@{phase='local-restarted';actual_ui=$localResume;processes=@(Assert-NoLegacyRuntime $app -RequireState);original_cbz_unchanged=$true})
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $report.result='passed'
  Write-Host 'PASS actual ordinary production native Reader and local-only restart without Java or legacy data.'
}catch{
  $report.result='failed'
  $report.error=$_.Exception.Message
  throw
}finally{
  if($app -and !$app.HasExited){Close-ExactApp $app $exe}
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'actual-reader.json') -Encoding utf8
}
){throw 'Unexpected native non-loopback TCP during disconnected Reader UI checks'}
    }
  }
}

$nativeDiagnosticInputs=[Collections.Generic.List[string]]::new()
$report=[ordered]@{result='pending';candidate_commit=$CandidateCommit;exe_sha256=$ExeSha256;renderer_source=$RendererSource;renderer_artifact=$RendererArtifact;renderer_archive_sha256=$RendererArchiveSha256;real_standard_account=$true;production_feature_route=$true;iterations=@()}
$app=$null
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TsugiContainedTokenWitness {
  const uint PROCESS_QUERY_LIMITED_INFORMATION=0x1000, TOKEN_QUERY=8;
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int info,IntPtr buffer,uint size,out uint needed);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid,uint n);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,[MarshalAs(UnmanagedType.Bool)]out bool result);
  public sealed class Proof {
    public bool AppContainer {get;set;}
    public int CapabilityCount {get;set;}
    public int IntegrityRid {get;set;}
    public bool InJob {get;set;}
  }
  static IntPtr Query(IntPtr token,int kind) {
    uint needed;
    GetTokenInformation(token,kind,IntPtr.Zero,0,out needed);
    if(needed==0||needed>1048576)throw new InvalidOperationException("Invalid bounded token information size");
    IntPtr result=Marshal.AllocHGlobal((int)needed);
    if(!GetTokenInformation(token,kind,result,needed,out needed)){Marshal.FreeHGlobal(result);throw new InvalidOperationException("Token information failed");}
    return result;
  }
  public static Proof Read(uint pid) {
    IntPtr process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,pid);
    if(process==IntPtr.Zero)throw new InvalidOperationException("Cannot query exact owned host process");
    try {
      IntPtr token;
      if(!OpenProcessToken(process,TOKEN_QUERY,out token))throw new InvalidOperationException("Cannot query exact owned host token");
      try {
        IntPtr app=IntPtr.Zero, caps=IntPtr.Zero, level=IntPtr.Zero;
        try {
          app=Query(token,29); caps=Query(token,30); level=Query(token,25);
          IntPtr sid=Marshal.ReadIntPtr(level);
          if(sid==IntPtr.Zero)throw new InvalidOperationException("Token integrity SID missing");
          IntPtr countPtr=GetSidSubAuthorityCount(sid);
          if(countPtr==IntPtr.Zero)throw new InvalidOperationException("Token integrity SID invalid");
          int count=Marshal.ReadByte(countPtr);
          if(count<1)throw new InvalidOperationException("Token integrity RID missing");
          IntPtr ridPtr=GetSidSubAuthority(sid,(uint)(count-1));
          if(ridPtr==IntPtr.Zero)throw new InvalidOperationException("Token integrity RID invalid");
          bool inJob;
          if(!IsProcessInJob(process,IntPtr.Zero,out inJob))throw new InvalidOperationException("Cannot query exact owned host Job");
          return new Proof{AppContainer=Marshal.ReadInt32(app)!=0,CapabilityCount=Marshal.ReadInt32(caps),IntegrityRid=Marshal.ReadInt32(ridPtr),InJob=inJob};
        } finally {if(app!=IntPtr.Zero)Marshal.FreeHGlobal(app);if(caps!=IntPtr.Zero)Marshal.FreeHGlobal(caps);if(level!=IntPtr.Zero)Marshal.FreeHGlobal(level);}
      } finally {CloseHandle(token);}
    } finally {CloseHandle(process);}
  }
}
public static class TsugiOwnedLocalDialog {
  delegate bool EnumProc(IntPtr hwnd,IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr root,EnumProc cb,IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd,System.Text.StringBuilder text,int max);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr hwnd,System.Text.StringBuilder text,int max);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr hwnd,int id);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr SendMessageTimeoutW(IntPtr h,uint msg,UIntPtr wp,IntPtr lp,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool PostMessageW(IntPtr h,uint msg,UIntPtr wp,IntPtr lp);
  static string Name(IntPtr hwnd,bool window) {
    var sb=new System.Text.StringBuilder(512);
    if(window)GetWindowTextW(hwnd,sb,sb.Capacity);else GetClassNameW(hwnd,sb,sb.Capacity);
    return sb.ToString();
  }
  static string ControlText(IntPtr hwnd) {
    IntPtr buffer=Marshal.AllocHGlobal(4096);
    try{
      UIntPtr result;
      if(SendMessageTimeoutW(hwnd,0x000D,(UIntPtr)2048,buffer,2,2000,out result)==IntPtr.Zero)return String.Empty;
      return Marshal.PtrToStringUni(buffer,Math.Min(2047,(int)result.ToUInt64()))??String.Empty;
    }finally{Marshal.FreeHGlobal(buffer);}
  }
  static bool Owns(IntPtr hwnd,uint expected){uint pid;return GetWindowThreadProcessId(hwnd,out pid)!=0&&pid==expected;}
  static IntPtr Find(uint expected,string title){
    var matches=new System.Collections.Generic.List<IntPtr>();
    EnumWindows((h,l)=>{if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="#32770"&&Name(h,true)==title)matches.Add(h);return true;},IntPtr.Zero);
    if(matches.Count>1)throw new InvalidOperationException("Multiple exact local dialogs");
    return matches.Count==1?matches[0]:IntPtr.Zero;
  }
  static void Click(IntPtr hwnd,uint expected,int id){
    var button=GetDlgItem(hwnd,id);
    if(button==IntPtr.Zero||!Owns(button,expected)||!IsWindowVisible(button)||Name(button,false)!="Button")throw new InvalidOperationException("Exact dialog button absent");
    if(!PostMessageW(button,0x00F5,UIntPtr.Zero,IntPtr.Zero))throw new InvalidOperationException("Exact dialog click failed");
  }
  public static bool Choose(uint expected,string file){
    var dialog=Find(expected,"Choose a local CBZ comic");if(dialog==IntPtr.Zero)return false;
    var edits=new System.Collections.Generic.List<IntPtr>();var filename=new System.Collections.Generic.List<IntPtr>();
    EnumChildWindows(dialog,(h,l)=>{
      if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Edit"){
        edits.Add(h);
        if(GetDlgCtrlID(h)==1152||GetDlgCtrlID(GetParent(h))==1148)filename.Add(h);
      }return true;
    },IntPtr.Zero);
    var candidates=filename.Count>0?filename:edits;
    if(candidates.Count!=1)throw new InvalidOperationException("No singular exact file-name edit in owned native picker");
    IntPtr ptr=Marshal.StringToHGlobalUni(file);
    try{UIntPtr result;if(SendMessageTimeoutW(candidates[0],0x000C,UIntPtr.Zero,ptr,2,2000,out result)==IntPtr.Zero)throw new InvalidOperationException("Native filename edit failed");}
    finally{Marshal.FreeHGlobal(ptr);}
    if(ControlText(candidates[0])!=file)throw new InvalidOperationException("Native selected filename mismatch");
    Click(dialog,expected,1);return true;
  }
  // This helper is called only from the isolated standard-account fixture
  // with the exact title/message independently pinned by the admitted
  // authored registry contract. Never accept a renderer-supplied message.
  static IntPtr FindVerifiedReview(uint expected,string title,string exactMessage){
    if(String.IsNullOrWhiteSpace(title)||title.Length>120||String.IsNullOrWhiteSpace(exactMessage)||exactMessage.Length>1500)
      throw new InvalidOperationException("Invalid bounded authored review contract");
    var dialog=Find(expected,title);if(dialog==IntPtr.Zero)return IntPtr.Zero;
    string normalized=exactMessage.Replace("\r\n","\n");
    int matches=0;
    EnumChildWindows(dialog,(h,l)=>{
      if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Static"&&ControlText(h).Replace("\r\n","\n")==normalized)matches++;
      return true;
    },IntPtr.Zero);
    if(matches!=1)throw new InvalidOperationException("The exact authored native extension review text differs");
    return dialog;
  }
  public static bool ReviewVisible(uint expected,string title,string exactMessage){
    return FindVerifiedReview(expected,title,exactMessage)!=IntPtr.Zero;
  }
  public static bool ReviewConsent(uint expected,string title,string exactMessage,bool approve){
    var dialog=FindVerifiedReview(expected,title,exactMessage);if(dialog==IntPtr.Zero)return false;
    Click(dialog,expected,approve?6:7);
    return true;
  }
  public static bool Confirm(uint expected){
    var dialog=Find(expected,"Tsugi local comic import");if(dialog==IntPtr.Zero)return false;
    string expectedText="Import TSUGI Local UI Fixture into your local Reader library? 3 reviewed pages will be copied into private storage. Your original CBZ will not be changed.";
    int matches=0;
    EnumChildWindows(dialog,(h,l)=>{if(Owns(h,expected)&&IsWindowVisible(h)&&Name(h,false)=="Static"&&ControlText(h)==expectedText)matches++;return true;},IntPtr.Zero);
    if(matches!=1)throw new InvalidOperationException("Exact reviewed local import confirmation differs");
    Click(dialog,expected,6);return true;
  }
}


public static class TsugiGenerationFileWitness {
  [StructLayout(LayoutKind.Sequential)]
  struct FileInfo {
    public uint Attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME Creation,LastAccess,LastWrite;
    public uint VolumeSerial,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
  }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr CreateFileW(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
  [DllImport("kernel32.dll",SetLastError=true)]
  static extern bool GetFileInformationByHandle(IntPtr handle,out FileInfo info);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static string FileIdentity(string path){
    // Query a previously hash-verified ordinary owned fixture executable,
    // never run it or follow a reparse point/alternate file name.
    IntPtr h=CreateFileW(path,0x80,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero);
    if(h==new IntPtr(-1))throw new InvalidOperationException("Cannot query exact protected generation file");
    try {
      FileInfo info;
      if(!GetFileInformationByHandle(h,out info)||(info.Attributes&0x400)!=0||info.Links!=1)
        throw new InvalidOperationException("Generation file identity not ordinary/singular");
      return info.VolumeSerial.ToString("x8")+":"+info.IndexHigh.ToString("x8")+info.IndexLow.ToString("x8");
    }finally{CloseHandle(h);}
  }
}

'@
function Assert-NoLegacyRuntime([Diagnostics.Process]$App,[switch]$RequireState) {
  $App.Refresh()
  if($App.HasExited){throw 'Exact Reader app disappeared'}
  $rows=@(Get-CimInstance Win32_Process -Filter "SessionId=$($App.SessionId)" -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate)
  $desc=[Collections.Generic.HashSet[int]]::new()
  $null=$desc.Add($App.Id)
  do {
    $changed=$false
    foreach($row in $rows) {
      if($desc.Contains([int]$row.ParentProcessId) -and $row.CreationDate -ge $App.StartTime.AddSeconds(-1) -and $desc.Add([int]$row.ProcessId)){$changed=$true}
    }
  }while($changed)
  $actual=@($rows|Where-Object {$desc.Contains([int]$_.ProcessId)})
  if(@($actual|Where-Object {$_.Name -match '^(?i:javaw?\.exe)$' -or $_.CommandLine -match '(?i)Suwayomi-Server\.jar|suwayomi\.tachidesk'}).Count){throw 'Production local-only Reader unexpectedly woke Java or legacy server'}
  if((Test-Path -LiteralPath (Join-Path $data 'reading')) -or (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'TSUGI/reading'))){throw 'Legacy reading root appeared'}
  if($RequireState -and !(Test-Path -LiteralPath (Join-Path $data 'reading-native') -PathType Container)){throw 'Actual production native reading root absent'}
  if(@($actual|Where-Object {$_.Name -ieq 'msedgewebview2.exe'}).Count -lt 1){throw 'Actual bundled app WebView2 process missing'}
  return @($actual|ForEach-Object {@{pid=[int]$_.ProcessId;name=$_.Name}})
}
function Start-Actual {
  $l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $l.Start()
  try{$script:port=$l.LocalEndpoint.Port}finally{$l.Stop()}
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$script:port --remote-debugging-address=127.0.0.1"
  $launchTag=[Guid]::NewGuid().ToString('N')
  $stdout=Join-Path $workerTemp ('native-app-'+$launchTag+'.stdout.log')
  $stderr=Join-Path $workerTemp ('native-app-'+$launchTag+'.stderr.log')
  $nativeDiagnosticInputs.Add($stdout);$nativeDiagnosticInputs.Add($stderr)
  $p=Start-Process -FilePath $exe -WorkingDirectory $AppRoot -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $visible=Wait-ExactApp $exe $ExeSha256 0 90000
  if($p.Id -ne $visible.Id -or $p.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'Actual portable app did not own expected window/session'}
  return $visible
}
# Independent authored PNGs; immutable originals authored for this test only.
$localFixturePath=Join-Path $workerTemp 'TSUGI Local UI Fixture.cbz'
if(Test-Path -LiteralPath $localFixturePath){throw 'Local CBZ fixture unexpectedly exists'}
$localPages=@(
  @{name='page0.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mOQrz+JFTGMSqAjAKe+hqF75ER1AAAAAElFTkSuQmCC';sha256='923d4220244931ea1fea8153388da174a11443262b99356e22995a36cfeaeaad'}
  @{name='page1.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mM4nWiMFTGMSqAjAF5vg6Hen3KYAAAAAElFTkSuQmCC';sha256='fe345739925a8ab4898bd3b08de93f303543bf4c0b8e9a16b36d84d5c7128957'}
  @{name='page2.png';base64='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR42mPwWZuBFTGMSqAjAItvhGGyWIu+AAAAAElFTkSuQmCC';sha256='f5ebcb069af69b00079d6d0ca61debabce847d4092a70759c008cc73cfbf471e'}
)
$fs=[IO.File]::Open($localFixturePath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{
  $archive=[IO.Compression.ZipArchive]::new($fs,[IO.Compression.ZipArchiveMode]::Create,$true)
  try{
    foreach($page in $localPages){
      $bytes=[Convert]::FromBase64String($page.base64)
      if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant() -cne $page.sha256){throw 'Authored page digest changed'}
      $entry=$archive.CreateEntry([string]$page.name,[IO.Compression.CompressionLevel]::NoCompression)
      $entry.LastWriteTime=[DateTimeOffset]::new(2026,1,1,0,0,0,[TimeSpan]::Zero)
      $stream=$entry.Open()
      try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
    }
  }finally{$archive.Dispose()}
}finally{$fs.Dispose()}
$localArchiveSha=(Get-FileHash -LiteralPath $localFixturePath -Algorithm SHA256).Hash.ToLowerInvariant()
$localManifest=Join-Path $workerTemp 'local-reader-ui-fixture.json'
@{version=1;sourceId='0';title='TSUGI Local UI Fixture';chapter='Chapter 1';archive_sha256=$localArchiveSha;pages=@($localPages|ForEach-Object {@{width=8;height=12;sha256=$_.sha256}})}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $localManifest -Encoding utf8


function Invoke-ActualUi([string]$Mode,[string]$Output,[string]$Prior=''){
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe
  $psi.UseShellExecute=$false
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$script:port,$Mode,$localManifest,$Output)){ $psi.ArgumentList.Add($arg) }
  if($Prior){$psi.ArgumentList.Add($Prior)}
  $p=[Diagnostics.Process]::Start($psi)
  $out=$p.StandardOutput.ReadToEndAsync()
  $err=$p.StandardError.ReadToEndAsync()
  try{
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $hostObserved=$false
    $fileChosen=$false; $importConfirmed=$false
    while(!$p.WaitForExit(250)){
      if($Mode -ceq 'local'){
        if(!$fileChosen){$fileChosen=[TsugiOwnedLocalDialog]::Choose([uint32]$app.Id,$localFixturePath)}
        elseif(!$importConfirmed){$importConfirmed=[TsugiOwnedLocalDialog]::Confirm([uint32]$app.Id)}
      }
      if(!$hostObserved -and $Mode -cin @('first','resume','local','local-restart','registry','registry-restart','admission','admission-restart') -and (Test-Path -LiteralPath "$Output.page-ready" -PathType Leaf)){
        $actual=@(Assert-NoLegacyRuntime $app -RequireState)
        $expectedJava=if($Mode -ceq 'first'){1}else{0}
        if(@($actual|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count -ne $expectedJava){throw 'Actual chapter Java process count differs from online/offline contract'}
        $actual|ConvertTo-Json -Depth 10|Set-Content -LiteralPath "$Output.contained-host-token.json" -Encoding utf8
        [IO.File]::WriteAllText("$Output.host-verified",'verified')
        $hostObserved=$true
      }
      if($clock.ElapsedMilliseconds -gt 8*60*1000){throw 'Actual UI acceptance timed out'}
    }
    if($out.Wait(1000)){Write-Host $out.Result}
    if($p.ExitCode -ne 0){throw ('Actual UI failed: '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
    if($p.ExitCode -eq 0 -and $Mode -cin @('first','resume','local','local-restart','registry','registry-restart','admission','admission-restart') -and !$hostObserved){throw 'Actual chapter host lifecycle witness absent'}
    if($Mode -ceq 'local' -and (!$fileChosen -or !$importConfirmed)){throw 'Exact owned native picker and confirmation were not both witnessed'}
    if(!(Test-Path -LiteralPath $Output -PathType Leaf)){throw 'Actual UI witness file absent'}
    return Get-Content -LiteralPath $Output -Raw | ConvertFrom-Json
  }finally{$p.Dispose()}
}
try{
  $app=Start-Actual
  $homeReport=Invoke-ActualUi 'home-first' (Join-Path $Evidence 'home-first.json')
  $report.iterations+=@(@{phase='home';actual_ui=$homeReport;processes=@(Assert-NoLegacyRuntime $app)})
  $empty=Invoke-ActualUi 'production-empty' (Join-Path $Evidence 'empty.json')
  $report.iterations+=@(@{phase='empty-registry';actual_ui=$empty;processes=@(Assert-NoLegacyRuntime $app -RequireState)})
  $localOutput=Join-Path $Evidence 'local.json'
  $local=Invoke-ActualUi 'local' $localOutput $localManifest
  Assert-Hash $localFixturePath $localArchiveSha
  $report.iterations+=@(@{phase='local-import-read';actual_ui=$local;processes=@(Assert-NoLegacyRuntime $app -RequireState);original_cbz_unchanged=$true})
  $localPid=$app.Id
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $app=Start-Actual
  if($app.Id -eq $localPid){throw 'Local archive resume did not reopen an independent app process'}
  $localResume=Invoke-ActualUi 'local-restart' (Join-Path $Evidence 'local-restart.json') $localOutput
  if($localResume.chapter_id -cne $local.chapter_id -or $localResume.phases.restarted_local.sha256 -cne $local.phases.local_partial.sha256){throw 'Local archive resume identity or decoded bytes changed'}
  Assert-Hash $localFixturePath $localArchiveSha
  $report.iterations+=@(@{phase='local-restarted';actual_ui=$localResume;processes=@(Assert-NoLegacyRuntime $app -RequireState);original_cbz_unchanged=$true})
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $report.result='passed'
  Write-Host 'PASS actual ordinary production native Reader and local-only restart without Java or legacy data.'
}catch{
  $report.result='failed'
  $report.error=$_.Exception.Message
  throw
}finally{
  if($app -and !$app.HasExited){Close-ExactApp $app $exe}
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'actual-reader.json') -Encoding utf8
}
