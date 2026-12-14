# Compile only the validated application payload. No source compilation here.
param(
    [Parameter(Mandatory)][string]$PortableZip,
    [Parameter(Mandatory)][string]$OutputDir,
    [Parameter(Mandatory)][string]$Compiler,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [string]$AcceptedEvaluationManifest,
    [string]$AcceptedBetaManifest
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($AcceptedEvaluationManifest -and $AcceptedBetaManifest) { throw 'Choose exactly one accepted artifact contract' }
$displayVersion = $Version
$releaseTag = "v$Version"
$zip = (Resolve-Path -LiteralPath $PortableZip).Path
$compilerPath = (Resolve-Path -LiteralPath $Compiler).Path
$out = (New-Item -ItemType Directory -Path $OutputDir -Force).FullName
if (Get-ChildItem -LiteralPath $out -Force | Select-Object -First 1) { throw 'Installer output directory must be empty' }
$stage = Join-Path ([IO.Path]::GetTempPath()) ('tsugi-installer-' + [Guid]::NewGuid().ToString('N'))
try {
    $expectedCommit = $env:GITHUB_SHA
    $expectedRun = $env:GITHUB_RUN_ID
    $expectedAttempt = $env:GITHUB_RUN_ATTEMPT
    $expectedRef = $env:GITHUB_REF
    if ($AcceptedEvaluationManifest) {
        $approved = Get-Content -LiteralPath $AcceptedEvaluationManifest -Raw | ConvertFrom-Json
        if ($approved.tag -cne "v$Version" -or $approved.commit -cnotmatch '^[0-9a-f]{40}$' -or $approved.run_id -cnotmatch '^[1-9][0-9]{0,19}$' -or $approved.run_attempt -cnotmatch '^[1-9][0-9]{0,19}$' -or $approved.ref -cne 'refs/heads/research/app-wide-polish' -or $approved.sha256 -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid accepted evaluation identity' }
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $approved.sha256) { throw 'Accepted evaluation checksum mismatch' }
        $expectedCommit = $approved.commit
        $expectedRun = $approved.run_id
        $expectedAttempt = $approved.run_attempt
        $expectedRef = $approved.ref
    }
    if ($AcceptedBetaManifest) {
        $beta = Get-Content -LiteralPath $AcceptedBetaManifest -Raw | ConvertFrom-Json
        if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or
            $env:GITHUB_REF -cne 'refs/heads/release-preparation/v0.9.0-beta.1' -or
            $env:GITHUB_SHA -cnotmatch '^[0-9a-f]{40}$' -or $env:GITHUB_RUN_ID -cnotmatch '^[1-9][0-9]{0,19}$' -or
            $env:GITHUB_RUN_ATTEMPT -cnotmatch '^[1-9][0-9]{0,19}$' -or
            $beta.repository -cne $env:GITHUB_REPOSITORY -or
            $beta.tag -cne 'v0.9.0-beta.1' -or $Version -cne '0.9.0' -or
            $beta.windows_version -cne $Version -or $beta.display_version -cne '0.9.0-beta.1' -or
            $beta.commit -cne 'd1d368cb084d233f96e4aa3d53059505a1c0c2f5' -or
            $beta.run_id -cne '49243693765' -or $beta.run_attempt -cne '1' -or
            $beta.ref -cne 'refs/heads/research/roadmap-windows-candidate' -or
            $beta.portable_payload_sha256 -cne '42b608c2a36ed98ad869a365c5f47446dcbd562794d7aa86dc81595498116610') {
            throw 'Invalid accepted beta payload contract'
        }
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $beta.portable_payload_sha256) {
            throw 'Accepted beta payload checksum mismatch'
        }
        $releaseTag = $beta.tag
        $displayVersion = $beta.display_version
        $expectedCommit = $beta.commit
        $expectedRun = $beta.run_id
        $expectedAttempt = $beta.run_attempt
        $expectedRef = $beta.ref
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $stage)
    $identity = Get-Content -LiteralPath (Join-Path $stage 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    if ($AcceptedEvaluationManifest -and
        ($identity.evaluation -cne 'polish-refract' -or $identity.base_artifact_id -cne '15631193337' -or
         (Test-Path -LiteralPath (Join-Path $stage 'data')) -or
         (Test-Path -LiteralPath (Join-Path $stage 'current/resident-music-runtime')))) {
        throw 'Not the clean standard evaluation payload'
    }
    if ($identity.repository -cne $env:GITHUB_REPOSITORY -or $identity.commit -cne $expectedCommit -or $identity.run_id -cne $expectedRun -or $identity.run_attempt -cne $expectedAttempt -or $identity.ref -cne $expectedRef -or $identity.architecture -cne 'windows-x64' -or $identity.package_format -ne 1) {
        throw 'Installer payload does not match the validated build'
    }
    foreach ($name in @('current/Tsugi.exe','current/web/index.html','current/read-launcher/fetch-read-tools.ps1','current/read-launcher/TsugiReadLauncher.class','current/vault-tools/aria2-next.exe','current/media-tools/ffmpeg.exe','current/media-tools/ffprobe.exe','current/music-tools/yt-dlp.exe','current/music-tools/deno.exe','current/music-tools/MUSIC-TOOLS-SHA256SUMS.txt','LICENSE','BUILD-INFO.json','.portable')) {
        if (-not (Test-Path -LiteralPath (Join-Path $stage $name) -PathType Leaf)) { throw "Missing validated payload file $name" }
    }
    if (Test-Path -LiteralPath (Join-Path $stage 'current/read-tools')) { throw 'Unexpected upstream reading runtime in distributable payload' }
    [IO.File]::WriteAllText((Join-Path $stage '.tsugi-installed'), "TSUGI-INSTALLATION-1" + [char]10, [Text.UTF8Encoding]::new($false))
    @'
TSUGI WINDOWS INSTALLATION

Launch TSUGI from the Start menu. The selected installation folder contains
the application and its bundled tools. Preferences, libraries, history,
backups and default downloads are under %LOCALAPPDATA%\TSUGI.
The Vault download folder can be changed from the application.

Choose Install for all users (administrator approval) to install into
Program Files or another protected local folder. Install for me only is
available without elevation and defaults to your user Programs directory.
Both modes allow a custom suitable local folder on another drive. Start
TSUGI normally from the shortcut; administrator rights are not required
for ordinary application use.

Read downloads its verified Java/server runtime into
%LOCALAPPDATA%\TSUGI\read-tools on first setup, even when TSUGI is installed
in Program Files. Internet access and sufficient space are required.

Upgrading in the same folder preserves user data. Uninstall from Windows
Settings or the Start menu. The uninstaller leaves personal data, downloads
and the per-user Reader runtime alone. To switch installation mode or move
the program to another drive, uninstall the existing copy first, then
reinstall. Your user data stays in its original location.

TSUGI now uses a dedicated Windows taskbar identity. If an older pinned
shortcut still shows the AIOStreams name or icon, unpin that old shortcut
and pin TSUGI again from the updated Start menu. Upgrades preserve your
personal taskbar pins and do not reset the Windows icon cache.

Previous portable builds keep their own data folders. This installer does
not copy or delete them. Retain the original and use the supported backup/
restore features to migrate data you want to keep.

The executable and installer are unsigned. Verify the published SHA-256.
'@ | Set-Content -LiteralPath (Join-Path $stage 'README-INSTALL.txt') -Encoding utf8
    if ($AcceptedBetaManifest) {
        $readme = Join-Path $stage 'README-INSTALL.txt'
        $body = Get-Content -LiteralPath $readme -Raw
        ("TSUGI 0.9 Beta 1 for Windows x64 (" + $releaseTag + ")"+[Environment]::NewLine+[Environment]::NewLine+$body) |
            Set-Content -LiteralPath $readme -Encoding utf8
    }
    $script = (Resolve-Path (Join-Path $PSScriptRoot '../installer/tsugi.iss')).Path
    $compilerArguments = @("/DStageDir=$stage", "/DOutputDir=$out", "/DAppVersion=$displayVersion")
    if ($AcceptedBetaManifest) { $compilerArguments += "/DWindowsVersion=$Version" }
    & $compilerPath @compilerArguments $script
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup compiler failed: $LASTEXITCODE" }
    $exe = Join-Path $out 'Tsugi-windows-x64-setup.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'No installer output' }
    $hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  Tsugi-windows-x64-setup.exe" | Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Encoding ascii
    $installerInfo = [ordered]@{
        repository = $identity.repository
        commit = $identity.commit
        run_id = $identity.run_id
        run_attempt = $identity.run_attempt
        tag = $releaseTag
        architecture = 'windows-x64'
        portable_payload_sha256 = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
        installer_sha256 = $hash
    }
    if ($AcceptedBetaManifest) {
        $versionInfo = (Get-Item -LiteralPath $exe).VersionInfo
        # Inno replaces a fixed-length string field; its unused bytes remain ASCII spaces.
        $product = ([string]$versionInfo.ProductVersion).TrimEnd([char]32)
        $file = ([string]$versionInfo.FileVersion).TrimEnd([char]32)
        $numericProduct = "$($versionInfo.ProductMajorPart).$($versionInfo.ProductMinorPart).$($versionInfo.ProductBuildPart).$($versionInfo.ProductPrivatePart)"
        $numericFile = "$($versionInfo.FileMajorPart).$($versionInfo.FileMinorPart).$($versionInfo.FileBuildPart).$($versionInfo.FilePrivatePart)"
        if ($product -cne $displayVersion -or $file -cne $displayVersion -or
            $numericProduct -cne "$Version.0" -or $numericFile -cne "$Version.0") {
            throw "Beta installer PE version metadata mismatch (product='$product' $numericProduct, file='$file' $numericFile)"
        }
        Write-Host "PASS: beta setup PE product and file version are '$product' ($numericProduct)."
        $installerInfo.windows_version = $Version
        $installerInfo.display_version = $displayVersion
        $installerInfo.packaging_commit = $env:GITHUB_SHA
        $installerInfo.packaging_run_id = $env:GITHUB_RUN_ID
        $installerInfo.packaging_run_attempt = $env:GITHUB_RUN_ATTEMPT
    }
    $installerInfo | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'INSTALLER-INFO.json') -Encoding utf8
    Write-Host "PASS: compiled installer for exact validated payload. SHA256=$hash"
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
