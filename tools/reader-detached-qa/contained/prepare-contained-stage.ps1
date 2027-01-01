# SOURCE ONLY: integrate into the disposable hosted standard-account parent.
# The caller has already independently verified the original JRE, split stage,
# fixture classes and the exact compiled test-only proxy. No execution here.
function Prepare-ContainedStage([string]$OwnedRoot,[string]$WorkerSid,[string]$ProxySha,[object[]]$JreRows,[object[]]$Classpath,[object[]]$FixtureClasses) {
  $ErrorActionPreference='Stop'
  if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Hosted disposable QA only'}
  if((Split-Path -Leaf $OwnedRoot) -cnotmatch '^TSUGI-REDO-QA-[0-9a-f]{32}$' -or [IO.Path]::GetFullPath($OwnedRoot) -ine $OwnedRoot -or $WorkerSid -notmatch '^S-1-5-21-(\d+-){3}\d+$'){throw 'Exact owned stage root and standard SID required'}
  $proxy=Join-Path $OwnedRoot 'redo-contained.exe'
  if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $ProxySha){throw 'Exact QA proxy binary required'}
  $app=@(& $proxy 'derive-profile-sid')
  if($LASTEXITCODE -ne 0 -or $app.Count -ne 1 -or $app[0] -cnotmatch '^S-1-15-2(-[0-9]+){7}$'){throw 'Exact derived AppContainer SID required'}
  $appSid=[string]$app[0]
  $stage=Join-Path $OwnedRoot 'contained-stage'
  $manifest=Join-Path $OwnedRoot 'contained-manifest.tsv'
  if(Test-Path -LiteralPath $stage){throw 'Fresh immutable stage required'}
  New-Item -ItemType Directory -Path $stage|Out-Null
  $rows=@(foreach($row in $JreRows){@{path=$row.path;bytes=$row.bytes;sha256=$row.sha256}})
  # The exact Python split producer records platform-native relative paths.
  # Canonicalize only that known split role before the unchanged manifest
  # syntax, traversal, casefold, size and digest checks below.
  $rows+=@(foreach($row in $Classpath){@{path=('split/'+([string]$row.path).Replace('\','/'));bytes=$row.bytes;sha256=$row.sha256}})
  $rows+=@(foreach($row in $FixtureClasses){
    $rel='qa-classes/'+([string]$row.path).Replace('\','/')
    @{path=$rel;bytes=(Get-Item -LiteralPath (Join-Path $OwnedRoot $rel)).Length;sha256=$row.sha256}
  })
  if($Classpath.Count -ne 14 -or $FixtureClasses.Count -ne 3 -or $rows.Count -gt 2048 -or ($rows|Measure-Object -Property bytes -Sum).Sum -gt 512MB){throw 'Exact bounded contained stage expected'}
  $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $rowIndex=0
  foreach($row in $rows){
    $rowIndex++
    $rel=[string]$row.path
    # Keep all original shape/bound/uniqueness checks. The fixed field label,
    # ordinal and manifest cohort identify a future failure without printing
    # raw paths, hashes, exception text or worker data.
    $cohort=if($rowIndex -le $JreRows.Count){'jre'}elseif($rowIndex -le $JreRows.Count+$Classpath.Count){'split'}else{'authored-class'}
    $failure=$null
    if($rel -cnotmatch '^((jre|split|qa-classes)/)[A-Za-z0-9._+/-]{1,226}$'){$failure='path-pattern'}
    elseif(@($rel.Split('/')|Where-Object {$_ -in @('.','..','') -or $_.EndsWith('.')}).Count){$failure='path-component'}
    elseif(!$seen.Add($rel)){$failure='duplicate-path'}
    elseif($row.sha256 -cnotmatch '^[0-9a-f]{64}$'){$failure='hash-shape'}
    elseif($row.bytes -lt 0 -or $row.bytes -gt 256MB){$failure='byte-bound'}
    if($failure){throw "Exact manifest row shape: ordinal=$rowIndex cohort=$cohort field=$failure"}
    $source=Get-Item -LiteralPath (Join-Path $OwnedRoot $rel) -Force
    if($source.PSIsContainer -or ($source.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $source.Length -ne $row.bytes -or (Get-FileHash -LiteralPath $source.FullName).Hash.ToLowerInvariant() -cne $row.sha256){throw 'Exact original stage bytes'}
    $target=Join-Path $stage $rel
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force|Out-Null
    Copy-Item -LiteralPath $source.FullName -Destination $target -ErrorAction Stop
    if((Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant() -cne $row.sha256){throw 'Exact contained copy bytes'}
  }
  $encoded=[Text.Encoding]::ASCII
  $lines=@($rows|Sort-Object path -CaseSensitive|ForEach-Object {"$($_.path)`t$($_.bytes)`t$($_.sha256)"})
  $bytes=$encoded.GetBytes(($lines -join "`n")+"`n")
  $f=[IO.File]::Open($manifest,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try{$f.Write($bytes,0,$bytes.Length)}finally{$f.Dispose()}
  # No inherited access is given to the AppContainer on parent directories.
  foreach($ancestor in @($OwnedRoot,(Join-Path $OwnedRoot 'worker-evidence'))){
    & icacls.exe $ancestor /grant:r "*${appSid}:(X)"|Out-Null
    if($LASTEXITCODE -ne 0){throw 'Exact noninheriting AppContainer traversal failed'}
  }
  # The controller validates every object using exact protected ACL, owner
  # and SHA/size/path. Files have noninheritable entries; directories explicit
  # propagating entries. No extra principals, no writable AppContainer assets.
  foreach($object in @((Get-Item -LiteralPath $stage))+@(Get-ChildItem -LiteralPath $stage -Recurse -Force)){
    if($object.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Ordinary stage objects required'}
    $inherit=if($object.PSIsContainer){'(OI)(CI)'}else{''}
    & icacls.exe $object.FullName /inheritance:r /grant:r "*S-1-5-18:${inherit}F" "*S-1-5-32-544:${inherit}F" "*${WorkerSid}:${inherit}F" "*${appSid}:${inherit}RX"|Out-Null
    if($LASTEXITCODE -ne 0){throw 'Exact contained stage protected DACL failed'}
    & icacls.exe $object.FullName /setowner "*$WorkerSid"|Out-Null
    if($LASTEXITCODE -ne 0){throw 'Exact contained stage worker owner failed'}
  }
  return @{manifestSha=(Get-FileHash -LiteralPath $manifest).Hash.ToLowerInvariant();java=(Join-Path $stage 'jre/bin/java.exe');proxy=$proxy;appSid=$appSid;rows=$rows}
}
