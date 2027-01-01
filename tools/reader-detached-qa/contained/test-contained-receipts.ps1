$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'contained-receipt-validator.ps1')
function fsutil.exe {$global:LASTEXITCODE=0;'one-link'}
$r=Join-Path $PSScriptRoot 'validator-fixture'
New-Item -ItemType Directory -Force (Join-Path $r 'worker-evidence')|Out-Null
$modes=@('link','inventory-denied','inventory','session','session')
function Write-Files([int]$Count){
  Get-ChildItem -LiteralPath "$r/worker-evidence" -Force|Remove-Item -Force
  for($i=0;$i -lt $Count;$i++){
    $pidValue=100+$i;$row=@{schema=2;mode=$modes[$i];proxyPid=$pidValue;javaPid=(200+$i);actualExit=if($i -eq 1){2}else{0};zeroCap=$true;lowNonAdmin=$true;exemptionAbsent=$true;loopbackOutcome=if($i -eq 1){'permission-denied'}else{'bounded-timeout'};positiveControlBefore=$true;positiveControlAfter=$true;noUnplannedConnection=$true;jobActiveZero=$true}
    $row|ConvertTo-Json -Compress|Set-Content -LiteralPath "$r/worker-evidence/contained-receipt-$pidValue.json" -NoNewline
  }
}
function Expect-Fail([scriptblock]$Action){$ok=$false;try{&$Action|Out-Null}catch{$ok=$true};if(!$ok){throw 'Expected strict receipt failure'}}
try{
  Write-Files 3;if(@(Assert-ContainedReceipts $r 3).Count -ne 3){throw 'Expected 3 receipts'}
  Write-Files 5;if(@(Assert-ContainedReceipts $r 5).Count -ne 5){throw 'Expected 5 receipts'}
  Expect-Fail {Assert-ContainedReceipts $r 3}
  $p="$r/worker-evidence/contained-receipt-101.json"
  $base=Get-Content -LiteralPath $p -Raw|ConvertFrom-Json -AsHashtable
  foreach($bad in @(@{actualExit=0},@{zeroCap=$false},@{loopbackOutcome='generic-timeout'},@{loopbackOutcome=$true},@{positiveControlBefore=$false},@{positiveControlAfter=$false},@{noUnplannedConnection=$false},@{schema=1},@{jobActiveZero=$false},@{javaPid=100},@{proxyPid=999},@{mode='session'},@{secret='private data'})){
    $copy=$base.Clone();foreach($k in $bad.Keys){$copy[$k]=$bad[$k]}
    $copy|ConvertTo-Json -Compress|Set-Content -LiteralPath $p -NoNewline
    Expect-Fail {Assert-ContainedReceipts $r 5}
  }
  ('x'*1025)|Set-Content -LiteralPath $p -NoNewline
  Expect-Fail {Assert-ContainedReceipts $r 5}
  Write-Host 'PASS 17 receipt tests (fsutil mocked, no Windows runtime)'
}finally{Remove-Item -LiteralPath $r -Recurse -Force}
