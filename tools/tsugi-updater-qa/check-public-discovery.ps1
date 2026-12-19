# GitHub-hosted Windows only. Never run this against a personal installation.
# Invoke with 64-bit Windows PowerShell ("shell: powershell" in Actions).
param()
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or $PSVersionTable.PSEdition -cne 'Desktop' -or
    -not [Environment]::Is64BitProcess -or -not $env:RUNNER_TEMP) {
    throw 'This smoke needs a disposable GitHub-hosted Windows runner and 64-bit Windows PowerShell.'
}

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing
$registrySubkey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
$registry = "HKCU:\$registrySubkey"
$data = Join-Path $env:LOCALAPPDATA 'TSUGI'
if ((Test-Path -LiteralPath $registry) -or (Test-Path -LiteralPath "HKLM:\$registrySubkey") -or
    (Test-Path -LiteralPath $data)) {
    throw 'The runner is not clean. Existing TSUGI registration or user data would affect the test.'
}
$root = Join-Path $env:RUNNER_TEMP ('tsugi-public-discovery-' + [Guid]::NewGuid().ToString('N'))
$installRoot = Join-Path $root 'TSUGI discovery smoke'
New-Item -ItemType Directory -Path $root | Out-Null
Write-Host "Smoke evidence: $root"

$versions = @(
    @{
        Tag = 'v0.9.1'; Version = '0.9.1'; Commit = 'e435f0a4fb89dcde81b683c5f98beec7ec6b8be6'
        Sha256 = '531c6a1fbcc2e3a14da5941a7cbac5240de579c806fc3c8a83764dfd0dd19a8d'
        Status = 'A newer stable Tsugi release is available.'
    },
    @{
        Tag = 'v0.9.2'; Version = '0.9.2'; Commit = '5393818cc6b5aeb922fbc648c66fb94b61eb830c'
        Sha256 = 'a3b1bf1f8d31523bc5aa8f496f166e36a52f883c359599a596697b1f3c04160b'
        Status = 'This build matches the latest stable release.'
    }
)

function Assert-LatestRelease {
    $headers = @{'User-Agent' = 'TSUGI-public-discovery-smoke'; Accept = 'application/vnd.github+json'}
    $latest = Invoke-RestMethod -Uri 'https://api.github.com/repos/G1NYU/TSUGI/releases/latest' -Headers $headers -TimeoutSec 30
    if ($latest.tag_name -cne 'v0.9.2' -or $latest.draft -ne $false -or $latest.prerelease -ne $false) {
        throw 'Public Latest moved; pin a reviewed pair of published releases before reusing this smoke.'
    }
}

function Install-Baseline($version) {
    $setup = Join-Path $root ('TSUGI-' + $version.Version + '-setup.exe')
    $url = 'https://github.com/G1NYU/TSUGI/releases/download/{0}/Tsugi-windows-x64-setup.exe' -f $version.Tag
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $setup -TimeoutSec 180
    if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant() -cne $version.Sha256) {
        throw "The public $($version.Tag) setup no longer matches the verified candidate."
    }
    # This silently seeds fixture installations only. It is not the product's handoff.
    $arguments = '/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /SP- /DIR="{0}"' -f $installRoot
    $setupProcess = Start-Process -FilePath $setup -ArgumentList $arguments -WindowStyle Hidden -PassThru -Wait
    if ($setupProcess.ExitCode -ne 0) { throw "Fixture setup returned $($setupProcess.ExitCode)." }
    $entry = Get-ItemProperty -LiteralPath $registry
    $info = Get-Content -LiteralPath (Join-Path $installRoot 'BUILD-INFO.json') -Raw | ConvertFrom-Json
    if ($entry.DisplayVersion -cne $version.Version -or $entry.InstallLocation.TrimEnd('\') -ne $installRoot.TrimEnd('\') -or
        $info.repository -cne 'G1NYU/TSUGI' -or $info.commit -cne $version.Commit -or
        (Test-Path -LiteralPath (Join-Path $installRoot '.portable')) -or
        (Test-Path -LiteralPath "HKLM:\$registrySubkey")) {
        throw 'Installed identity, location or scope does not match the reviewed fixture.'
    }
}

