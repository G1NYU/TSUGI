# Exact independently source-reviewed private candidate only. No old branch assertion changes.
$ErrorActionPreference='Stop'
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/research/tsugi-1.1.15-scancore-private') {throw 'Exact hosted private Scancore branch required'}
if ($env:PRODUCT_SOURCE -cnotmatch '^[0-9a-f]{40}$' -or $env:PRODUCT_TREE -cnotmatch '^[0-9a-f]{40}$' -or $env:GITHUB_SHA -cnotmatch '^[0-9a-f]{40}$' -or $env:TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256 -cne 'e2f88b2f73b29176fa6d94e145302f24df3891148043ebab18f037ea57532f9d' -or $env:TSUGI_VERSION -cne '1.1.15') {throw 'Exact reviewed final product and policy pins required'}
if ((git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA -or (git rev-parse HEAD^).Trim() -cne $env:PRODUCT_SOURCE -or (git rev-parse "$($env:PRODUCT_SOURCE)^{tree}").Trim() -cne $env:PRODUCT_TREE -or (git show -s --format=%P HEAD).Trim() -cne $env:PRODUCT_SOURCE -or (git show -s --format=%B HEAD).Trim() -cne 'Build exact TSUGI v1.1.15 Scancore private candidate [no release]') {throw 'Wrong exact candidate ancestry'}
$changes=@(git diff --name-status HEAD^ HEAD)
if ($LASTEXITCODE -ne 0 -or $changes.Count -ne 1 -or $changes[0] -cnotmatch '^M\s+\.github/workflows/tsugi-1\.1\.15-scancore-private\.yml$') {throw 'Candidate retry marker must modify only exact workflow'}
if ((Get-FileHash -LiteralPath 'packages/desktop/reader-policies/catalog.json').Hash.ToLowerInvariant() -cne $env:TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256) {throw 'Exact approved policy bytes required'}
$catalog=Get-Content -LiteralPath 'packages/desktop/reader-policies/catalog.json' -Raw | ConvertFrom-Json
if ($catalog.schema -ne 1 -or @($catalog.entries).Count -ne 116 -or @($catalog.entries | ForEach-Object {$_.source_ids}).Count -ne 117) {throw 'Wrong exact candidate policy row/source count'}

git diff --exit-code 9b6ba26e4d35b3d7ba850907efcc5a0d04dce29e HEAD -- pnpm-lock.yaml packages/desktop/Cargo.lock
if ($LASTEXITCODE -ne 0) {throw 'Dependency lock changed'}
foreach ($name in @('TSUGI_VERSIONED_UPDATE_FIXTURE','TSUGI_MACHINE_UPDATE_FIXTURE','TSUGI_NATIVE_READER_AUTHORED_ADMISSION','TSUGI_NATIVE_READER_FIXTURE_MANIFEST_SHA256')) {
    if (Test-Path "Env:$name") {throw 'Fixture compile flag in normal candidate'}
}
$true
