# Actual Windows native Reader entry point acceptance. Run only inside the
# already-established, disposable standard-account worker. No registry/profile
# migration, fixture activation or production installer occurs here.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$AppRoot,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ExeSha256,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$CandidateCommit,
  [Parameter(Mandatory)][string]$FixtureManifest,
  [Parameter(Mandatory)][string]$HostBundle,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$HostManifestSha256,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$FixtureSha256,
  [Parameter(Mandatory)][string]$NodeExe,
  [Parameter(Mandatory)][string]$Evidence,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$RendererSource,
  [Parameter(Mandatory)][long]$RendererArtifact,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$RendererArchiveSha256,
  [Parameter(Mandatory)][ValidateSet('ephemeral','persistent')][string]$HostStageMode,
  [Parameter(Mandatory)][string]$ConsentContract,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ConsentContractSha256,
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
$FixtureManifest=Under $FixtureManifest $lab
$HostBundle=Under $HostBundle $lab
$hostManifest=Join-Path $HostBundle 'manifest.json'
if(!(Test-Path -LiteralPath $hostManifest -PathType Leaf)){throw 'Real host manifest absent'}
$NodeExe=Under $NodeExe $lab
$CommonScript=Under $CommonScript $lab
$ConsentContract=Under $ConsentContract $lab
$Evidence=Under $Evidence $lab
$exe=Join-Path $AppRoot 'Tsugi.exe'
if((Get-Item -LiteralPath $exe).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link in exact fixture executable'}
if((Get-FileHash -LiteralPath $CommonScript -Algorithm SHA256).Hash.ToLowerInvariant() -cne $CommonSha256){throw 'Wrong pinned previously proven process utility'}
. $CommonScript
Assert-Hash $exe $ExeSha256
Assert-Hash $FixtureManifest $FixtureSha256
Assert-Hash $ConsentContract $ConsentContractSha256
$consent=Get-Content -LiteralPath $ConsentContract -Raw|ConvertFrom-Json
if($consent.schema -ne 1 -or $consent.fixtureOnly -ne $true -or $consent.packageName -cne 'eu.kanade.tachiyomi.extension.en.tsugilab' -or $consent.versionCode -ne 106001 -or $consent.versionName -cne '1.6.1' -or $consent.jarSha256 -cne 'd9574e745662eb3fa464db345bdc37ce4f67f7ca3de6c6d4c853ffc1158868ea' -or $consent.jarBytes -ne 9467 -or $consent.signerSha256 -cne '81accee7474871db64c9beac7e5c6f82ba0f223e90c32a6a97f1b796db35150e' -or $consent.hostManifestSha256 -cne $HostManifestSha256 -or $consent.repositoryMode -cne 'explicit-add' -or $consent.repositoryIndex -cne 'https://fixture.invalid/index.pb'){throw 'Wrong exact authored consent fixture contract'}
if(($consent.sourceIds -join ',') -cne '-922337203685477000,0,922337203685477000'){throw 'Wrong approved native source identity scope'}
if(!$consent.admissionConfirmation.title -or !$consent.admissionConfirmation.message -or !$consent.admissionConfirmation.message.Contains($consent.packageName)){throw 'Missing exact authored native consent text'}
$consentSteps=@()
if($consent.repositoryMode -ceq 'explicit-add' -and $null -ne $consent.repositoryConfirmation){
  $consentSteps+=@(@{id='register';approve=$true;title=[string]$consent.repositoryConfirmation.title;message=[string]$consent.repositoryConfirmation.message})
}
$consentSteps+=@(
  @{id='decline';approve=$false;title=[string]$consent.admissionConfirmation.title;message=[string]$consent.admissionConfirmation.message}
  @{id='accept';approve=$true;title=[string]$consent.admissionConfirmation.title;message=[string]$consent.admissionConfirmation.message}
)
Assert-Hash $hostManifest $HostManifestSha256
$hostManifestDocument=Get-Content -LiteralPath $hostManifest -Raw | ConvertFrom-Json
# Independently derive the full 256-bit lowercase base32 generation key.
# No prefix truncation or case-normalized path aliases are accepted.
function ManifestBase32([string]$Digest){
  $alphabet='abcdefghijklmnopqrstuvwxyz234567'
  $bytes=[Convert]::FromHexString($Digest)
  if($bytes.Length -ne 32){throw 'Wrong immutable manifest digest length'}
  $buffer=0;$bits=0;$name=[Text.StringBuilder]::new()
  foreach($value in $bytes){
    $buffer=($buffer -shl 8) -bor [int]$value;$bits+=8
    while($bits -ge 5){$bits-=5;$null=$name.Append($alphabet[($buffer -shr $bits) -band 31]);$buffer=$buffer -band ((1 -shl $bits)-1)}
  }
  if($bits){$null=$name.Append($alphabet[($buffer -shl (5-$bits)) -band 31])}
  $key=$name.ToString()
  if($key -cnotmatch '^[a-z2-7]{52}$'){throw 'Generation key changed'}
  return $key
}
$hostGenerationKey=ManifestBase32 $HostManifestSha256
$expectedStageRelative=if($HostStageMode -ceq 'persistent'){"g-$hostGenerationKey/jre/bin/java.exe"}else{$null}
$generationFileId=$null
$javaAsset=@($hostManifestDocument.files|Where-Object {$_.path -ceq 'jre/bin/java.exe'})
if($javaAsset.Count -ne 1 -or $javaAsset[0].sha256 -cnotmatch '^[0-9a-f]{64}$'){throw 'Exact staged Java identity absent from signed fixture manifest'}
$javaSha=[string]$javaAsset[0].sha256
Assert-Hash (Join-Path $HostBundle 'jre/bin/java.exe') $javaSha
if(!(Test-Path -LiteralPath (Join-Path $AppRoot 'web/index.html') -PathType Leaf)){throw 'Actual bundled renderer missing'}
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
if(@(Get-Process -Name Tsugi -ErrorAction SilentlyContinue|Where-Object {$_.Path -and (Same-Path $_.Path $exe)}).Count){throw 'Fixture app already running'}
$data=Join-Path $workerTemp ('TSUGI-native-reader-fixture-'+[Guid]::NewGuid().ToString('N'))
if(Test-Path -LiteralPath $data){throw 'Private Reader profile already exists'}
New-Item -ItemType Directory -Path $data | Out-Null
[IO.File]::WriteAllText((Join-Path $data '.tsugi-native-reader-fixture'),"TSUGI NATIVE READER AUTHORED CALLBACK 1`n",[Text.UTF8Encoding]::new($false))
$env:TSUGI_NATIVE_READER_FIXTURE_PROFILE=$data
$env:TSUGI_NATIVE_READER_FIXTURE_BUNDLE=$HostBundle
$nativeDiagnosticInputs=[Collections.Generic.List[string]]::new()
$report=[ordered]@{result='pending';candidate_commit=$CandidateCommit;host_stage_mode=$HostStageMode;host_generation_key=$hostGenerationKey;consent_contract_sha256=$ConsentContractSha256;exe_sha256=$ExeSha256;renderer_source=$RendererSource;renderer_artifact=$RendererArtifact;renderer_archive_sha256=$RendererArchiveSha256;fixture_sha256=$FixtureSha256;host_manifest_sha256=$HostManifestSha256;real_standard_account=$true;iterations=@()}
$app=$null
$originalDebug=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
# Independent standard-user process token witness. Query only the exact
# descendant recorded by the app process tree, never arbitrary host processes.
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
  # The replacement may run a bounded Java extension host. Only the original
  # Suwayomi-server process/database is prohibited, not every JVM.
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
  $javaWitness=@{}
  foreach($java in @($actual|Where-Object {$_.Name -match '^(?i:javaw?\.exe)$'})){
    if(!$java.ExecutablePath){throw 'Exact contained host executable path unavailable'}
    $hostRoot=Join-Path $data $(if($HostStageMode -ceq 'persistent'){'reader-host'}else{'native-reader-host-fixtures'})
    $relative=[IO.Path]::GetRelativePath($hostRoot,[IO.Path]::GetFullPath($java.ExecutablePath)).Replace('\','/')
    if($HostStageMode -ceq 'persistent'){
      if($relative -cne $expectedStageRelative){throw 'Unexpected native-owned immutable generation executable'}
    }elseif($relative -cnotmatch '^stage-[0-9a-f]{32}/jre/bin/java\.exe$'){throw 'Unexpected native-owned stage/executable'}
    $stageExe=Join-Path $hostRoot $relative
    foreach($part in @((Join-Path $hostRoot ($relative.Split('/')[0])),(Split-Path -Parent $stageExe),$stageExe)){
      if((Get-Item -LiteralPath $part).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Contained host stage has unexpected reparse point'}
    }
    Assert-Hash $stageExe $javaSha
    $token=[TsugiContainedTokenWitness]::Read([uint32]$java.ProcessId)
    if(!$token.AppContainer -or $token.CapabilityCount -ne 0 -or $token.IntegrityRid -ne 4096 -or !$token.InJob){throw 'Actual contained host token/Job does not meet the exact low zero-capability AppContainer contract'}
    $javaWitness[[int]$java.ProcessId]=@{stage=$relative;sha256=$javaSha;app_container=$token.AppContainer;capabilities=$token.CapabilityCount;integrity_rid=$token.IntegrityRid;in_job=$token.InJob}
  }
  if(@($actual|Where-Object {$_.CommandLine -match '(?i)Suwayomi-Server\.jar|suwayomi\.tachidesk'}).Count){throw 'Legacy heavy Reader server started'}
  if((Test-Path -LiteralPath (Join-Path $data 'reading/database.mv.db')) -or (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'TSUGI/reading/database.mv.db'))){throw 'Legacy heavy database appeared in fresh native Reader profile'}
  if($RequireState -and !(Test-Path -LiteralPath (Join-Path $data 'native-reader-authored-admission-v1') -PathType Container)){throw 'Actual native profile state absent'}
  if(@($actual|Where-Object {$_.Name -ieq 'msedgewebview2.exe'}).Count -lt 1){throw 'Actual bundled app WebView2 process missing'}
  return @($actual|ForEach-Object { $row=@{pid=[int]$_.ProcessId;name=$_.Name}; if($javaWitness.ContainsKey($row.pid)){$row.host=$javaWitness[$row.pid]};$row })
}
function Assert-ProtectedGeneration {
  if($HostStageMode -cne 'persistent'){return}
  $root=Join-Path $data 'reader-host'
  $generation='g-'+$hostGenerationKey
  if(!(Test-Path -LiteralPath $root -PathType Container)){throw 'Actual persistent host root absent'}
  if((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Persistent host root reparse point'}
  $dirs=@(Get-ChildItem -LiteralPath $root -Directory -Force)
  $generations=@($dirs|Where-Object {$_.Name -cmatch '^g-[a-z2-7]{52}$'})
  if($generations.Count -ne 1 -or $generations[0].Name -cne $generation -or @($dirs|Where-Object {$_.Name -like 'p-*'}).Count){throw 'Persistent stage generation duplicated or pending'}
  $exe=Join-Path $root $expectedStageRelative
  foreach($part in @((Join-Path $root $generation),(Split-Path -Parent $exe),$exe)){
    if((Get-Item -LiteralPath $part).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Persistent generation unexpected link'}
  }
  Assert-Hash $exe $javaSha
  $identity=[TsugiGenerationFileWitness]::FileIdentity($exe)
  if($script:generationFileId -and $script:generationFileId -cne $identity){throw 'Persistent generation was replaced/copied across actual app restart'}
  $script:generationFileId=$identity
  return @{key=$hostGenerationKey;file_identity=$identity;java_sha256=$javaSha;generation_count=$generations.Count}
}
function Assert-HomeLocal([Diagnostics.Process]$App) {
  $tree=@()
  # A Home-only read must not wake the host. Observe after actual Home/Up next
  # readiness, without mutating state or connecting to a provider.
  for($i=0;$i -lt 3;$i++){
    $tree=@(Assert-NoLegacyRuntime $App)
    if(@($tree|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count){throw 'Home-only history unexpectedly woke the extension JVM'}
    Start-Sleep -Seconds 1
  }
  return $tree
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
@{title='TSUGI Local UI Fixture';chapter='Chapter 1';archive_sha256=$localArchiveSha;pages=@($localPages|ForEach-Object {@{width=8;height=12;sha256=$_.sha256}})}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $localManifest -Encoding utf8


function Invoke-ActualUi([string]$Mode,[string]$Output,[string]$Prior=''){
  $psi=[Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$NodeExe
  $psi.UseShellExecute=$false
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  foreach($arg in @((Join-Path $PSScriptRoot 'actual-reader-webview.mjs'),[string]$script:port,$Mode,$FixtureManifest,$Output)){ $psi.ArgumentList.Add($arg) }
  if($Prior){$psi.ArgumentList.Add($Prior)}
  $p=[Diagnostics.Process]::Start($psi)
  $out=$p.StandardOutput.ReadToEndAsync()
  $err=$p.StandardError.ReadToEndAsync()
  try{
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $hostObserved=$false
    $fileChosen=$false; $importConfirmed=$false
    $consentIndex=0; $consentWitness=@()
    while(!$p.WaitForExit(250)){
      if($Mode -ceq 'admission' -and $consentIndex -lt $consentSteps.Count){
        $step=$consentSteps[$consentIndex]
        $requestPath="$Output.consent-$($step.id).request"
        if(Test-Path -LiteralPath $requestPath -PathType Leaf){
          if([IO.File]::ReadAllText($requestPath) -cne 'ready'){throw 'Wrong GUI consent checkpoint request'}
          if([TsugiOwnedLocalDialog]::ReviewVisible([uint32]$app.Id,$step.title,$step.message)){
            $preConsentTree=@(Assert-NoLegacyRuntime $app)
            if(@($preConsentTree|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count){throw 'Extension host running before exact native consent'}
            if(![TsugiOwnedLocalDialog]::ReviewConsent([uint32]$app.Id,$step.title,$step.message,[bool]$step.approve)){throw 'Exact owned consent dialog changed before decision'}
            $decision=if($step.approve){'accepted'}else{'declined'}
            $normalized=$step.message.Replace("`r`n","`n")
            $msgHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($normalized))).ToLowerInvariant()
            $consentWitness+=@(@{step=$step.id;decision=$decision;native_dialog_title=$step.title;exact_message_sha256=$msgHash;pre_consent_java=0;pid=$app.Id})
            [IO.File]::WriteAllText("$Output.consent-$($step.id).verified",$decision)
            $consentIndex++
          }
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
    if($p.ExitCode -ne 0){throw ('Actual UI failed (native consent decisions '+$consentIndex+'/'+$consentSteps.Count+'): '+$(if($err.Wait(1000)){$err.Result}else{'no stderr'}))}
    if($p.ExitCode -eq 0 -and $Mode -cin @('first','resume','local','local-restart','registry','registry-restart','admission','admission-restart') -and !$hostObserved){throw 'Actual chapter host lifecycle witness absent'}
    if($Mode -ceq 'admission'){
      if($consentIndex -ne $consentSteps.Count){throw 'Actual exact native consent sequence was incomplete'}
      $consentWitness|ConvertTo-Json -Depth 6|Set-Content -LiteralPath "$Output.native-consent-witness.json" -Encoding utf8
    }
    if($Mode -ceq 'local' -and (!$fileChosen -or !$importConfirmed)){throw 'Exact owned native picker and confirmation were not both witnessed'}
    if(!(Test-Path -LiteralPath $Output -PathType Leaf)){throw 'Actual UI witness file absent'}
    return Get-Content -LiteralPath $Output -Raw | ConvertFrom-Json
  }finally{$p.Dispose()}
}
try{
  if(Test-Path -LiteralPath (Join-Path $data 'reading/database.mv.db')){throw 'Expected fresh test profile without legacy data'}
  $firstOutput=Join-Path $Evidence 'first.json'
  $resumeOutput=Join-Path $Evidence 'resume.json'
  $app=Start-Actual
  $firstPID=$app.Id
  $firstStarted=$app.StartTime
  $homeWitness=Invoke-ActualUi 'home-first' (Join-Path $Evidence 'home-first.json')
  $localTree=@(Assert-HomeLocal $app)
  $report.iterations+=@(@{phase='home-first';pid=$firstPID;actual_ui=$homeWitness;processes=$localTree})
  $admission=Invoke-ActualUi 'admission' (Join-Path $Evidence 'admission-first.json') $ConsentContract
  if(!$admission.phases.decline_no_activation -or !$admission.phases.decline_no_host_verified -or !$admission.phases.accepted_exact_review -or !$admission.phases.actual_admission){throw 'Real native decline/accept state witness incomplete'}
  $tree=@(Assert-NoLegacyRuntime $app)
  $report.iterations+=@(@{phase='admission-first';pid=$firstPID;actual_ui=$admission;processes=$tree;generation=(Assert-ProtectedGeneration)})
  # Reopen the exact same still-empty library after actual accepted consent;
  # prove Home and passive installed metadata need no extension host.
  $admissionPid=$app.Id
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $app=Start-Actual
  if($app.Id -eq $admissionPid){throw 'Admission persistence did not reopen an independent app process'}
  $homeWitness=Invoke-ActualUi 'home-first' (Join-Path $Evidence 'post-admission-home.json')
  $localTree=@(Assert-HomeLocal $app)
  $report.iterations+=@(@{phase='post-admission-home';pid=$app.Id;actual_ui=$homeWitness;processes=$localTree})
  $admission=Invoke-ActualUi 'admission-restart' (Join-Path $Evidence 'admission-restart.json') $ConsentContract
  if(!$admission.phases.durable_admission -or !$admission.phases.passive_installed_metadata_no_host){throw 'Actual durable admitted registry state not verified'}
  $tree=@(Assert-NoLegacyRuntime $app)
  $report.iterations+=@(@{phase='admission-restart';pid=$app.Id;actual_ui=$admission;processes=$tree;generation=(Assert-ProtectedGeneration)})
  $firstPID=$app.Id; $firstStarted=$app.StartTime
  $first=Invoke-ActualUi 'first' $firstOutput
  $tree=Assert-NoLegacyRuntime $app -RequireState
  $report.iterations+=@(@{phase='first';pid=$firstPID;actual_ui=$first;processes=$tree;generation=(Assert-ProtectedGeneration)})
  if(!$first.phases.cover_verified){throw 'Source cover not proven'}
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  # Reopen the exact unchanged candidate after a real process exit.
  Assert-Hash $exe $ExeSha256
  $app=Start-Actual
  if($app.Id -eq $firstPID -or $app.StartTime -le $firstStarted){throw 'Reopen did not create an independent process'}
  $homeWitness=Invoke-ActualUi 'home-restart' (Join-Path $Evidence 'home-restart.json')
  $localTree=@(Assert-HomeLocal $app)
  $report.iterations+=@(@{phase='home-restart';pid=$app.Id;actual_ui=$homeWitness;processes=$localTree})
  $resume=Invoke-ActualUi 'resume' $resumeOutput $firstOutput
  if($resume.chapter_id -cne $first.chapter_id -or $resume.phases.restarted_partial.index -ne 1 -or $resume.phases.restarted_partial.sha256 -cne $first.phases.partial.sha256){throw 'Native resume identity or decoded bytes changed after restart'}
  $tree=Assert-NoLegacyRuntime $app -RequireState
  $report.iterations+=@(@{phase='restarted-offline';pid=$app.Id;actual_ui=$resume;processes=$tree;generation=(Assert-ProtectedGeneration)})
  $localOutput=Join-Path $Evidence 'local.json'
  $local=Invoke-ActualUi 'local' $localOutput $localManifest
  Assert-Hash $localFixturePath $localArchiveSha
  $tree=Assert-NoLegacyRuntime $app -RequireState
  if(@($tree|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count){throw 'Local CBZ unexpectedly woke extension host'}
  $report.iterations+=@(@{phase='local-import-read';pid=$app.Id;actual_ui=$local;processes=$tree;original_cbz_unchanged=$true})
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
  $tree=Assert-NoLegacyRuntime $app -RequireState
  if(@($tree|Where-Object {$_.name -match '^(?i:javaw?\.exe)$'}).Count){throw 'Local archive restart woke extension host'}
  $report.iterations+=@(@{phase='local-restarted';pid=$app.Id;actual_ui=$localResume;processes=$tree;original_cbz_unchanged=$true;generation=(Assert-ProtectedGeneration)})
  Close-ExactApp $app $exe
  $app.Dispose()
  $app=$null
  Assert-Hash $exe $ExeSha256
  $report.result='passed'
  Write-Host 'PASS actual native explicit decline/accept and durable exact admitted registry, combined catalogue/details/library/download, offline exact resume without Java, local CBZ native picker/confirmation and real restart.'
}catch{
  $report.result='failed'
  $report.error=$_.Exception.Message
  throw
}finally{
  if($app -and !$app.HasExited){Close-ExactApp $app $exe}
  # Actual app fixture emits fixed phase labels only. Raw logs/stdout/stderr
  # stay within disposable worker storage; never export profile paths or raw
  # provider/account data. Capture bounded matching diagnostic lines only.
  $diagnosticRoot=Join-Path $data 'logs'
  if(Test-Path -LiteralPath $diagnosticRoot -PathType Container){
    $logRootItem=Get-Item -LiteralPath $diagnosticRoot
    if(!($logRootItem.Attributes -band [IO.FileAttributes]::ReparsePoint)){
      foreach($file in @(Get-ChildItem -LiteralPath $diagnosticRoot -File -Filter '*.log'|Select-Object -First 8)){$nativeDiagnosticInputs.Add($file.FullName)}
    }
  }
  $fixed=[Collections.Generic.List[string]]::new()
  foreach($file in $nativeDiagnosticInputs){
    if(!(Test-Path -LiteralPath $file -PathType Leaf)){continue}
    $item=Get-Item -LiteralPath $file
    if($item.Length -gt 262144 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){continue}
    foreach($line in @(Get-Content -LiteralPath $file -ErrorAction SilentlyContinue)){
      if($line -cmatch 'Private Reader fixture: ([A-Za-z0-9 _./():-]{1,140})$' -and $fixed.Count -lt 100){$fixed.Add('Private Reader fixture: '+$Matches[1])}
    }
  }
  if($fixed.Count){$fixed|Set-Content -LiteralPath (Join-Path $Evidence 'private-reader-fixture-diagnostics.log') -Encoding utf8;$fixed|Write-Host}
  Remove-Item Env:TSUGI_NATIVE_READER_FIXTURE_PROFILE,Env:TSUGI_NATIVE_READER_FIXTURE_BUNDLE -ErrorAction SilentlyContinue
  if($null -eq $originalDebug){Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue}else{$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$originalDebug}
  $report|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $Evidence 'actual-reader.json') -Encoding utf8
}
