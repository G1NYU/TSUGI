param(
    [Parameter(Mandatory)][string]$PreviousPayload,
    [Parameter(Mandatory)][string]$NativeShell,
    [Parameter(Mandatory)][string]$WebRoot
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/research/tsugi-1.0.4-rc') {
    throw 'Only build this candidate on its isolated hosted runner.'
}
function Assert-FileHash($Path, $Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ine $Expected) {
        throw "Unexpected file checksum: $Path"
    }
}
Assert-FileHash $PreviousPayload 'baaacd34a8ecac8c2ab15afbbede6903c4cc63f198f4075a51e508982db38177'
Assert-FileHash $NativeShell '291f625fb2a288ee0c7ec0511ff51fc0d5286f300dfbb18defeb48f8d6632167'
$web = (Resolve-Path -LiteralPath $WebRoot).Path
foreach ($asset in @('index.html', 'design/title-motion/welcome.webm', 'design/title-motion/streaming.webm', 'licenses/magic-ui.txt')) {
    if (!(Test-Path -LiteralPath (Join-Path $web $asset) -PathType Leaf)) { throw "Renderer is missing $asset" }
}

$root = Join-Path $env:RUNNER_TEMP 'tsugi-1.0.4'
$stage = Join-Path $root 'stage'
New-Item -ItemType Directory -Path $root | Out-Null
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path -LiteralPath $PreviousPayload).Path, $stage)
$stamp = Join-Path $stage 'BUILD-INFO.json'
$info = Get-Content -LiteralPath $stamp -Raw | ConvertFrom-Json
if ($info.repository -cne $env:GITHUB_REPOSITORY -or $info.commit -cne 'c92883c260e20a66d1b13810f15db9df3a369b2f' -or $info.releaseVersion -cne '1.0.2') {
    throw 'Unexpected pinned portable payload.'
}
# Preserve the v1.0.3 shell and tooling byte-for-byte, replacing only the renderer.
Copy-Item -LiteralPath $NativeShell -Destination (Join-Path $stage 'current/Tsugi.exe') -Force
$installedWeb = (Resolve-Path -LiteralPath (Join-Path $stage 'current/web')).Path
$stageRoot = (Resolve-Path -LiteralPath $stage).Path.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
if (!$installedWeb.StartsWith($stageRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Renderer destination escaped the pinned stage.' }
Remove-Item -LiteralPath $installedWeb -Recurse -Force
Copy-Item -LiteralPath $web -Destination $installedWeb -Recurse
$info.commit = $env:GITHUB_SHA
$info.run_id = $env:GITHUB_RUN_ID
$info.run_attempt = $env:GITHUB_RUN_ATTEMPT
$info.ref = $env:GITHUB_REF
$info.releaseVersion = '1.0.4'
$info | ConvertTo-Json | Set-Content -LiteralPath $stamp -Encoding utf8
$zip = Join-Path $root 'Tsugi-windows-x64-test.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip)

$compiler = Join-Path $root 'inno'
$compilerSetup = "$compiler.exe"
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe' -OutFile $compilerSetup
Assert-FileHash $compilerSetup 'a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c'
$bootstrap = Start-Process -FilePath $compilerSetup -ArgumentList ('/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="' + $compiler + '"') -WindowStyle Hidden -Wait -PassThru
if ($bootstrap.ExitCode -ne 0) { throw 'Compiler installation failed.' }

& ./packages/desktop/scripts/build-tsugi-installer.ps1 -PortableZip $zip -OutputDir installer-output -Compiler (Join-Path $compiler 'ISCC.exe') -Version 1.0.4
$setup = 'installer-output/Tsugi-windows-x64-setup.exe'
$previous = Join-Path $root 'Tsugi-Public-v1.0.3.exe'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/G1NYU/TSUGI/releases/download/v1.0.3/Tsugi-windows-x64-setup.exe' -OutFile $previous
Assert-FileHash $previous '4f5d3501e097e0b0fb2057cce2090dc0b399c7a9562cc09c7573eec53cec3af5'

& ./packages/desktop/scripts/test-tsugi-installer.ps1 -Installer $setup -PortableZip $zip -Version 1.0.4 -PreviousInstaller $previous -PreviousVersion 1.0.3
& ./packages/desktop/scripts/test-tsugi-installer.ps1 -Installer $setup -PortableZip $zip -Version 1.0.4 -PreviousInstaller $previous -PreviousVersion 1.0.3 -AllUsers
