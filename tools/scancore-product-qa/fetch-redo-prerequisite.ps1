param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
# These values are exact workflow literals bound after successful independent producer proof,
# never accept a guessed/latest artifact. Final host source bytes compared independently.
$pin=$env:REDO_DIGEST
if ($env:REDO_ID -cnotmatch '^[1-9][0-9]+$' -or $pin -cnotmatch '^[0-9a-f]{64}$' -or $env:REDO_PRODUCER_COMMIT -cnotmatch '^[0-9a-f]{40}$' -or $env:REDO_PRODUCER_RUN -cnotmatch '^[1-9][0-9]+$' -or $env:REDO_MANIFEST -cnotmatch '^[0-9a-f]{64}$' -or $env:REDO_SIZE -cnotmatch '^[1-9][0-9]+$') {throw 'Exact reviewed Redo prerequisite pin missing'}
$run=gh api "repos/$env:GITHUB_REPOSITORY/actions/runs/$env:REDO_PRODUCER_RUN"|ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $run.head_sha -cne $env:REDO_PRODUCER_COMMIT -or $run.head_branch -cne 'research/tsugi-redo-115-host-prerequisite' -or $run.conclusion -cne 'success') {throw 'Exact successful Redo prerequisite required'}
$meta=gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts/$env:REDO_ID"|ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or [string]$meta.id -cne $env:REDO_ID -or $meta.name -cne 'reader-redo-115-host-prerequisite' -or $meta.expired -or $meta.digest -cne "sha256:$pin" -or [string]$meta.size_in_bytes -cne $env:REDO_SIZE -or [string]$meta.workflow_run.id -cne $env:REDO_PRODUCER_RUN -or $meta.workflow_run.head_sha -cne $env:REDO_PRODUCER_COMMIT) {throw 'Wrong immutable Redo prerequisite artifact'}
git diff --exit-code $env:REDO_PRODUCER_COMMIT HEAD -- LICENSE packages/desktop/scripts/read-runtime/redo packages/desktop/scripts/read-runtime/redo-host packages/desktop/scripts/read-runtime/redo-package packages/desktop/scripts/stage-redo-candidate.ps1 packages/desktop/core/src/read_engines.rs packages/desktop/core/src/read_redo.rs packages/desktop/core/src/read_redo_health_hash.rs packages/desktop/core/src/read_redo_library.rs packages/desktop/core/src/read_redo_session.rs
if ($LASTEXITCODE -ne 0) {throw 'Final product Redo host/native protocol differs from independent checked producer'}
$zip=Join-Path $env:RUNNER_TEMP 'exact-redo-prerequisite.zip'
if ((Test-Path -LiteralPath $zip) -or (Test-Path -LiteralPath $Destination)) {throw 'Fresh Redo prerequisite inputs required'}
curl.exe --fail --location --silent --show-error --retry 2 -H "Authorization: Bearer $env:GH_TOKEN" -H "Accept: application/vnd.github+json" -o $zip "https://api.github.com/repos/$env:GITHUB_REPOSITORY/actions/artifacts/$env:REDO_ID/zip"
if ($LASTEXITCODE -ne 0 -or [string](Get-Item -LiteralPath $zip).Length -cne $env:REDO_SIZE -or (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -cne $pin) {throw 'Exact Redo prerequisite bytes mismatch'}
$env:TSUGI_REDO_QA_ARCHIVE=$zip;$env:TSUGI_REDO_QA_DEST=$Destination
@'
import os,pathlib,re,stat,zipfile
with zipfile.ZipFile(os.environ['TSUGI_REDO_QA_ARCHIVE']) as z:
    seen=set();total=0
    for row in z.infolist():
        n=row.filename.rstrip('/')
        assert n and (n.split('/')[0] in ('reader-redo','reader-redo-source') or n=='REDO-RECEIPT.json') and not re.search(r'[\\:\x00-\x1f]',n) and all(c not in ('','.','..') for c in n.split('/')) and n.casefold() not in seen and not stat.S_ISLNK(row.external_attr>>16),'unsafe Redo member'
        seen.add(n.casefold());total+=row.file_size
        assert total<=512*1024*1024 and len(seen)<=2048
    assert z.testzip() is None
    z.extractall(pathlib.Path(os.environ['TSUGI_REDO_QA_DEST']))
'@|python -
if ($LASTEXITCODE -ne 0) {throw 'Exact safe Redo prerequisite unpack failed'}
Remove-Item Env:TSUGI_REDO_QA_ARCHIVE,Env:TSUGI_REDO_QA_DEST
python tools/scancore-product-qa/verify-redo-stage.py $Destination $env:REDO_MANIFEST
if ($LASTEXITCODE -ne 0) {throw 'Exact prerequisite source and runtime verification failed'}
