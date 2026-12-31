# TEST ONLY. Run on a fresh GitHub-hosted disposable Windows worker, not a local PC.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateRange(0,9)][int]$Shard,
      [Parameter(Mandatory)][string]$CompiledRoot,[Parameter(Mandatory)][string]$ReceiptSha,
      [Parameter(Mandatory)][string]$ExpectedSource,[Parameter(Mandatory)][string]$ExpectedTree,
      [Parameter(Mandatory)][string]$ExpectedMarker,[Parameter(Mandatory)][string]$ExpectedRun,[Parameter(Mandatory)][string]$ExpectedAttempt,
      [Parameter(Mandatory)][string]$App,[Parameter(Mandatory)][string]$Publisher,[Parameter(Mandatory)][string]$Evidence)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Disposable hosted Windows only'}
if ($ExpectedRun -cne $env:GITHUB_RUN_ID -or $ExpectedAttempt -cne $env:GITHUB_RUN_ATTEMPT -or $ExpectedMarker -cne $env:GITHUB_SHA -or $ReceiptSha -cnotmatch '^[a-f0-9]{64}$') {throw 'Exact same-run producer pins required'}
$planPath=Join-Path $PSScriptRoot 'cohort-plan.json'
if ((Get-FileHash -LiteralPath $planPath).Hash.ToLowerInvariant() -cne '740ad90595157257d236079486df6b6605585c94381de46e896b6a512eaadb16') {throw 'Exact case plan mismatch'}
$plan=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
$cases=@($plan.cases|Where-Object {$_.shard -eq $Shard})
if ($cases.Count -ne $(if ($Shard -eq 0) {6}else{5})) {throw 'Exact shard size mismatch'}
$receiptPath=Join-Path $CompiledRoot 'compiled-receipt.json'
if ((Get-FileHash -LiteralPath $receiptPath).Hash.ToLowerInvariant() -cne $ReceiptSha) {throw 'Compiled producer receipt mismatch'}
$r=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
if ($r.format -ne 1 -or $r.source -cne $ExpectedSource -or $r.tree -cne $ExpectedTree -or $r.marker -cne $ExpectedMarker -or [string]$r.run -cne $ExpectedRun -or [string]$r.run_attempt -cne $ExpectedAttempt -or !$r.negativeTestsPassed) {throw 'Exact producer identity/gates mismatch'}
$names=@('compiled-receipt.json');$dlls=@();$exe=$null
foreach ($file in $r.files) {
    $name=[string]$file.name
    if ($name -cnotmatch '^[A-Za-z0-9._-]+[.](exe|dll)$' -or $names -icontains $name -or [string]$file.sha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Unexpected compiled artifact entry'}
    $path=Join-Path $CompiledRoot $name;$item=Get-Item -LiteralPath $path
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -ne $file.size -or (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant() -cne $file.sha256) {throw 'Compiled file digest mismatch'}
    $names+=@($name)
    if ($name -ceq 'tsugi_core_test.exe') {$exe=$path}
    elseif (@() -ccontains $name) {$dlls+=@($file)} # exact approved DLL set is empty
    else {throw 'Unexpected executable in compiled fixture artifact'}
}
if (!$exe -or $names.Count -ne @(Get-ChildItem -LiteralPath $CompiledRoot -Force).Count) {throw 'Compiled artifact inventory mismatch'}
New-Item -ItemType Directory -Path $Evidence -ErrorAction Stop|Out-Null
$out=@();$quarantine=$false
foreach ($case in $cases) {
    if ($quarantine) {$out+=@(@{source=$case.source;status='blocked-by-quarantine'});continue}
    $dir=Join-Path $Evidence $case.source;New-Item -ItemType Directory -Path $dir|Out-Null
    try {
        & (Join-Path $PSScriptRoot 'cohort-standard-parent.ps1') -Exe $exe -App $App -Publisher $Publisher -Evidence $dir -Source $case.source -DllPins $dlls
        $safe=Get-Content -LiteralPath (Join-Path $dir 'case-parent-safe.json') -Raw|ConvertFrom-Json
        $result=Get-Content -LiteralPath (Join-Path $dir 'case-receipt.json') -Raw|ConvertFrom-Json
        if ($safe.source -cne $case.source -or !$safe.cleaned -or $safe.casePassed -ne $result.passed -or !$result.cleanup -or $result.source -cne $case.source -or $result.jar_sha256 -cne $case.jar_sha256) {throw 'Case cleanup/receipt mismatch'}
        $out+=@(@{source=$case.source;status=$(if ($result.passed) {'authored-native-e2e'}else{'failed-cleanly'});receipt_sha256=(Get-FileHash -LiteralPath (Join-Path $dir 'case-receipt.json')).Hash.ToLowerInvariant()})
    } catch {
        # No cleanup attempt here. Exact worker/root/firewall may remain. Preserve VM evidence.
        $out+=@(@{source=$case.source;status='failed-unsafe-quarantine'});$quarantine=$true
    }
}
@{schema=1;shard=$Shard;source=$ExpectedSource;tree=$ExpectedTree;marker=$ExpectedMarker;run=$ExpectedRun;run_attempt=$ExpectedAttempt;compiled_receipt_sha256=$ReceiptSha;cases=$out;quarantine=$quarantine;live_provider_verified=0}|ConvertTo-Json -Depth 7|Set-Content -LiteralPath (Join-Path $Evidence 'shard-receipt.json') -Encoding utf8
if ($quarantine -or @($out|Where-Object {$_.status -cne 'authored-native-e2e'}).Count -gt 0) {throw 'One or more cases unproven; inspect exact shard receipt'}
