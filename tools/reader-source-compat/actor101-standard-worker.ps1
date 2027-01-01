# Authored exact native actor replay, in the existing genuine standard-token harness.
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
    $exe=Join-Path $root 'tsugi_core_test.exe'
    if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -cne $config.hash) {throw 'Exact compiled test executable mismatch'}
    $env:PATH="$root;$env:PATH"
    $env:TSUGI_NATIVE_READER_RUNTIME_QA_ROOT=Join-Path $root 'app/reader-runtime'
    $env:TSUGI_NATIVE_READER_POLICY_QA_ROOT=Join-Path $root 'app/reader-policies'
    $env:TSUGI_ACTOR101_FIXTURE_ROOT=Join-Path $root 'publisher'
    $env:TSUGI_ACTOR101_CASE=[string]$config.case
    if ($env:TSUGI_ACTOR101_CASE -cnotmatch '^[1-9][0-9]{0,18}$' -or [string]$config.jarSha -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid named fixture pins'}
    if ((Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_RUNTIME_QA_ROOT/manifest.json").Hash.ToLowerInvariant() -cne 'fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_POLICY_QA_ROOT/catalog.json").Hash.ToLowerInvariant() -cne '6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_ACTOR101_FIXTURE_ROOT/publisher.jar").Hash.ToLowerInvariant() -cne [string]$config.jarSha) {throw 'Exact runtime/catalog/publisher fixture mismatch'}
    # Native parent is firewall-blocked; runtime uses actual zero-cap AppContainer.
    # The test-only authored callback receives every extension network request.
    $lines=@(& $exe 'actual_fixture101_production_actor' --ignored --nocapture --test-threads=1 2>&1 | ForEach-Object { "$_" })
    $code=$LASTEXITCODE;$lines|Write-Host
    if ($code -ne 0 -or !($lines -match 'test result: ok\. 1 passed; 0 failed;')) {throw 'Named actor fixture failed'}
    foreach ($marker in @('ACTOR101_DECLINE_AND_SIGNED_ATOMIC_DISPOSABLE_ACTIVATION','ACTOR101_METADATA_DECLINE_NO_CALLBACK_THEN_APPROVAL','ACTOR101_EXACT_SEARCH_DETAILS_MANIFEST_FIRST_MIDDLE_LOCKED_REFUSAL','ACTOR101_FRESH_ACTOR_REOPEN_EXACT_UNFINISHED_MIDDLE')) {
        if (@($lines|Where-Object {$_ -ceq $marker}).Count -ne 1) {throw "Missing exact actor101 stage: $marker"}
    }
    $result=@($lines|Where-Object {$_ -cmatch ("^ACTOR101_RESULT source="+$env:TSUGI_ACTOR101_CASE+" policy=[0-9a-f]{64} fixture=[0-9a-f]{64} controlled_disposable_actor=true cleaned=true live_provider=false$")})
    $expected=@{
        '2508161185079893589'='7f12102db0ac8e086b5c17d700372f56cd2ae6ebc4c9aefdd479f535e6fa6ee7 60ccda3862141ca972520ea2fb313e59ac778ee20b280b2efb4e2bb33d7676f4'
        '263040414613624318'='4fa07f4a20003d271ec89c01482e1ca9ba2d406d3a5b0fdef22ec97098a29dae d673b7256bc5bae71ed240557b3826b2533910460cab8198d1801de34de44641'
        '2348696469980851942'='c92e0dac9e92ce53764370fc3d1a0b89cd2d4482a83bd2ca198228e4aef2f614 4359e77cfcb8fc9b2c8dade209552dd0ba097d2a3198f2d8c08084e1cba4c082'
        '1348821725771467890'='2eb26a6c703316c2c1e1097550191900d1e6d4f534e3ce30172318645f312683 d5c80dae74e75f8323f9b4d84d52e46c60aaad5c95bed55a26965fb69346f90c'
        '897097334505121559'='677ae1bb559d31157e79d8ffb55b22f36857fe16ceab0bfc00d92b84f42805c1 69fd713e97c682781dd9aa27bfb24e092aaf016364c4ab260e2edf5bcaf4060d'
    }
    $hashes=([string]$expected[$env:TSUGI_ACTOR101_CASE]).Split(' ')
    if ($hashes.Count -ne 2 -or $result.Count -ne 1 -or $result[0] -cne ("ACTOR101_RESULT source=$env:TSUGI_ACTOR101_CASE policy=$($hashes[0]) fixture=$($hashes[1]) controlled_disposable_actor=true cleaned=true live_provider=false")) {throw 'Exact actor101 result required'}
    if (Test-Path -LiteralPath (Join-Path $env:TEMP 'tsugi-family101-actor-qa')) {throw 'Named disposable actor profile not cleaned'}
    @{source=$env:TSUGI_ACTOR101_CASE;jarSha=[string]$config.jarSha;cleaned=$true;controlled_disposable_actor=$true;live_provider=$false}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $evidence 'safe-exit.json') -Encoding utf8
    Write-Host 'PASS standard-token actor101 controlled activation and reading, no live provider'
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    throw
} finally { Stop-Transcript | Out-Null }
