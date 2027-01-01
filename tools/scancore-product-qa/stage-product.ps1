# Fresh exact v1.1.15 private stage; immutable predecessor provides only unchanged independent
# bundled tools and previously verified inert transition stubs/license notices, never app/runtime/profile.
param([Parameter(Mandatory)][string]$Native,[Parameter(Mandatory)][string]$Renderer,[Parameter(Mandatory)][string]$PreviousZip,[Parameter(Mandatory)][string]$Stage)
$ErrorActionPreference='Stop'
if (-not (& packages/desktop/scripts/assert-reader-scancore-private.ps1)) {throw 'Exact private product guard refused'}
$Native=(Resolve-Path -LiteralPath $Native).Path;$Renderer=(Resolve-Path -LiteralPath $Renderer).Path;$PreviousZip=(Resolve-Path -LiteralPath $PreviousZip).Path
if ((Get-Item -LiteralPath $PreviousZip).Length -ne 380027576 -or (Get-FileHash -LiteralPath $PreviousZip).Hash.ToLowerInvariant() -cne 'a9add3cb71d6ea4b8779ac47f3d0f4b7eafeb0c207319f9bad87528d1cb3eef4') {throw 'Exact previous v1.1.14 ZIP required'}
git diff --exit-code 9b6ba26e4d35b3d7ba850907efcc5a0d04dce29e HEAD -- packages/desktop/scripts/fetch-music-tools.ps1 packages/desktop/scripts/verify-music-tools.ps1 packages/desktop/scripts/fetch-vault-tools.ps1 packages/desktop/scripts/build-media-tools.sh tools/reader-cutover-lab/TsugiReadLauncher.java tools/reader-cutover-lab/fetch-read-tools.ps1 tools/reader-cutover-lab/license-review
if ($LASTEXITCODE -ne 0) {throw 'Cannot reuse independent tools/inert stubs/license bytes after changed source'}
$r=Get-Content -LiteralPath (Join-Path $Native 'NATIVE-READER-BUILD-RECEIPT.json') -Raw|ConvertFrom-Json
if ($r.commit -cne $env:GITHUB_SHA -or $r.ref -cne $env:GITHUB_REF -or [string]$r.run_id -cne $env:GITHUB_RUN_ID -or [string]$r.run_attempt -cne $env:GITHUB_RUN_ATTEMPT -or $r.releaseVersion -cne '1.1.15' -or $r.policy_catalog_sha256 -cne $env:TSUGI_NATIVE_READER_POLICY_CATALOG_SHA256 -or $r.scancore_manifest_sha256 -cne '3c6622b028db43029da936639a1c7d76d1532ea88e0c227b66b04d5b53d0cef5' -or $r.redo_manifest_sha256 -cnotmatch '^[0-9a-f]{64}$' -or $r.renderer_artifact_sha256 -cne ($env:RENDERER_DIGEST -replace '^sha256:','') -or [string]$r.renderer_artifact -cne $env:RENDERER_ID -or $r.renderer_source_commit -cne $env:GITHUB_SHA) {throw 'Native build receipt mismatch'}
$exe=Join-Path $Native 'Tsugi.exe'
if ((Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant() -cne $r.exe_sha256 -or (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -cne '1.1.15' -or (Get-FileHash -LiteralPath (Join-Path $Native 'reader-redo-source/PACKAGE-MANIFEST.json')).Hash.ToLowerInvariant() -cne $r.redo_manifest_sha256) {throw 'Exact app/Redo bytes mismatch'}
if (Test-Path -LiteralPath $Stage) {throw 'Fresh stage required'}
$root=(New-Item -ItemType Directory -Path $Stage).FullName
$current=(New-Item -ItemType Directory -Path (Join-Path $root 'current')).FullName
New-Item -ItemType File -Path (Join-Path $root '.portable')|Out-Null
Copy-Item -LiteralPath LICENSE -Destination $root
Copy-Item -LiteralPath $exe -Destination $current
Get-ChildItem -LiteralPath $Native -File -Filter '*.dll'|ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $current}
foreach ($n in @('licenses','vulkan','reader-runtime','reader-policies','reader-redo','reader-redo-source','reader-scancore-runtime')) {Copy-Item -LiteralPath (Join-Path $Native $n) -Destination $current -Recurse}
Copy-Item -LiteralPath packages/desktop/THIRD-PARTY.md -Destination $current
if (!(Test-Path -LiteralPath (Join-Path $Renderer 'index.html') -PathType Leaf)) {throw 'Missing exact renderer'}
Copy-Item -LiteralPath $Renderer -Destination (Join-Path $current 'web') -Recurse
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead($PreviousZip)
try {
  $selected=@($archive.Entries|Where-Object {$_.FullName -cmatch '^current/(music-tools|vault-tools|media-tools|read-launcher|reader-licenses)/' -and -not $_.FullName.EndsWith('/')})
  $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  if ($selected.Count -lt 5) {throw 'Missing exact independent tool/stub/license files'}
  foreach ($entry in $selected) {
    $path=$entry.FullName.Substring('current/'.Length)
    if ($path -match '[\\:]|(^|/)\.\.?(/|$)' -or -not $seen.Add($path)) {throw 'Unsafe or duplicate predecessor independent file path'}
    $out=Join-Path $current $path
    New-Item -ItemType Directory -Path (Split-Path -Parent $out) -Force|Out-Null
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$out,$false)
  }
} finally {$archive.Dispose()}
foreach ($n in @('read-tools','reader-mango','data','webview2','scancore-fixture','hostile-probe.jar','fixture.jar')) {if (Test-Path -LiteralPath (Join-Path $current $n)) {throw 'Legacy/user/fixture payload prohibited'}}
$class=(Get-FileHash -LiteralPath (Join-Path $current 'read-launcher/TsugiReadLauncher.class')).Hash.ToLowerInvariant()
$script=(Get-FileHash -LiteralPath (Join-Path $current 'read-launcher/fetch-read-tools.ps1')).Hash.ToLowerInvariant()
# verify-kai-stage independently validates exact shared runtime/policy/license manifest,
# actual source-pinned Redo JAR and Scancore file inventory, inert setup and normal helper.
@{stub_class_sha256=$class;stub_script_sha256=$script;exe_sha256=$r.exe_sha256;redo_manifest_sha256=$r.redo_manifest_sha256;scancore_manifest_sha256=$r.scancore_manifest_sha256;policy_catalog_sha256=$r.policy_catalog_sha256;source_commit=$env:GITHUB_SHA;run=$env:GITHUB_RUN_ID;previous_zip_sha256='a9add3cb71d6ea4b8779ac47f3d0f4b7eafeb0c207319f9bad87528d1cb3eef4';research_only=$true} | ConvertTo-Json | Set-Content -LiteralPath 'NATIVE-READER-PACKAGE-RECEIPT.json' -Encoding utf8
