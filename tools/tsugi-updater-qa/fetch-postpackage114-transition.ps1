[CmdletBinding()]
param([Parameter(Mandatory)][string]$Root,[Parameter(Mandatory)][string]$Pins)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI'){throw 'Hosted QA only'}
$all=Get-Content -LiteralPath $Pins -Raw|ConvertFrom-Json
$p=$all.candidate
if($all.repository -cne $env:GITHUB_REPOSITORY -or $all.releaseVersion -cne '1.1.14' -or $p.name -cne 'tsugi-v1.1.14-private-UNACCEPTED-package' -or $p.id -lt 1 -or $p.size -lt 1 -or $p.run -lt 1 -or $p.ref -notmatch '^refs/heads/research/tsugi-1\.1\.14-test$'){throw 'Unfilled or unexpected exact candidate pin'}
foreach($value in @($p.commit,$p.source_parent,$p.tree,$p.source_tree)){if($value -cnotmatch '^[0-9a-f]{40}$'){throw 'Missing exact commit pin'}}
foreach($value in @($p.sha256,$p.exe_sha256,$p.native.receipt_sha256,$p.native.java_sha256,$p.helper.exe_sha256,$p.helper.receipt_sha256)){if($value -cnotmatch '^[0-9a-f]{64}$'){throw 'Missing exact archive/asset pin'}}
if($null -eq $p.setup_sha256 -or $null -eq $p.zip_sha256){
 if($p.inner_hashes_from_pinned_outer -isnot [bool] -or !$p.inner_hashes_from_pinned_outer -or $null -ne $p.setup_sha256 -or $null -ne $p.zip_sha256){throw 'Inner pin derivation must be explicitly opted in for both exact assets'}
}else{foreach($value in @($p.setup_sha256,$p.zip_sha256)){if($value -cnotmatch '^[0-9a-f]{64}$'){throw 'Invalid independent inner asset pin'}}}
$run=gh api "repos/$env:GITHUB_REPOSITORY/actions/runs/$($p.run)"|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or $run.id -ne $p.run -or $run.run_attempt -ne $p.run_attempt -or $run.head_sha -cne $p.commit -or $run.head_branch -cne $p.ref.Substring('refs/heads/'.Length) -or $run.event -cne 'push' -or $run.status -cne 'completed' -or $run.conclusion -cne 'success' -or $run.repository.full_name -cne $env:GITHUB_REPOSITORY){throw 'Wrong immutable candidate workflow provenance'}
$product=gh api "repos/$env:GITHUB_REPOSITORY/git/commits/$($p.source_parent)"|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or $product.sha -cne $p.source_parent -or $product.tree.sha -cne $p.source_tree){throw 'Wrong immutable product tree'}
$marker=gh api "repos/$env:GITHUB_REPOSITORY/git/commits/$($p.commit)"|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or $marker.sha -cne $p.commit -or $marker.tree.sha -cne $p.tree -or $marker.parents.Count -ne 1 -or $marker.parents[0].sha -cne $p.source_parent -or $product.parents.Count -ne 2 -or $product.parents[0].sha -cne 'cae1d31e1a1321c03dc109e8d0db364d9d294e97' -or $product.parents[1].sha -cne '0b48d678c7987c77bb34c103d3036ac1b8443c9a' -or $product.tree.sha -cne '37b6aabe9779c18b37089dfd643cdc3914296182'){throw 'Wrong immutable marker tree or parent'}
if($p.redo.id -lt 1 -or $p.redo.size -lt 1 -or $p.redo.name -cne 'reader-redo-diagnostics-shared-jre' -or $p.redo.run -lt 1 -or $p.redo.commit -cnotmatch '^[0-9a-f]{40}$' -or $p.redo.digest -cnotmatch '^[0-9a-f]{64}$' -or $p.redo.manifest_sha256 -cnotmatch '^[0-9a-f]{64}$'){throw 'Unfilled exact Redo producer pin'}
$redoRun=gh api "repos/$env:GITHUB_REPOSITORY/actions/runs/$($p.redo.run)"|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or $redoRun.id -ne $p.redo.run -or $redoRun.head_sha -cne $p.redo.commit -or $redoRun.status -cne 'completed' -or $redoRun.conclusion -cne 'success'){throw 'Wrong immutable successful Redo producer'}
$redoMeta=gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts/$($p.redo.id)"|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or $redoMeta.id -ne $p.redo.id -or $redoMeta.name -cne $p.redo.name -or $redoMeta.size_in_bytes -ne $p.redo.size -or $redoMeta.digest -cne "sha256:$($p.redo.digest)" -or $redoMeta.workflow_run.id -ne $p.redo.run -or $redoMeta.workflow_run.head_sha -cne $p.redo.commit -or $redoMeta.expired){throw 'Wrong immutable Redo producer metadata'}
foreach($row in @($p.native,$p.helper,$p.renderer,$p.browser)){
 if($row.id -lt 1 -or !$row.name -or $row.digest -cnotmatch '^sha256:[0-9a-f]{64}$'){throw 'Missing exact producer artifact'}
 $m=gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts/$($row.id)"|ConvertFrom-Json
 if($LASTEXITCODE -ne 0 -or $m.id -ne $row.id -or $m.name -cne $row.name -or $m.digest -cne $row.digest -or $m.workflow_run.id -ne $p.run -or $m.workflow_run.head_sha -cne $p.commit -or $m.expired){throw 'Wrong same-run immutable producer metadata'}
 if($row.PSObject.Properties['size'] -and $m.size_in_bytes -ne $row.size){throw 'Wrong same-run producer archive size'}
}
$m=gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts/$($p.id)"|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or $m.id -ne $p.id -or $m.name -cne $p.name -or $m.digest -cne "sha256:$($p.sha256)" -or $m.size_in_bytes -ne $p.size -or $m.expired -or $m.workflow_run.id -ne $p.run -or $m.workflow_run.head_sha -cne $p.commit){throw 'Wrong same-run immutable package metadata'}
if(Test-Path -LiteralPath $Root){throw 'Fresh fixture root required'}
New-Item -ItemType Directory -Path $Root|Out-Null
$zip=Join-Path $Root 'package.zip'
curl.exe --fail --location --silent --show-error --retry 2 -H "Authorization: Bearer $env:GH_TOKEN" -H "Accept: application/vnd.github+json" -o $zip "https://api.github.com/repos/$env:GITHUB_REPOSITORY/actions/artifacts/$($p.id)/zip"
if($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $zip).Length -ne $p.size -or (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -cne $p.sha256){throw 'Exact package archive mismatch'}
python (Join-Path $PSScriptRoot 'transition-package114-extract.py') $Root $Pins
if($LASTEXITCODE -ne 0){throw 'Candidate receipt validation failed'}
