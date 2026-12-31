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
    foreach ($dll in @($config.dllPins)) {
        $path=Join-Path $root $dll.name
        $item=Get-Item -LiteralPath $path
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint -or $item.Length -ne $dll.size -or (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant() -cne $dll.sha256) {throw 'Worker copied DLL pin mismatch'}
    }
    $env:PATH="$root;$env:PATH"
    $env:TSUGI_NATIVE_READER_RUNTIME_QA_ROOT=Join-Path $root 'app/reader-runtime'
    $env:TSUGI_NATIVE_READER_POLICY_QA_ROOT=Join-Path $root 'app/reader-policies'
    $env:TSUGI_GENERIC_FACTORY_FIXTURE_ROOT=Join-Path $root 'publisher'
    # Exact compiled fixture input is copied by the elevated reviewed parent.
    $case=$config.case
    if ([string]$case.source -cnotmatch '^-?[0-9]{1,19}$' -or [string]$case.filename -cnotmatch '^tachiyomi-[a-zA-Z0-9._-]+[.]jar$' -or [string]$case.jar_sha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Exact reviewed case identity required'}
    $env:TSUGI_COHORT_SOURCE=[string]$case.source
    if ((Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_RUNTIME_QA_ROOT/manifest.json").Hash.ToLowerInvariant() -cne 'fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_POLICY_QA_ROOT/catalog.json").Hash.ToLowerInvariant() -cne '912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_GENERIC_FACTORY_FIXTURE_ROOT/index.json").Hash.ToLowerInvariant() -cne '12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c' -or
        (Get-FileHash -LiteralPath (Join-Path $env:TSUGI_GENERIC_FACTORY_FIXTURE_ROOT $case.filename)).Hash.ToLowerInvariant() -cne $case.jar_sha256) {throw 'Exact runtime/catalog/publisher fixture mismatch'}
    $privateRoot=Join-Path $env:TEMP 'tsugi-generic-factory-qa'
    if (Test-Path -LiteralPath $privateRoot) {throw 'Exact disposable test root already exists'}
    $lines=@(& $exe 'actual_generic_cohort_selected_source' --ignored --nocapture --test-threads=1 2>&1 | ForEach-Object { "$_" })
    $code=$LASTEXITCODE; $lines|Write-Host
    $receipts=@($lines|Where-Object {$_ -cmatch '^TSUGI_COHORT_RESULT [\{]'})
    if ($receipts.Count -ne 1) {throw 'Cannot prove exact cohort result; leave VM quarantined'}
    $result=$receipts[0].Substring('TSUGI_COHORT_RESULT '.Length)|ConvertFrom-Json
    if ($result.source -cne $case.source -or $result.package -cne $case.package -or $result.jar_sha256 -cne $case.jar_sha256 -or $result.asset_id -ne $case.asset_id -or $result.jar_size -ne $case.jar_size -or $result.version -cne $case.version -or $result.fixture_sha256 -cne $case.fixture_sha256 -or $result.policy_sha256 -cne $case.test_policy_sha256 -or $result.live_provider -or $result.rendered_ui -or $result.activated) {throw 'Exact cohort receipt identity mismatch'}
    $result|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $evidence 'case-receipt.json') -Encoding utf8
    if (!$result.cleanup -or (Test-Path -LiteralPath $privateRoot)) {throw 'Unproven root cleanup; leave VM quarantined'}
    if ($result.catalogue_mode -cne $case.catalogue_mode -or $result.unavailable_mode -cne $case.unavailable_mode -or ($result.passed -and $result.popular_executed -ne ($case.catalogue_mode -ceq 'popular_and_search'))) {throw 'Exact receipt family modes disagree'}
    $stages=@('signed_artifact','closed_full_factory','selected_source','test_metadata_approval','catalogue_scope_verified','search_exact_unique_title_locator','details_and_chapter_list','exact_manifest','first_native_decode','middle_native_decode','saved_partial_not_finished','unavailable_exact_no_media','first_host_reaped','reopened_host_reaped','fresh_reopen_exact_middle','no_activation_or_durable_grant')
    $actualStages=@($result.stages.PSObject.Properties.Name)
    if ($actualStages.Count -ne $stages.Count -or @($actualStages|Where-Object {$stages -cnotcontains $_}).Count -ne 0) {throw 'Exact receipt stage inventory mismatch'}
    if ($result.passed -ne ($code -eq 0) -or ($result.passed -and !(($lines -match 'test result: ok\. 1 passed; 0 failed;') -and @($result.stages.PSObject.Properties|Where-Object {$_.Value -ne $true}).Count -eq 0))) {throw 'Cohort test and receipt disagree'}
    @{source=$case.source;casePassed=$result.passed;cleanup=$true;testExit=$code}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $evidence 'safe-exit.json') -Encoding utf8
    Write-Host "CASE CLOSED AND CLEANED $($case.source) passed=$($result.passed)"
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    throw
} finally { Stop-Transcript | Out-Null }
