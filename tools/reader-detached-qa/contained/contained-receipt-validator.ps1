# SOURCE ONLY: exact plain local test receipts; no provider/user data echoed.
function Assert-ContainedReceipts([string]$OwnedRoot,[ValidateSet(3,5)][int]$ExpectedCount) {
  $dir=Get-Item -LiteralPath (Join-Path $OwnedRoot 'worker-evidence') -Force
  if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid contained evidence directory'}
  $files=@(Get-ChildItem -LiteralPath $dir.FullName -Filter 'contained-receipt-*.json' -Force)
  if($files.Count -ne $ExpectedCount){throw 'Wrong contained receipt count'}
  $keys=@('schema','mode','proxyPid','javaPid','actualExit','zeroCap','lowNonAdmin','exemptionAbsent','loopbackOutcome','positiveControlBefore','positiveControlAfter','noUnplannedConnection','jobActiveZero')
  $modes=if($ExpectedCount -eq 3){@('link','inventory-denied','inventory')}else{@('link','inventory-denied','inventory','session','session')}
  $actual=@();$pids=[Collections.Generic.HashSet[long]]::new()
  foreach($file in $files){
    if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 1024 -or $file.Name -cnotmatch '^contained-receipt-[1-9][0-9]{0,9}\.json$'){throw 'Invalid exact contained receipt'}
    $links=@(& fsutil.exe hardlink list $file.FullName)
    if($LASTEXITCODE -ne 0 -or @($links|Where-Object {$_.Trim()}).Count -ne 1){throw 'Unverified contained receipt link'}
    $stream=[IO.File]::Open($file.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try{
      if($stream.Length -lt 1 -or $stream.Length -gt 1024){throw 'Invalid bounded contained receipt'}
      $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false,$true))
      try{$row=$reader.ReadToEnd()|ConvertFrom-Json -AsHashtable -Depth 3}finally{$reader.Dispose()}
    }finally{$stream.Dispose()}
    if($row -isnot [System.Collections.IDictionary] -or $row.Count -ne $keys.Count -or @($keys|Where-Object {!$row.Contains($_)}).Count -or $row.schema -isnot [long] -or $row.schema -ne 2 -or $row.mode -isnot [string] -or $row.mode -cnotin $modes){throw 'Malformed contained receipt'}
    if($row.proxyPid -isnot [long] -or $row.javaPid -isnot [long] -or $row.proxyPid -lt 1 -or $row.javaPid -lt 1 -or $row.proxyPid -gt [uint32]::MaxValue -or $row.javaPid -gt [uint32]::MaxValue -or $row.proxyPid -eq $row.javaPid -or $file.Name -cne "contained-receipt-$($row.proxyPid).json" -or !$pids.Add($row.proxyPid) -or !$pids.Add($row.javaPid)){throw 'Exact distinct contained process identities required'}
    $expectedExit=if($row.mode -ceq 'inventory-denied'){2}else{0}
    if($row.actualExit -isnot [long] -or $row.actualExit -ne $expectedExit){throw 'Exact actual JVM exit not verified'}
    if($row.loopbackOutcome -isnot [string] -or $row.loopbackOutcome -cnotin @('permission-denied','bounded-timeout')){throw 'Missing exact effective loopback outcome'}
    foreach($key in @('zeroCap','lowNonAdmin','exemptionAbsent','positiveControlBefore','positiveControlAfter','noUnplannedConnection','jobActiveZero')){if($row[$key] -isnot [bool] -or !$row[$key]){throw 'Missing exact effective containment witness'}}
    $actual+=@($row.mode)
  }
  if(@(Compare-Object @($modes|Sort-Object) @($actual|Sort-Object) -CaseSensitive).Count){throw 'Exact contained receipt mode cohort required'}
  Write-Host "Verified $ExpectedCount exact contained Java mode/exit/controlled-no-connection/reap receipts"
  return $files
}
