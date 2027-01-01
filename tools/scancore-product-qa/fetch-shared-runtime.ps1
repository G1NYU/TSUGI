param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
$metadata=gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts/18260861785"|ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $metadata.id -ne 18260861785 -or $metadata.name -cne 'thin-native-callback-runtime-static' -or $metadata.size_in_bytes -ne 156131373 -or $metadata.digest -cne 'sha256:aedba0aea085f05ebf6f4e052a02ff45d87c7157517a1da6d171ba462c32a64a' -or $metadata.expired -or $metadata.workflow_run.id -ne 52797124786 -or $metadata.workflow_run.head_sha -cne 'ad08f42d0d565124f0895217c0539350be352b0a') {throw 'Exact shared Reader artifact not accepted'}
$zip=Join-Path $env:RUNNER_TEMP 'native-reader-shared.zip'
if ((Test-Path -LiteralPath $zip) -or (Test-Path -LiteralPath $Destination)) {throw 'Fresh shared runtime required'}
curl.exe --fail --location --silent --show-error --retry 2 -H "Authorization: Bearer $env:GH_TOKEN" -H "Accept: application/vnd.github+json" -o $zip "https://api.github.com/repos/$env:GITHUB_REPOSITORY/actions/artifacts/18260861785/zip"
if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $zip).Length -ne 156131373 -or (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -cne 'aedba0aea085f05ebf6f4e052a02ff45d87c7157517a1da6d171ba462c32a64a') {throw 'Exact shared runtime archive mismatch'}
Expand-Archive -LiteralPath $zip -DestinationPath $Destination
$env:TSUGI_QA_RUNTIME_PATH=(Resolve-Path -LiteralPath $Destination).Path
@'
import os,pathlib,sys
sys.path.insert(0,"tools/reader-cutover-lab")
from stage_native_reader_runtime import verify
verify(pathlib.Path(os.environ["TSUGI_QA_RUNTIME_PATH"]),"fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345")
'@|python -
if ($LASTEXITCODE -ne 0) {throw 'Independent shared runtime inventory mismatch'}
Remove-Item Env:TSUGI_QA_RUNTIME_PATH
