param([Parameter(Mandatory)][string]$Compiler)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_REPOSITORY -cne 'G1NYU/TSUGI' -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REF -cne 'refs/heads/review/tsugi-native-installer-design') {
    throw 'Only run the non-installable Setup fixture on the dedicated disposable review runner.'
}
$out = New-Item -ItemType Directory -Force (Join-Path $env:RUNNER_TEMP 'tsugi-manual-wizard-review')
$fixture = New-Item -ItemType Directory -Force (Join-Path $env:RUNNER_TEMP ('tsugi-inert-fixture-' + [guid]::NewGuid()))
$stage = New-Item -ItemType Directory (Join-Path $fixture.FullName 'stage')
$setupOut = New-Item -ItemType Directory (Join-Path $fixture.FullName 'setup')
$target = Join-Path $fixture.FullName 'must-not-install'
$log = Join-Path $out.FullName 'wizard.log'
try {
    # No usable app, real release payload, or executable is present in this fixture.
    $current = New-Item -ItemType Directory (Join-Path $stage.FullName 'current')
    'Inert text, not an executable' | Set-Content -LiteralPath (Join-Path $current.FullName 'Tsugi.exe')
    foreach ($bundle in @('music-tools', 'vault-tools', 'media-tools', 'reader-redo')) {
        $dir = New-Item -ItemType Directory (Join-Path $current.FullName $bundle)
        'Inert fixture only' | Set-Content -LiteralPath (Join-Path $dir.FullName 'fixture.txt')
    }
    foreach ($file in @('BUILD-INFO.json','LICENSE','.tsugi-installed','README-INSTALL.txt')) {
        'Inert review fixture' | Set-Content -LiteralPath (Join-Path $stage.FullName $file)
    }
    $fontTarget = New-Item -ItemType Directory -Force (Join-Path $current.FullName 'web/native-fonts')
    Copy-Item -Path (Join-Path $PSScriptRoot '../../packages/web/public/native-fonts/*') -Destination $fontTarget.FullName
    @'
function PinToolBundle(Index: Integer; Dir: String): Boolean;
begin
  Result := False;
end;
'@ | Set-Content -LiteralPath (Join-Path $stage.FullName 'tsugi-bundle-manifest.iss')
    $script = (Resolve-Path (Join-Path $PSScriptRoot '../../packages/desktop/installer/tsugi.iss')).Path
    & $Compiler "/DStageDir=$($stage.FullName)" "/DOutputDir=$($setupOut.FullName)" '/DAppVersion=0.0.0' $script |
        Tee-Object -FilePath (Join-Path $out.FullName 'compiler.log')
    if ($LASTEXITCODE -ne 0) { throw 'Failed to compile the exact Setup script with inert files.' }
    $setup = Join-Path $setupOut.FullName 'Tsugi-windows-x64-setup.exe'
    if (-not (Test-Path -LiteralPath $setup)) { throw 'No review-only fixture Setup was built.' }
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName WindowsBase
    Add-Type -AssemblyName UIAutomationTypes
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WizardStyleProbe {
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")]
    public static extern int GetWindowLong(IntPtr hwnd, int index);
}
'@
    $desktop = [Windows.Automation.AutomationElement]::RootElement
    $desc = [Windows.Automation.TreeScope]::Descendants
    $children = [Windows.Automation.TreeScope]::Children
    $all = [Windows.Automation.Condition]::TrueCondition
    function Find-Wizard {
        foreach ($candidate in $desktop.FindAll($children, $all)) {
            if ($candidate.Current.ClassName -eq 'TWizardForm' -and -not $candidate.Current.IsOffscreen -and
                $candidate.Current.Name -match 'TSUGI') { return $candidate }
        }
    }
    function Find-Control($window, [string]$name, [bool]$button = $false) {
        foreach ($control in $window.FindAll($desc, $all)) {
            if ($control.Current.Name -match $name -and -not $control.Current.IsOffscreen -and
                (-not $button -or ($control.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $control.Current.IsEnabled))) {
                return $control
            }
        }
    }
    function Wait-Visible([scriptblock]$probe) {
        $deadline = [DateTime]::UtcNow.AddSeconds(15)
        do {
            try { $item = & $probe; if ($item) { return $item } } catch [Windows.Automation.ElementNotAvailableException] { }
            Start-Sleep -Milliseconds 100
        } while ([DateTime]::UtcNow -lt $deadline)
        throw 'Expected manual Setup control did not appear.'
    }
    function Press-Button($button) {
        $invoke = $null
        if (-not $button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
            throw 'Cannot invoke the visible wizard control.'
        }
        $invoke.Invoke()
    }
    function Capture($window, [string]$name) {
        $bounds = $window.Current.BoundingRectangle
        $bitmap = [Drawing.Bitmap]::new([int]$bounds.Width, [int]$bounds.Height)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.CopyFromScreen([int]$bounds.X, [int]$bounds.Y, 0, 0, $bitmap.Size)
            $bitmap.Save((Join-Path $out.FullName ($name + '.png')), [Drawing.Imaging.ImageFormat]::Png)
        } finally { $graphics.Dispose(); $bitmap.Dispose() }
    }
    $process = Start-Process -FilePath $setup -PassThru -ArgumentList ('/CURRENTUSER /SP- /NORESTART /DIR="' + $target + '" /LOG="' + $log + '"')
    $window = Wait-Visible { Find-Wizard }
    if (([WizardStyleProbe]::GetWindowLong([IntPtr]$window.Current.NativeWindowHandle, -16) -band 0x00C00000) -ne 0) {
        throw 'Interactive Setup still has a native title bar.'
    }
    if (Find-Control $window '^Welcome') {
        Press-Button (Wait-Visible { Find-Control $window '^&?Next' $true })
    }
    $null = Wait-Visible { Find-Control $window '^Select Destination Location$' }
    Capture $window '01-folder'
    Press-Button (Wait-Visible { Find-Control $window '^&?Next' $true })
    $null = Wait-Visible { Find-Control $window '^Select Additional Tasks$' }
    Capture $window '02-additional-tasks'
    Press-Button (Wait-Visible { Find-Control $window '^(<\s*)?&?Back' $true })
    $null = Wait-Visible { Find-Control $window '^Select Destination Location$' }
    Capture $window '03-back-to-folder'
    Press-Button (Wait-Visible { Find-Control $window '^&?Cancel$' $true })
    $yes = $null
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    do {
        foreach ($dialog in $desktop.FindAll($children, $all)) {
            if ($dialog.Current.Name -match 'Exit Setup' -and -not $dialog.Current.IsOffscreen) {
                $yes = Find-Control $dialog '^&?Yes$' $true
                if ($yes) { break }
            }
        }
        if ($yes) { Press-Button $yes; break }
        if (-not (Find-Wizard)) { break }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    while ((Find-Wizard) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 100 }
    if ((Find-Wizard) -or (Test-Path -LiteralPath (Join-Path $target 'current/Tsugi.exe'))) {
        throw 'The review fixture failed to cancel without installing.'
    }
    $logText = Get-Content -LiteralPath $log -Raw
    if ($logText -notmatch 'TSUGI private font selected: Onest' -or $logText -notmatch 'TSUGI private font selected: Outfit SemiBold') {
        throw 'Both private Setup font registrations and selections were not confirmed by the log.'
    }
    Write-Host 'PASS: compiled exact Setup source with inert fixture, title bar removed, private fonts selected, Next/Back/Cancel verified without installing.'
} finally {
    # The fixture directory contains only temporary files created above. Upload
    # logs and screenshots separately; the review-only Setup is never an artifact.
    if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $fixture.FullName -Recurse -Force -ErrorAction SilentlyContinue
}
