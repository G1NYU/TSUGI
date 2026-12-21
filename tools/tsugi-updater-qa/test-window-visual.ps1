$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {
    throw 'Only run the native window render on a disposable Windows runner.'
}
$root = Join-Path $env:RUNNER_TEMP 'tsugi-window-visual-install'
$setup = Join-Path $env:RUNNER_TEMP 'tsugi-visual-baseline.exe'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/G1NYU/TSUGI/releases/download/v1.0.2/Tsugi-windows-x64-setup.exe' -OutFile $setup
$sha = '50e7ae134fa4b9284cc87537679715eaa725dafb46403541ed48070906580c1f'
if ((Get-FileHash -LiteralPath $setup).Hash -ine $sha) { throw 'Official installer checksum mismatch.' }
$install = Start-Process -FilePath $setup -ArgumentList ('/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="' + $root + '"') -WindowStyle Hidden -Wait -PassThru
if ($install.ExitCode -ne 0) { throw 'Baseline Setup failed.' }

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName UIAutomationClient
$path = Join-Path $PSScriptRoot '../../packages/desktop/app/src/tsugi_update_handoff.ps1'
$bootstrap = Join-Path (Split-Path -Parent $path) 'tsugi_update_bootstrap.ps1'
$script = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes([IO.File]::ReadAllText($bootstrap)))
$start = [Diagnostics.ProcessStartInfo]::new(
    (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'))
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.Environment['TSUGI_HANDOFF_SCRIPT'] = [Convert]::ToBase64String([IO.File]::ReadAllBytes($path))
foreach ($arg in @('-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', $script)) {
    $start.ArgumentList.Add($arg)
}
$preview = [Diagnostics.Process]::Start($start)
try {
    $config = @{ root=$root; parent=$PID; installer=$setup; sha256=$sha; tag='v1.0.2'; commit='c92883c260e20a66d1b13810f15db9df3a369b2f' } | ConvertTo-Json -Compress
    $preview.StandardInput.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($config)))
    $preview.StandardInput.Flush()
    $ready = $preview.StandardOutput.ReadLineAsync()
    if (-not $ready.Wait(12000) -or $ready.Result -cne 'READY') { throw 'Helper never painted its window.' }
    $preview.Refresh()
    $window = [Windows.Automation.AutomationElement]::FromHandle($preview.MainWindowHandle)
    if ($window.Current.Name -cne 'Updating TSUGI' -or $window.Current.IsOffscreen) { throw 'Window not visible at the READY boundary.' }
    $bounds = $window.Current.BoundingRectangle
    $scope = [Windows.Automation.TreeScope]::Descendants
    foreach ($text in @('TSUGI  /  DESKTOP UPDATE', 'v1.0.2', 'Preparing the update', 'Getting ready to close TSUGI safely.')) {
        $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $text)
        $control = $window.FindFirst($scope, $condition)
        if (-not $control -or $control.Current.IsOffscreen -or -not $bounds.Contains($control.Current.BoundingRectangle)) {
            throw "Updater label is invisible or clipped: $text"
        }
    }
    $out = Join-Path $env:RUNNER_TEMP 'tsugi-window-visual'
    New-Item -ItemType Directory -Path $out -Force | Out-Null
    $bitmap = [Drawing.Bitmap]::new([int]$bounds.Width, [int]$bounds.Height)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.CopyFromScreen([int]$bounds.Left, [int]$bounds.Top, 0, 0, $bitmap.Size)
        $bitmap.Save((Join-Path $out 'update-window.png'), [Drawing.Imaging.ImageFormat]::Png)
        Write-Host "PASS: actual window visible at READY, with uncut labels and version ($($bounds.Width)x$($bounds.Height))."
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
    # Cancellation must close the window and never start the verified EXE.
    $preview.StandardInput.Close()
    if (-not $preview.WaitForExit(5000) -or $preview.ExitCode -ne 0) { throw 'No-permit preview did not cancel cleanly.' }
    if (Get-Process -Name 'tsugi-visual-baseline' -ErrorAction SilentlyContinue) { throw 'A preview started Setup without permission.' }
    Write-Host 'PASS: closing the preview pipe did not start Setup.'
} finally {
    if (-not $preview.HasExited) { $preview.Kill() }
    $preview.Dispose()
}
