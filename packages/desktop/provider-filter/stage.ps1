param(
  [Parameter(Mandatory = $true)][string]$Deno,
  [Parameter(Mandatory = $true)][string]$Destination
)
$ErrorActionPreference = 'Stop'
$Deno = (Resolve-Path -LiteralPath $Deno).Path
if (Test-Path -LiteralPath $Destination) { throw 'Unexpected existing provider filter stage.' }
$target = (New-Item -ItemType Directory -Path $Destination).FullName
$work = Join-Path $env:RUNNER_TEMP 'tsugi-adguard-build'
if (Test-Path -LiteralPath $work) { throw 'Unexpected existing filter build directory.' }
New-Item -ItemType Directory -Path $work | Out-Null
$version = '6.1.0'
$revision = '675cac223dbf90f2b0baac4dd3cc892066aea746'
$archive = Join-Path $work 'tsurlfilter.tgz'
Invoke-WebRequest -UseBasicParsing -TimeoutSec 120 -Uri 'https://github.com/AdguardTeam/tsurlfilter/releases/download/tsurlfilter-v6.1.0/tsurlfilter.tgz' -OutFile $archive
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -cne '299544cebb111b132af743f02e26c810a292345144b7a955ce926f97f0162978') { throw 'AdGuard release digest mismatch.' }
$package = [ordered]@{
  name = 'tsugi-provider-filter-evaluation'
  version = '0.0.0'
  private = $true
  type = 'module'
  dependencies = @{ '@adguard/tsurlfilter' = 'file:tsurlfilter.tgz' }
}
$package | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $work 'package.json') -Encoding utf8
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'worker.mjs') -Destination (Join-Path $work 'worker.mjs')
Push-Location $work
try {
  # Evaluation-only dependency resolution. Capture the complete integrity lock
  # alongside this artifact; no dependency lifecycle scripts execute.
  npm install --package-lock-only --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/
  if ($LASTEXITCODE -ne 0) { throw 'AdGuard dependency lock resolution failed.' }
  $lock = Get-Content -LiteralPath 'package-lock.json' -Raw | ConvertFrom-Json -AsHashtable
  foreach ($entry in $lock.packages.GetEnumerator()) {
    if ($entry.Key -eq '') { continue }
    $resolved = $entry.Value.resolved
    if ($entry.Value.link -or -not $entry.Value.integrity -or
        ($resolved -cnotin @('file:tsurlfilter.tgz','file:./tsurlfilter.tgz') -and -not ([string]$resolved).StartsWith('https://registry.npmjs.org/'))) {
      throw 'Unexpected unlocked or non-registry filter dependency.'
    }
  }
  npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/
  if ($LASTEXITCODE -ne 0) { throw 'AdGuard locked dependency install failed.' }
  $installed = Get-Content -LiteralPath 'node_modules/@adguard/tsurlfilter/package.json' -Raw | ConvertFrom-Json
  if ($installed.version -cne $version -or $installed.license -cne 'GPL-3.0-only') { throw 'Unexpected installed AdGuard package.' }
  & $Deno bundle --platform=deno --packages=bundle --node-modules-dir=manual -o (Join-Path $target 'worker.mjs') worker.mjs
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $target 'worker.mjs') -PathType Leaf)) { throw 'Standalone AdGuard matcher bundle failed.' }
  Copy-Item -LiteralPath @('package.json','package-lock.json','tsurlfilter.tgz') -Destination $target
  $licenses = New-Item -ItemType Directory -Path (Join-Path $target 'licenses')
  $modules = (Resolve-Path 'node_modules').Path
  foreach ($file in Get-ChildItem -LiteralPath $modules -File -Recurse -Force | Where-Object { $_.Name -match '^(LICENSE|LICENCE|COPYING|NOTICE)(\.|$)' }) {
    $relative = [IO.Path]::GetRelativePath($modules, $file.FullName)
    $out = Join-Path $licenses.FullName $relative
    New-Item -ItemType Directory -Path (Split-Path $out -Parent) -Force | Out-Null
    Copy-Item -LiteralPath $file.FullName -Destination $out
  }
} finally { Pop-Location }

