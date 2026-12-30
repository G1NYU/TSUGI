param([Parameter(Mandatory)][string]$Runtime)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=Join-Path $env:TEMP ('old-reader-bench-'+[Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($root)|Out-Null
$proc=$null;$client=$null;$listener=$null;$job=$null
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public sealed class BenchJob : IDisposable {
 [StructLayout(LayoutKind.Sequential)] struct Basic {public long user,job; public uint flags; public UIntPtr min,max; public uint active;public UIntPtr affinity;public uint priority,scheduling;}
 [StructLayout(LayoutKind.Sequential)] struct Io {public ulong ro,wo,oo,rt,wt,ot;}
 [StructLayout(LayoutKind.Sequential)] struct Extended {public Basic b;public Io i; public UIntPtr process,job,peakProcess,peakJob;}
 [StructLayout(LayoutKind.Sequential)] struct Accounting {public long a,b,c,d;public uint pageFaults,total,active,terminated;}
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObjectW(IntPtr a,IntPtr n);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr h,int klass,ref Extended e,uint len);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr h,IntPtr p);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr h,int klass,out Accounting a,uint len,IntPtr r);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll",SetLastError=true,EntryPoint="QueryInformationJobObject")] static extern bool QueryList(IntPtr h,int klass,IntPtr buf,uint len,IntPtr r);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr p,IntPtr h,out bool inJob);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr h,uint code);
 public void Kill(){if(!TerminateJobObject(h,15))throw new System.ComponentModel.Win32Exception();}
 public long[] Memory(){
   IntPtr buf=Marshal.AllocHGlobal(8+64*IntPtr.Size);
   try{
     if(!QueryList(h,3,buf,(uint)(8+64*IntPtr.Size),IntPtr.Zero))throw new System.ComponentModel.Win32Exception();
     int assigned=Marshal.ReadInt32(buf,0),listed=Marshal.ReadInt32(buf,4);
     if(assigned!=listed||listed<1||listed>64)throw new InvalidOperationException("unstable owned job list");
     long ws=0,priv=0,peak=0;
     for(int i=0;i<listed;i++){
       var raw=Marshal.ReadIntPtr(buf,8+i*IntPtr.Size);using(var p=System.Diagnostics.Process.GetProcessById(raw.ToInt32())){
         bool match;
         if(!IsProcessInJob(p.Handle,h,out match)||!match||p.HasExited)throw new InvalidOperationException("job identity changed");
         p.Refresh();ws+=p.WorkingSet64;priv+=p.PrivateMemorySize64;peak+=p.PeakWorkingSet64;
       }
     }
     if(Active()!=listed)throw new InvalidOperationException("unstable owned job count");
     return new long[]{ws,priv,peak,listed};
   }finally{Marshal.FreeHGlobal(buf);}
 }
 IntPtr h;
 public BenchJob(){ h=CreateJobObjectW(IntPtr.Zero,IntPtr.Zero);if(h==IntPtr.Zero)throw new System.ComponentModel.Win32Exception();var e=new Extended();e.b.flags=0x2000;if(!SetInformationJobObject(h,9,ref e,(uint)Marshal.SizeOf<Extended>())){Dispose();throw new System.ComponentModel.Win32Exception();}}
 public void Attach(IntPtr p){if(!AssignProcessToJobObject(h,p))throw new System.ComponentModel.Win32Exception();}
 public uint Active(){Accounting a;if(!QueryInformationJobObject(h,1,out a,(uint)Marshal.SizeOf<Accounting>(),IntPtr.Zero))throw new System.ComponentModel.Win32Exception();return a.active;}
 public void Dispose(){if(h!=IntPtr.Zero){CloseHandle(h);h=IntPtr.Zero;}}
}
'@
$images=@(
 '89504e470d0a1a0a0000000d49484452000000080000000c0802000000d0fc6bca0000001249444154789c637856918715318c4aa023004717ac81d1fc36ca0000000049454e44ae426082',
 '89504e470d0a1a0a0000000d49484452000000080000000c0802000000d0fc6bca0000001249444154789c6308d8d78415318c4aa02300d78596017e781ae10000000049454e44ae426082',
 '89504e470d0a1a0a0000000d49484452000000080000000c0802000000d0fc6bca0000001249444154789c6348a9788615318c4aa02300b6aaa8c171965e910000000049454e44ae426082'
)
try {
  $chapter=Join-Path $root 'local/TSUGI Synthetic Title/Chapter 01'
  [IO.Directory]::CreateDirectory($chapter)|Out-Null
  for($i=0;$i -lt 3;$i++) { [IO.File]::WriteAllBytes((Join-Path $chapter ("00"+($i+1)+'.png')),[Convert]::FromHexString($images[$i])) }
  [IO.File]::WriteAllBytes((Join-Path (Split-Path -Parent $chapter) 'cover.png'),[Convert]::FromHexString($images[0]))
  $tmp=Join-Path $root 'tmp';[IO.Directory]::CreateDirectory($tmp)|Out-Null
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop();$listener=$null
  $user='tsugi-bench';$pass=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
  @"
server.ip="127.0.0.1"
server.port=$port
server.webUIEnabled=false
server.initialOpenInBrowserEnabled=false
server.systemTrayEnabled=false
server.kcefEnabled=false
server.authMode="basic_auth"
server.authUsername="$user"
server.authPassword="$pass"
server.extensionRepos=[]
server.globalUpdateInterval=0
"@ | Set-Content -LiteralPath (Join-Path $root 'server.conf') -Encoding utf8
  $si=[Diagnostics.ProcessStartInfo]::new()
  $si.FileName=Join-Path $Runtime 'jre/bin/java.exe';$si.WorkingDirectory=$Runtime
  $si.UseShellExecute=$false;$si.RedirectStandardInput=$true;$si.RedirectStandardOutput=$true;$si.RedirectStandardError=$true;$si.CreateNoWindow=$true
  foreach($name in @('JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS','GH_TOKEN','GITHUB_TOKEN','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY')){$si.Environment.Remove($name)|Out-Null}
  foreach($arg in @("-Djava.io.tmpdir=$tmp","-Dsuwayomi.tachidesk.config.server.rootDir=$root",'-Dsuwayomi.tachidesk.config.server.ip=127.0.0.1',"-Dsuwayomi.tachidesk.config.server.port=$port",'-Dsuwayomi.tachidesk.config.server.webUIEnabled=false','-Dsuwayomi.tachidesk.config.server.initialOpenInBrowserEnabled=false','-Dsuwayomi.tachidesk.config.server.systemTrayEnabled=false','-Dsuwayomi.tachidesk.config.server.syncYomiEnabled=false','-Dsuwayomi.tachidesk.config.server.syncYomiHost=""','-Dsuwayomi.tachidesk.config.server.syncYomiApiKey=""','-Dsuwayomi.tachidesk.config.server.syncInterval=0s','-Dsuwayomi.tachidesk.config.server.kcefEnabled=false','-cp',((Join-Path $Runtime 'launcher')+';'+(Join-Path $Runtime 'bin/Suwayomi-Server.jar')),'TsugiReadLauncher')){$si.ArgumentList.Add($arg)}
  $h=[Net.Http.HttpClientHandler]::new();$h.UseProxy=$false;$h.AllowAutoRedirect=$false
  $client=[Net.Http.HttpClient]::new($h);$client.BaseAddress=[Uri]"http://127.0.0.1:$port";$client.Timeout=[TimeSpan]::FromSeconds(15)
  $auth=[Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("$($user):$pass"))
  $client.DefaultRequestHeaders.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Basic',$auth)
  function Query($query,$variables=@{}){
    $body=@{query=$query;variables=$variables}|ConvertTo-Json -Depth 10 -Compress
    $content=[Net.Http.StringContent]::new($body,[Text.Encoding]::UTF8,'application/json')
    $response=$client.PostAsync('/api/graphql',$content).GetAwaiter().GetResult()
    try {
      if (-not $response.IsSuccessStatusCode){throw 'HTTP GraphQL failure'}
      $json=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()|ConvertFrom-Json -AsHashtable
      if($json.Contains('errors') -and $json.errors.Count -gt 0){throw 'GraphQL fixture error'}
      return $json.data
    }finally{$response.Dispose();$content.Dispose()}
  }
  function Snapshot($phase,$ms){
    $proc.Refresh();if($proc.HasExited){throw 'Old service unexpectedly exited'}
    $measurement=$null
    for($attempt=0;$attempt -lt 20;$attempt++){try{$measurement=$job.Memory();break}catch{Start-Sleep -Milliseconds 50}}
    if($null -eq $measurement){throw 'Exact owned job memory unstable'}
    Write-Host "BENCH old $phase ms=$ms ws=$($measurement[0]) private=$($measurement[1]) peak_ws=$($measurement[2]) processes=$($measurement[3])"
  }
  function Work {
    $cat=(Query 'mutation BenchCatalog($input: FetchSourceMangaInput!) { fetchSourceManga(input: $input) { hasNextPage mangas { id sourceId title } } }' @{input=@{source='0';page=1;type='POPULAR';query=$null}}).fetchSourceManga
    $m=@($cat.mangas|Where-Object {$_.title -ceq 'TSUGI Synthetic Title'})
    if($m.Count -ne 1){throw 'Exact local manga missing'}
    $detail=(Query 'mutation BenchManga($input: FetchMangaAndChaptersInput!) { fetchMangaAndChapters(input: $input) { manga { id title } chapters { id name mangaId } } }' @{input=@{id=[int]$m[0].id;fetchManga=$true;fetchChapters=$true}}).fetchMangaAndChapters
    if($detail.chapters.Count -ne 1){throw 'Exact local chapter missing'}
    $chapterId=[int]$detail.chapters[0].id
    $pages=(Query 'mutation BenchChapter($input: FetchChapterPagesInput!) { fetchChapterPages(input: $input) { pages chapter { id mangaId pageCount } } }' @{input=@{chapterId=$chapterId}}).fetchChapterPages
    if($pages.pages.Count -ne 3 -or $pages.chapter.pageCount -ne 3){throw 'Exact page count'}
    for($i=0;$i -lt 3;$i++){
      $path=[string]$pages.pages[$i]
      if($path -cnotmatch ('^/api/v1/manga/'+[int]$m[0].id+'/chapter/[0-9]+/page/'+$i+'$')){throw 'Wrong local page path'}
      $b=$client.GetByteArrayAsync($path).GetAwaiter().GetResult()
      if([Convert]::ToHexString($b).ToLowerInvariant() -cne $images[$i]){throw 'Exact authored PNG mismatch'}
    }
  }
  $job=[BenchJob]::new()
  $clock=[Diagnostics.Stopwatch]::StartNew()
  $proc=[Diagnostics.Process]::Start($si)
  $job.Attach($proc.Handle)
  $stdout=$proc.StandardOutput.ReadToEndAsync();$stderr=$proc.StandardError.ReadToEndAsync()
  # Real old bootstrap waits for exact gate byte; no upstream code loads earlier.
  $proc.StandardInput.BaseStream.WriteByte(1);$proc.StandardInput.BaseStream.Flush()
  $ready=$false
  while($clock.ElapsedMilliseconds -lt 60000 -and !$proc.HasExited){
    try{
      $v=(Query 'query BenchStatus { aboutServer { version } }').aboutServer.version
      if($v -cne 'v2.4.2373'){throw 'wrong pinned old version'}
      $inventory=(Query 'query BenchSources { sources(first: 100) { nodes { id name } totalCount } }').sources
      if(@($inventory.nodes|Where-Object {$_.id -eq '0'}).Count -ne 1){throw 'Local source missing'}
      $ready=$true;break
    }catch{Start-Sleep -Milliseconds 100}
  }
  if(!$ready){throw 'Old service not ready'}
  Snapshot ready $clock.ElapsedMilliseconds
  $workClock=[Diagnostics.Stopwatch]::StartNew();Work;Snapshot three_pages $workClock.ElapsedMilliseconds
  Start-Sleep -Milliseconds 2000;Snapshot idle 2000
  $workClock.Restart();Work;Snapshot warm_three_pages $workClock.ElapsedMilliseconds
  $proc.StandardInput.Close()
  if(!$proc.WaitForExit(15000) -or $proc.ExitCode -ne 0){throw 'Old service not cleanly exited'}
  $end=[Diagnostics.Stopwatch]::StartNew();while($job.Active() -ne 0 -and $end.ElapsedMilliseconds -lt 2000){Start-Sleep -Milliseconds 20}
  if($job.Active() -ne 0){throw 'Old owned job not empty'}
  Write-Host 'PASS old exact three PNGs cold/warm, actual process exit0 and Job0'
}finally{
  if($client){$client.Dispose()};if($listener){$listener.Stop()}
  if($job){try{if($job.Active() -ne 0){$job.Kill();$end=[Diagnostics.Stopwatch]::StartNew();while($job.Active() -ne 0 -and $end.ElapsedMilliseconds -lt 5000){Start-Sleep -Milliseconds 50}}}finally{$job.Dispose()}}
  if($proc){if(!$proc.HasExited){$proc.Kill($true);$proc.WaitForExit(10000)|Out-Null};$proc.Dispose()}
  # No broad chmod/ACL changes. If a DLL is still held, only the exact disposable
  # worker root is reclaimed by the hosted parent after exit.
  for($retry=0;$retry -lt 20;$retry++){try{Remove-Item -LiteralPath $root -Recurse -Force;break}catch{Start-Sleep -Milliseconds 100}}
  if(Test-Path -LiteralPath $root){Write-Host 'Temporary old fixture cleanup deferred to exact hosted worker root'}
}
