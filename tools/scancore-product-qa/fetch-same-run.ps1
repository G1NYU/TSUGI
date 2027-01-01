# Exact same-run artifact transfer. Source and digest from outputs of guarded jobs.
param([Parameter(Mandatory)][string]$Id,[Parameter(Mandatory)][string]$Name,[Parameter(Mandatory)][string]$Digest,[Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
$Digest=$Digest -replace '^sha256:',''
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or $Id -cnotmatch '^[1-9][0-9]+$' -or $Digest -cnotmatch '^[0-9a-f]{64}$' -or $env:GITHUB_SHA -cnotmatch '^[0-9a-f]{40}$' -or $env:GITHUB_RUN_ID -cnotmatch '^[1-9][0-9]+$') {throw 'Exact same-run artifact pins required'}
if ($Name -cnotin @('renderer-115','reader-redo-115-same-run','scancore-115-runtime','native-115','helper-115','private-115-UNACCEPTED')) {throw 'Unknown candidate artifact name'}
if (Test-Path -LiteralPath $Destination) {throw 'Fresh immutable artifact destination required'}
$meta=gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts/$Id" | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or [string]$meta.id -cne $Id -or $meta.name -cne $Name -or $meta.digest -cne "sha256:$Digest" -or $meta.expired -or [string]$meta.workflow_run.id -cne $env:GITHUB_RUN_ID -or $meta.workflow_run.head_sha -cne $env:GITHUB_SHA -or $meta.size_in_bytes -lt 1 -or $meta.size_in_bytes -gt 2GB) {throw 'Wrong immutable artifact'}
$zip=Join-Path $env:RUNNER_TEMP "$Name-$Id.zip"
if (Test-Path -LiteralPath $zip) {throw 'Fresh immutable archive path required'}
curl.exe --fail --location --silent --show-error --retry 2 -H "Authorization: Bearer $env:GH_TOKEN" -H "Accept: application/vnd.github+json" -o $zip "https://api.github.com/repos/$env:GITHUB_REPOSITORY/actions/artifacts/$Id/zip"
if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $zip).Length -ne $meta.size_in_bytes -or (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -cne $Digest) {throw 'Exact artifact archive mismatch'}
# Zip extraction owns only fresh runner directory; reject all unsafe aliases/links/duplicates first.
$env:TSUGI_QA_ARTIFACT_ZIP=$zip
$env:TSUGI_QA_ARTIFACT_DEST=$Destination
@'
import os,pathlib,re,stat,zipfile
zpath=pathlib.Path(os.environ['TSUGI_QA_ARTIFACT_ZIP'])
dest=pathlib.Path(os.environ['TSUGI_QA_ARTIFACT_DEST'])
with zipfile.ZipFile(zpath) as z:
    seen=set();total=0
    for row in z.infolist():
        n=row.filename.rstrip('/')
        assert n and not re.search(r'[\\:\x00-\x1f]',n) and all(c not in ('','.','..') for c in n.split('/')) and n.casefold() not in seen and not stat.S_ISLNK(row.external_attr>>16),'unsafe artifact member'
        seen.add(n.casefold());total+=row.file_size
        assert total<=4*1024**3 and len(seen)<=30000,'bounded artifact'
    assert z.testzip() is None,'artifact CRC'
    z.extractall(dest)
'@ | python -
if ($LASTEXITCODE -ne 0) {throw 'Immutable artifact safe extraction failed'}
Remove-Item Env:TSUGI_QA_ARTIFACT_ZIP,Env:TSUGI_QA_ARTIFACT_DEST
