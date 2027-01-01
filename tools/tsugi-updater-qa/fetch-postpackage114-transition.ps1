[CmdletBinding()]
param([Parameter(Mandatory)][string]$Root,[Parameter(Mandatory)][string]$Pins)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI'){throw 'Hosted QA only'}
$all=Get-Content -LiteralPath $Pins -Raw|ConvertFrom-Json
$p=$all.candidate
if($all.repository -cne $env:GITHUB_REPOSITORY -or $all.releaseVersion -cne '1.1.14' -or $p.name -cne 'tsugi-v1.1.14-private-UNACCEPTED-package' -or $p.id -lt 1 -or $p.size -lt 1 -or $p.run -lt 1 -or $p.ref -notmatch '^refs/heads/research/tsugi-1\.1\.14-test$'){throw 'Unfilled or unexpected exact candidate pin'}
foreach($value in @($p.commit,$p.source_parent,$p.tree,$p.source_tree)){if($value -cnotmatch '^[0-9a-f]{40}$'){throw 'Missing exact commit pin'}}
foreach($value in @($p.sha256,$p.exe_sha256,$p.native.receipt_sha256,$p.native.java_sha256,$p.helper.exe_sha256,$p.helper.receipt_sha256,$p.policy_catalog_sha256)){if($value -cnotmatch '^[0-9a-f]{64}$'){throw 'Missing exact archive/asset pin'}}
if($null -eq $p.setup_sha256 -or $null -eq $p.zip_sha256){
 if($p.inner_hashes_from_pinned_outer -isnot [bool] -or !$p.inner_hashes_from_pinned_outer -or $null -ne $p.setup_sha256 -or $null -ne $p.zip_sha256){throw 'Inner pin derivation must be explicitly opted in for both exact assets'}
}else{foreach($value in @($p.setup_sha256,$p.zip_sha256)){if($value -cnotmatch '^[0-9a-f]{64}$'){throw 'Invalid independent inner asset pin'}}}
$run=gh api "repos/$env:GITHUB_REPOSITORY/actions/runs/$($p.run)"|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or $run.id -ne $p.run -or $run.run_attempt -ne $p.run_attempt -or $run.head_sha -cne $p.commit -or $run.head_branch -cne $p.ref.Substring('refs/heads/'.Length) -or $run.event -cne 'push' -or $run.status -cne 'completed' -or $run.conclusion -cne 'success' -or $run.repository.full_name -cne $env:GITHUB_REPOSITORY){throw 'Wrong immutable candidate workflow provenance'}
if($p.commit -cne '9b6ba26e4d35b3d7ba850907efcc5a0d04dce29e' -or $p.tree -cne '0c1f4e6aa1bce5986aa0a2f9a0f0087c91daf73d' -or $p.source_parent -cne '49a7bccecf5d03e8e6ee92e8c8d18f02e82c355f' -or $p.source_tree -cne 'f9a7ab16bbe8eff9af312bc149b561176a80463b' -or $p.policy_catalog_sha256 -cne '6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472'){throw 'Wrong exact integrated candidate identity'}
function Require-ExactCommit([string]$Sha,[string]$Tree,[string[]]$Parents) {
 $m=gh api "repos/$env:GITHUB_REPOSITORY/git/commits/$Sha"|ConvertFrom-Json
 if($LASTEXITCODE -ne 0 -or $m.sha -cne $Sha -or $m.tree.sha -cne $Tree -or $m.parents.Count -ne $Parents.Count){throw 'Wrong immutable commit tree or parent count'}
 for($i=0;$i -lt $Parents.Count;$i++){if($m.parents[$i].sha -cne $Parents[$i]){throw 'Wrong ordered immutable commit parent'}}
}
if($p.source_parents.Count -ne 2 -or $p.source_parents[0] -cne 'f7530985ebb7729301df40e62ff1f9b8b21ed872' -or $p.source_parents[1] -cne '267d1a43d944b1a19fd795dfc1e8e88d12e295b2'){throw 'Candidate ordered source-parent pins differ'}
Require-ExactCommit '9b6ba26e4d35b3d7ba850907efcc5a0d04dce29e' '0c1f4e6aa1bce5986aa0a2f9a0f0087c91daf73d' @('49a7bccecf5d03e8e6ee92e8c8d18f02e82c355f')
Require-ExactCommit '49a7bccecf5d03e8e6ee92e8c8d18f02e82c355f' 'f9a7ab16bbe8eff9af312bc149b561176a80463b' @('f7530985ebb7729301df40e62ff1f9b8b21ed872','267d1a43d944b1a19fd795dfc1e8e88d12e295b2')
Require-ExactCommit 'f7530985ebb7729301df40e62ff1f9b8b21ed872' '659d1d2683cdd7ccc2e6b3fe40271c250a649ed0' @('2e37cab1f2829f2732aba47062209cc95ae29a19')
Require-ExactCommit '267d1a43d944b1a19fd795dfc1e8e88d12e295b2' '1675ee7961bd6adebb4248e3cbb13b36ad126511' @('a57cafcd4fe3fa5bb42106edb1cb35504ad830d1')
Require-ExactCommit '2e37cab1f2829f2732aba47062209cc95ae29a19' '4491ab146250b567b50b32e2605c8df42b070ee6' @('a57cafcd4fe3fa5bb42106edb1cb35504ad830d1')
Require-ExactCommit 'a57cafcd4fe3fa5bb42106edb1cb35504ad830d1' '37b6aabe9779c18b37089dfd643cdc3914296182' @('cae1d31e1a1321c03dc109e8d0db364d9d294e97','0b48d678c7987c77bb34c103d3036ac1b8443c9a')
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
