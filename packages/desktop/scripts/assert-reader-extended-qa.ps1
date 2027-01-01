# Narrow private extended Reader candidate branch only. Existing release and lab branches are unchanged.
$ErrorActionPreference='Stop'
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or $env:GITHUB_REF -cnotin @('refs/heads/research/tsugi-1.1.14-reader-extended-qa','refs/heads/research/tsugi-1.1.14-test')) {throw 'Exact extended Reader QA branch required'}
if ($env:PRODUCT_SOURCE -cnotmatch '^[0-9a-f]{40}$' -or $env:PRODUCT_TREE -cnotmatch '^[0-9a-f]{40}$' -or $env:GITHUB_SHA -cnotmatch '^[0-9a-f]{40}$' -or $env:TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256 -cne '6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472') {throw 'Exact reviewed extended product and catalogue pins required'}
if ((git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA -or (git rev-parse HEAD^).Trim() -cne $env:PRODUCT_SOURCE -or (git rev-parse "$($env:PRODUCT_SOURCE)^{tree}").Trim() -cne $env:PRODUCT_TREE -or (git rev-parse "$($env:PRODUCT_SOURCE)^1^{tree}").Trim() -cne '659d1d2683cdd7ccc2e6b3fe40271c250a649ed0') {throw 'Exact reviewed extended product ancestry required'}
$paths=@(git diff --name-only "$($env:PRODUCT_SOURCE)^1" $env:PRODUCT_SOURCE)
$expected=@('packages/desktop/scripts/assert-reader-extended-qa.ps1','packages/desktop/scripts/build-tsugi-installer.ps1','packages/desktop/scripts/verify-kai-stage.ps1','tools/reader-cutover-lab/assemble-native-transition-package.ps1','tools/reader-cutover-lab/prepare-native-reader-stage.ps1')
if ($LASTEXITCODE -ne 0 -or $paths.Count -ne $expected.Count -or @($paths|Where-Object {$expected -cnotcontains $_}).Count -ne 0) {throw 'Unexpected extended product scope'}
$repo=(git rev-parse --show-toplevel).Trim()
$catalog=Join-Path $repo 'packages/desktop/reader-policies/catalog.json'
if ((Get-FileHash -LiteralPath $catalog -Algorithm SHA256).Hash.ToLowerInvariant() -cne $env:TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256) {throw 'Extended verified catalogue bytes differ'}
$true
