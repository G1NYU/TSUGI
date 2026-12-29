# Generate Setup-only ownership from the verified bundled renderer, not from installed files.
param(
  [Parameter(Mandatory)][string]$Stage,
  [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit
)
$ErrorActionPreference = 'Stop'
$stage = (Resolve-Path -LiteralPath $Stage).Path
$rendererFiles = [Collections.Generic.List[string]]::new()
foreach ($asset in (Get-ChildItem -LiteralPath (Join-Path $stage 'current/web/static') -File -Recurse -Force -ErrorAction SilentlyContinue)) {
    $relative = [IO.Path]::GetRelativePath($stage, $asset.FullName).Replace('/', '\')
    if ($relative -cmatch '^current\\web\\static\\(?:(?:js|css)\\(?:async\\)?[a-z0-9_-]+\.[0-9a-f]{10}\.(?:js|css)|licenses\.[0-9a-f]{8}\.json)$') {
        if (($relative.StartsWith('current\web\static\js\') -and -not $relative.EndsWith('.js')) -or
            ($relative.StartsWith('current\web\static\css\') -and -not $relative.EndsWith('.css'))) { continue }
        if ($relative.Length -gt 220 -or $asset.Length -gt 67108864) { throw "Renderer inventory entry exceeds safety bounds: $relative" }
        $hash = (Get-FileHash -LiteralPath $asset.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $rendererFiles.Add("$relative|$($asset.Length)|$hash")
    }
}
$rendererFiles.Sort([StringComparer]::Ordinal)
if ($rendererFiles.Count -gt 1024) { throw 'Renderer inventory exceeds its entry limit' }
$buildHash = (Get-FileHash -LiteralPath (Join-Path $stage 'BUILD-INFO.json') -Algorithm SHA256).Hash.ToLowerInvariant()
$rendererBody = (@('TSUGI-RENDERER-INVENTORY-1', $Version, $Commit, $buildHash, [string]$rendererFiles.Count) + @($rendererFiles.ToArray())) -join "`n"
$rendererBody += "`n"
if ([Text.Encoding]::UTF8.GetByteCount($rendererBody) -gt 262144) { throw 'Renderer inventory exceeds its byte limit' }
[IO.File]::WriteAllText((Join-Path $stage 'tsugi-renderer-inventory.txt'), $rendererBody, [Text.UTF8Encoding]::new($false))
