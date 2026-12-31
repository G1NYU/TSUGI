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
    $env:TSUGI_GENERIC_FACTORY_FIXTURE_ROOT=Join-Path $root 'publisher'
    $sample=[string]$config.sample
    if ($sample -ceq 'mangadex') { $packageFile='tachiyomi-all.mangadex-v1.6.9.jar';$packageSha='2248e0ac81be6c1fdf4314232191d5040ef1d53a27076b1457d4b544e2fe86b3';$sourceCount=62 }
    elseif ($sample -ceq 'comicgrowl') {$packageFile='tachiyomi-all.comicgrowl-v1.6.4.jar';$packageSha='58498285b0dd059f32d60b6cc9ce296f0988b0d6cb37068ce40563806e02d4ed';$sourceCount=1}
    else {throw 'Invalid fixed comparative QA sample'}
    $env:TSUGI_GENERIC_FACTORY_SAMPLE=$sample
    if ((Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_RUNTIME_QA_ROOT/manifest.json").Hash.ToLowerInvariant() -cne 'fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_NATIVE_READER_POLICY_QA_ROOT/catalog.json").Hash.ToLowerInvariant() -cne '912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3' -or
        (Get-FileHash -LiteralPath "$env:TSUGI_GENERIC_FACTORY_FIXTURE_ROOT/index.json").Hash.ToLowerInvariant() -cne '12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c' -or
        (Get-FileHash -LiteralPath (Join-Path $env:TSUGI_GENERIC_FACTORY_FIXTURE_ROOT $packageFile)).Hash.ToLowerInvariant() -cne $packageSha) {throw 'Exact runtime/catalog/publisher fixture mismatch'}
    $guard=@(& $exe 'generic_passive_identity_and_consent_are_separate_from_activation' --ignored --nocapture --test-threads=1 2>&1 | ForEach-Object { "$_" })
    $code=$LASTEXITCODE;$guard|Write-Host
    if ($code -ne 0 -or !($guard -match 'test result: ok\. 1 passed; 0 failed;')) {throw 'Generic identity/consent guards failed'}
    $lines=@(& $exe 'actual_generic_signed_factory_comparative' --ignored --nocapture --test-threads=1 2>&1 | ForEach-Object { "$_" })
    $code=$LASTEXITCODE;$lines|Write-Host
    $stages=@("GENERIC_FIXTURE_CLOSED_FACTORY_PASSED package=$sample source_count=$sourceCount","GENERIC_FIXTURE_SELECTED_CLOSED_FACTORY_AND_NO_ACTIVATION_PASSED package=$sample",'GENERIC_FIXTURE_SHARED_RUNTIME_AND_ROOT_CLEANED')
    if ($code -ne 0 -or !($lines -match 'test result: ok\. 1 passed; 0 failed;')) {throw 'Native comparative factory fixture failed'}
    foreach ($stage in $stages) {if (@($lines | Where-Object { $_ -ceq $stage }).Count -ne 1) {throw "Missing exact native factory stage: $stage"}}
    foreach ($case in @('pre-cancel','decline','cancel-after-consent',$sample)) {if (@($lines|Where-Object {$_ -ceq "GENERIC_FIXTURE_DISPOSABLE_CASE_CLEANED case=$case"}).Count -ne 1) {throw "Missing owned fixture cleanup case: $case"}}
    if (@($lines|Where-Object {$_ -ceq 'GENERIC_FIXTURE_PASSIVE_SIGNED_MANIFEST_PASSED'}).Count -ne 3 -or @($lines|Where-Object {$_ -ceq 'GENERIC_FIXTURE_CONTAINED_FACTORY_START'}).Count -ne 1) {throw 'Unexpected passive or contained factory invocation counts'}
    Write-Host 'PASS real standard-token comparative signed factory proof, no activation, exact disposable case cleanup'
    # Separate actual selected-source replay, current production broker
    # unchanged. Previous disposable test root has to be gone before start.
    if ($sample -cne 'comicgrowl' -or (Test-Path -LiteralPath (Join-Path $env:TEMP 'tsugi-generic-factory-qa'))) {throw 'Exact isolated selected-source lane required'}
    $selected=@(& $exe 'actual_generic_comicgrowl_selected_source' --ignored --nocapture --test-threads=1 2>&1 | ForEach-Object { "$_" })
    $selectedCode=$LASTEXITCODE;$selected|Write-Host
    if ($selectedCode -ne 0 -or !($selected -match 'test result: ok\. 1 passed; 0 failed;')) {throw 'Native selected source fixture failed; inspect closed stage evidence'}
    foreach ($stage in @('COMICGROWL_EXACT_SIGNED_FACTORY_CLOSED','COMICGROWL_SELECTED_CATALOGUE_PASSED','COMICGROWL_SELECTED_DETAILS_MANIFEST_PASSED',
        'COMICGROWL_SELECTED_FIRST_MIDDLE_DECODE_PASSED','COMICGROWL_SELECTED_LOCKED_SIBLING_UNREADABLE','COMICGROWL_SELECTED_NO_ACTIVATION_ROOT_CLEANED')) {
        if (@($selected|Where-Object {$_ -ceq $stage}).Count -ne 1) {throw "Missing exact selected-source stage: $stage"}
    }
    foreach ($op in @('Catalogue','Details','Pages','Image')) {
        $expected=if ($op -ceq 'Catalogue') {1} else {2}
        if (@($selected|Where-Object {$_ -ceq "COMICGROWL_FIXTURE_ADMITTED op=$op"}).Count -ne $expected) {throw "Incorrect selected-source callback count: $op"}
    }
    if (Test-Path -LiteralPath (Join-Path $env:TEMP 'tsugi-generic-factory-qa')) {throw 'Selected source returned with unclean exact root'}
    Write-Host 'PASS actual signed selected source, first/middle authored image decode, locked sibling refusal, no activation or provider traffic'
} catch {
    Write-Host ('WORKER FAILURE: ' + $_.Exception.Message)
    throw
} finally { Stop-Transcript | Out-Null }