function Wait-For([string]$Failure, [int]$Seconds, [scriptblock]$Probe) {
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    do {
        $element = & $Probe
        if ($element) { return $element }
        Start-Sleep -Milliseconds 250
    } while ($deadline.Elapsed.TotalSeconds -lt $Seconds)
    throw $Failure
}

function Find-Control($window, [string]$Name, [switch]$Button) {
    $nameCondition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::NameProperty, $Name)
    $scope = [Windows.Automation.TreeScope]::Descendants
    foreach ($element in $window.FindAll($scope, $nameCondition)) {
        if (-not $element.Current.IsOffscreen -and
            (-not $Button -or ($element.Current.IsEnabled -and
                $element.Current.ControlType -eq [Windows.Automation.ControlType]::Button))) {
            return $element
        }
    }
}

function Invoke-UpdateButton($window, [string]$Name) {
    $element = Wait-For "Cannot find enabled button: $Name." 20 { Find-Control $window $Name -Button }
    $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}

function Save-WindowPng($window, [string]$Tag) {
    $rect = $window.Current.BoundingRectangle
    if ($rect.Width -lt 1 -or $rect.Height -lt 1) { throw 'Cannot capture the real WebView2 window.' }
    $bitmap = [Drawing.Bitmap]::new([int]$rect.Width, [int]$rect.Height)
    try {
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.CopyFromScreen([int]$rect.X, [int]$rect.Y, 0, 0, $bitmap.Size)
            $bitmap.Save((Join-Path $root "$Tag-updates.png"), [Drawing.Imaging.ImageFormat]::Png)
        } finally { $graphics.Dispose() }
    } finally { $bitmap.Dispose() }
}

function Confirm-Discovery($version) {
    $exe = Join-Path $installRoot 'current\Tsugi.exe'
    # Debug, dev server and remote-page switches disable the bundled-page capability.
    $process = Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -PassThru
    $window = $null
    try {
        $hwnd = Wait-For 'The installed TSUGI window did not appear.' 45 {
            $process.Refresh()
            if ($process.HasExited) { throw "The installed app exited before discovery: $($process.ExitCode)." }
            if ($process.MainWindowHandle -ne [IntPtr]::Zero) { return $process.MainWindowHandle }
        }
        $window = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
        Invoke-UpdateButton $window 'Tsugi updates'
        Invoke-UpdateButton $window 'Check stable release'
        Wait-For "Missing installed outcome: $($version.Status)" 90 { Find-Control $window $version.Status } | Out-Null
        Wait-For 'Missing visible Latest version.' 10 { Find-Control $window 'v0.9.2' } | Out-Null
        Save-WindowPng $window $version.Tag
        Write-Host "PASS: installed $($version.Tag) ($($version.Commit)): $($version.Status)"
    } catch {
        if ($window) {
            try { Save-WindowPng $window "$($version.Tag)-failure" }
            catch { Write-Warning "Unable to capture the fixture window: $($_.Exception.Message)" }
        }
        throw
    } finally {
        $process.Refresh()
        if (-not $process.HasExited -and ((-not $process.CloseMainWindow()) -or (-not $process.WaitForExit(30000)))) {
            throw 'The test-owned TSUGI process did not close normally. The disposable runner will be discarded.'
        }
        $process.Dispose()
    }
}

Assert-LatestRelease
foreach ($version in $versions) {
    Install-Baseline $version
    Confirm-Discovery $version
}
Assert-LatestRelease
Write-Host 'PASS: public v0.9.1 discovers v0.9.2 and public v0.9.2 reports current on the bundled Windows surface.'