# Execute the actual bundle with the same restricted runtime flags before
# spending a Windows GUI admission run on an import or runtime error. Only
# synthetic request data is present, so the CI log may show startup errors.
$smokeInput = Join-Path $work 'smoke-input.jsonl'
$smokeOutput = Join-Path $work 'smoke-output.txt'
$smokeError = Join-Path $work 'smoke-error.txt'
$testRules = @(
  '|https://fixture.invalid/blocked|$xmlhttprequest',
  '|https://fixture.invalid/excepted|$xmlhttprequest',
  '@@|https://fixture.invalid/excepted|$xmlhttprequest'
) -join [Environment]::NewLine
$requests = @(
  @{ type = 'init'; rules = $testRules },
  @{ type = 'match'; id = 1; url = 'https://fixture.invalid/blocked'; source = 'https://fixture.invalid/'; kind = 'XmlHttpRequest'; method = 'GET' },
  @{ type = 'match'; id = 2; url = 'https://fixture.invalid/allowed'; source = 'https://fixture.invalid/'; kind = 'XmlHttpRequest'; method = 'GET' },
  @{ type = 'match'; id = 3; url = 'https://fixture.invalid/excepted'; source = 'https://fixture.invalid/'; kind = 'XmlHttpRequest'; method = 'GET' },
  @{ type = 'match'; id = 4; url = 'https://fixture.invalid/blocked'; source = ''; kind = 'XmlHttpRequest'; method = 'GET' }
) | ForEach-Object { $_ | ConvertTo-Json -Compress }
[IO.File]::WriteAllLines($smokeInput, [string[]]$requests, [Text.UTF8Encoding]::new($false))
$previousCache = $env:DENO_DIR
try {
  $env:DENO_DIR = Join-Path $work 'smoke-cache'
  $smokeArgs = @('run','--quiet','--no-config','--no-lock','--no-npm','--no-remote','--cached-only','--no-prompt',('"' + (Join-Path $target 'worker.mjs') + '"'))
  $process = Start-Process -FilePath $Deno -ArgumentList $smokeArgs -WorkingDirectory $target -RedirectStandardInput $smokeInput -RedirectStandardOutput $smokeOutput -RedirectStandardError $smokeError -PassThru
  if (-not $process.WaitForExit(30000)) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    throw 'Offline matcher smoke test timed out.'
  }
  $process.Refresh()
  Get-Content -LiteralPath $smokeError
  $replies = @(Get-Content -LiteralPath $smokeOutput | Where-Object { $_.StartsWith('TSUGI_FILTER ') } | ForEach-Object { $_.Substring(13) | ConvertFrom-Json })
  if ($process.ExitCode -ne 0 -or $replies.Count -ne 5 -or $replies[0].type -cne 'ready' -or
      $replies[0].version -cne $version -or $replies[0].rules -le 0) { throw 'Offline matcher did not initialize.' }
  $expected = @($true,$false,$false,$false)
  for ($i=1; $i -le 4; $i++) {
    if ($replies[$i].type -cne 'decision' -or $replies[$i].id -ne $i -or $replies[$i].block -ne $expected[$i-1]) { throw "Offline matcher fixture decision $i failed." }
  }
  Write-Host 'PASS: actual offline AdGuard bundle blocks, allows, honors exception, and preserves unknown source.'
} finally { $env:DENO_DIR = $previousCache }

# Pin public upstream Base Filter source sections by exact Git blob identity.
# Use ordinary network filtering only; no antiadblock section or script injection.
$filterRevision = '828669c21a302959b0c67d63a6836e9eb66c9ddb'
$sections = [ordered]@{
  'adservers.txt' = '69c4c6ad40c13f57188104ee9b52a97ad2006a98'
  'adservers_firstparty.txt' = '79c1670b8d5dd57a9c96484f0c83104ae23e634e'
  'general_url.txt' = '5456c4cb1814e15580b89e18a6ebeddcbc7eb0a8'
  'specific.txt' = '589ba9cd0af8fd526ecfc6f8e2af8d55046d6c33'
  'allowlist.txt' = '627bfa30a208ce3b666fdd4720f41981f19db477'
}
$sources = New-Item -ItemType Directory -Path (Join-Path $target 'filter-source')
$parts = @()
foreach ($item in $sections.GetEnumerator()) {
  $path = Join-Path $sources.FullName $item.Key
  Invoke-WebRequest -UseBasicParsing -TimeoutSec 120 -Uri "https://raw.githubusercontent.com/AdguardTeam/AdguardFilters/$filterRevision/BaseFilter/sections/$($item.Key)" -OutFile $path
  if ((git hash-object --no-filters $path).Trim() -cne $item.Value) { throw "Filter source digest mismatch: $($item.Key)" }
  $parts += [IO.File]::ReadAllText($path)
}
[IO.File]::WriteAllText((Join-Path $target 'rules.txt'), ($parts -join [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
foreach ($entry in @(
  @{ url = "https://raw.githubusercontent.com/AdguardTeam/tsurlfilter/$revision/LICENSE"; hash = 'e72bfddabc15be5718a7cc061ac10e47741d8219'; name = 'LICENSE-TSURLFILTER' },
  @{ url = "https://raw.githubusercontent.com/AdguardTeam/AdguardFilters/$filterRevision/LICENSE"; hash = 'f288702d2fa16d3cdf0035b15a9fcbc552cd88e7'; name = 'LICENSE-FILTERS' }
)) {
  $path = Join-Path $target $entry.name
  Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 -Uri $entry.url -OutFile $path
  if ((git hash-object --no-filters $path).Trim() -cne $entry.hash) { throw 'Upstream license digest mismatch.' }
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'worker.mjs') -Destination (Join-Path $target 'worker-source.mjs')
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $target 'stage-source.ps1')
@"
Standalone TSUGI experimental content filter, not an AdGuard browser extension.
AdGuard TSUrlFilter $version, GPL-3.0-only, source and build instructions:
https://github.com/AdguardTeam/tsurlfilter/tree/$revision
Exact official release archive: https://github.com/AdguardTeam/tsurlfilter/releases/tag/tsurlfilter-v6.1.0
Base Filter source: https://github.com/AdguardTeam/AdguardFilters/tree/$filterRevision/BaseFilter
See included source sections, license files, dependency lock, upstream package,
worker source and stage script. The separately invoked matcher uses the bundled
Deno runtime without network or filesystem permissions. No full extension APIs.
This evaluation resolves transitive npm dependencies once and records their
integrities; freeze the recorded lock before any stable publication.
"@ | Set-Content -LiteralPath (Join-Path $target 'README-SOURCE.txt') -Encoding utf8
Write-Host "PASS: verified and bundled AdGuard TSUrlFilter $version and pinned Base Filter source sections."
