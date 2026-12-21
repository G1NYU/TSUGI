if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Use an isolated hosted runner only.' }
& "$PSScriptRoot/test-handoff-worker.ps1"
$candidateVersion, $publicVersion, $publicCommit, $fixtureVersion, $fixtureCommit = switch -CaseSensitive ($env:GITHUB_REF) {
  'refs/heads/research/tsugi-0.9.7-rc' { '0.9.7', '0.9.6', '3e6ac8f2e7f2dd42e6a910ab84fbbe28813c70b1', '0.9.5', '1331cac476ccb335c25bc12267b8c8881f838f6d' }
  'refs/heads/research/tsugi-0.9.8-rc' { '0.9.8', '0.9.7', '0f4aab79afbe3e35b4ba8dbf51f1f20808dd5ba3', '0.9.6', '3e6ac8f2e7f2dd42e6a910ab84fbbe28813c70b1' }
  'refs/heads/research/tsugi-0.9.9-rc' { '0.9.9', '0.9.8', '77c691a045af4acdcd9bbfc42b9329196f0c4e8e', '0.9.7', '0f4aab79afbe3e35b4ba8dbf51f1f20808dd5ba3' }
  'refs/heads/research/tsugi-1.0.0-rc' { '1.0.0', '0.9.9', 'db75c5b387ed2688f5f205f3b0c57fd6c90b0aa4', '0.9.8', '77c691a045af4acdcd9bbfc42b9329196f0c4e8e' }
  'refs/heads/research/tsugi-automix-refill' { '1.0.1', '1.0.1', '3b7e69a5185db4e3a8d0cab7701f44566a106668', '1.0.0', '4d48a6a044cbb1a54f7b29eee29989eb881cd8f4' }
  'refs/heads/research/tsugi-1.0.2-rc' { '1.0.2', '1.0.1', '3b7e69a5185db4e3a8d0cab7701f44566a106668', '1.0.0', '4d48a6a044cbb1a54f7b29eee29989eb881cd8f4' }
  default { throw 'Unexpected updater test branch.' }
}
$headers = @{ 'User-Agent' = 'TSUGI Windows release acceptance' }
if ($env:TSUGI_QA_RELEASE_TOKEN) {
  $headers.Authorization = 'Bearer ' + $env:TSUGI_QA_RELEASE_TOKEN
  Remove-Item Env:TSUGI_QA_RELEASE_TOKEN
}
$latest = Invoke-RestMethod -Headers $headers -MaximumRedirection 0 -Uri 'https://api.github.com/repos/G1NYU/TSUGI/releases/latest'
$headers.Remove('Authorization')
if ($latest.tag_name -cne ('v'+$publicVersion) -or $latest.target_commitish -cne $publicCommit) { throw 'Unexpected public Latest release.' }
$exe = (Resolve-Path 'installer-output/Tsugi-windows-x64-setup.exe').Path
$accepted = Get-Content -LiteralPath 'installer-output/INSTALLER-INFO.json' -Raw | ConvertFrom-Json
$expectedHash = ((Get-Content -LiteralPath 'installer-output/SHA256SUMS.txt' -Raw).Trim() -split '\s+')[0]
if ($expectedHash -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash $exe).Hash.ToLowerInvariant() -cne $expectedHash) { throw 'Candidate installer hash mismatch.' }
$root = Join-Path $env:RUNNER_TEMP 'tsugi-one-click-exact-candidate'
$install = Start-Process -FilePath $exe -ArgumentList ('/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="' + $root + '"') -WindowStyle Hidden -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "Candidate installation failed: $($install.ExitCode)" }
$stamp = Join-Path $root 'BUILD-INFO.json'
$info = Get-Content -LiteralPath $stamp -Raw | ConvertFrom-Json
if ($info.releaseVersion -cne $candidateVersion -or $info.commit -cne $env:GITHUB_SHA) { throw 'Wrong candidate installed.' }
# Fixture stamp only; the candidate's installed renderer and executable are untouched.
$info.releaseVersion = $fixtureVersion
$info.commit = $fixtureCommit
$info | ConvertTo-Json | Set-Content -LiteralPath $stamp -Encoding utf8
$record = Join-Path $env:RUNNER_TEMP 'tsugi-one-click-visual'
New-Item -ItemType Directory -Path $record -Force | Out-Null
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
function Capture([string]$name) {
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bitmap = [Drawing.Bitmap]::new($b.Width,$b.Height)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($b.X,$b.Y,0,0,$b.Size)
    $bitmap.Save((Join-Path $record "$name.png"),[Drawing.Imaging.ImageFormat]::Png)
  } finally { $graphics.Dispose(); $bitmap.Dispose() }
}
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName UIAutomationClient
$desktop = [Windows.Automation.AutomationElement]::RootElement
$scope = [Windows.Automation.TreeScope]::Children
$buttonScope = [Windows.Automation.TreeScope]::Descendants
$app = Join-Path $root 'current/Tsugi.exe'
$initial = Start-Process -FilePath $app -WorkingDirectory (Split-Path -Parent $app) -PassThru
function Find-AppControl([string]$name) {
  $initial.Refresh()
  if ($initial.HasExited) { throw "TSUGI exited before showing '$name'." }
  $window = $initial.MainWindowHandle
  if ($window -eq [IntPtr]::Zero) { return }
  $appWindow = [Windows.Automation.AutomationElement]::FromHandle($window)
  $condition = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::NameProperty, $name,
    [Windows.Automation.PropertyConditionFlags]::IgnoreCase)
  $matches = $appWindow.FindAll($buttonScope, $condition)
  foreach ($match in $matches) { if ($match.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox) { return $match } }
  if ($matches.Count) { return $matches[0] }
}
function Press-AppButton([string]$name, [int]$seconds) {
  $deadline = [DateTime]::UtcNow.AddSeconds($seconds)
  do {
    $button = Find-AppControl $name
    $pattern = $null
    if ($button -and $button.Current.IsEnabled -and
        $button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
      Write-Host "Pressing $name in TSUGI."
      if ($name -ceq 'Download and install') { Capture '01-download-and-install' }
      $pattern.Invoke()
      return
    }
    Start-Sleep -Seconds 1
  } while ([DateTime]::UtcNow -lt $deadline)
  $initial.Refresh()
  if ($initial.MainWindowHandle -ne [IntPtr]::Zero) {
    $window = [Windows.Automation.AutomationElement]::FromHandle($initial.MainWindowHandle)
    $controls = foreach ($node in $window.FindAll($buttonScope,[Windows.Automation.Condition]::TrueCondition)) {
      if ($node.Current.Name) { $node.Current.Name }
    }
    Write-Host ('Visible controls: ' + (($controls | Select-Object -First 55) -join ' | '))
  }
  throw "Could not click '$name' on the isolated Windows runner."
}
# A new profile can enter Reader without adding a TMDB key or streaming account.
if (-not (Find-AppControl 'Tsugi updates')) {
  $deadline = [DateTime]::UtcNow.AddSeconds(25)
  do {
    $purpose = Find-AppControl 'Use Tsugi for'
    if ($purpose -and $purpose.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox) { break }
    Start-Sleep -Seconds 1
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($purpose -and $purpose.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox) {
    Add-Type -AssemblyName System.Windows.Forms
    $purpose.SetFocus()
    [Windows.Forms.SendKeys]::SendWait('%{DOWN}{END}{ENTER}')
    Press-AppButton 'Enter Manga & Books' 30
  }
}
Press-AppButton 'Tsugi updates' 45
Press-AppButton 'Check for updates' 40
$downloadClock = [Diagnostics.Stopwatch]::StartNew()
Press-AppButton 'Download and install' 40
$seenInstaller = $false
$setupCaptured = $false
$progressCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Updating TSUGI')
$handoffAt = $null
$deadline = [DateTime]::UtcNow.AddMinutes(6)
do {
  $initial.Refresh()
  if ($null -eq $handoffAt -and -not $initial.HasExited) {
    try {
      if (Find-AppControl 'Installing update') { $handoffAt = $downloadClock.Elapsed.TotalSeconds }
    } catch { if (-not $initial.HasExited) { throw } }
  }
  if (-not $seenInstaller -and $initial.HasExited -and (Get-Process -Name 'Tsugi-windows-x64-setup' -ErrorAction SilentlyContinue)) {
    $seenInstaller = $true
    if ($null -ne $handoffAt) {
      Write-Host ('PASS: Setup started {0:F2} seconds after observing Installing update.' -f ($downloadClock.Elapsed.TotalSeconds - $handoffAt))
    }
    Write-Host ('PASS: real Setup process started {0:F2} seconds after Download and install (including download and verification).' -f $downloadClock.Elapsed.TotalSeconds)
  }
  if ($initial.HasExited -and -not $setupCaptured) {
    $visibleStatus = $desktop.FindFirst($scope, $progressCondition)
    if ($visibleStatus -and -not $visibleStatus.Current.IsOffscreen) {
      Capture '02-visible-install-progress'
      $setupCaptured = $true
      Write-Host ('PASS: update progress was visible after TSUGI closed, at {0:F2} seconds from the download click.' -f $downloadClock.Elapsed.TotalSeconds)
    }
  }
  $currentInfo = Get-Content -LiteralPath $stamp -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json -ErrorAction SilentlyContinue
  $reopened = @(Get-Process -Name Tsugi -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $initial.Id -and $_.Path -ceq $app })
  if ($currentInfo.releaseVersion -ceq $publicVersion -and $currentInfo.commit -ceq $publicCommit -and $initial.HasExited -and $reopened.Count -gt 0) {
    if (-not $seenInstaller -or -not $setupCaptured) { throw 'New build reopened without observing both Setup and a visible progress window.' }
    $nativeLogs = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Tsugi/logs') -File -Filter '*.log' -ErrorAction Stop
    if (-not ($nativeLogs | Select-String -SimpleMatch 'TSUGI updater: handing off with a fresh release check')) {
      throw 'Native logs did not confirm the no-extra-GitHub-request handoff.'
    }
    Write-Host 'PASS: fresh release proof reused during the real Windows handoff.'
    $reopened[0].WaitForInputIdle(15000) | Out-Null
    Start-Sleep -Seconds 3
    Capture '03-automatically-reopened'
    Write-Host ('PASS: exact public {0} reopened at the same path in {1:F2} seconds; no clicks after Download and install.' -f $publicVersion, $downloadClock.Elapsed.TotalSeconds)
    exit 0
  }
  if ($initial.HasExited) {
    foreach ($window in $desktop.FindAll($scope,[Windows.Automation.Condition]::TrueCondition)) {
      if ($window.Current.Name -ceq 'TSUGI update') {
        $names = $window.FindAll($buttonScope,[Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }
        throw ('Updater error dialog: ' + ($names -join ' | '))
      }
    }
  }
  Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $deadline)
throw "One-click update did not automatically reopen the exact public build. Setup observed=$seenInstaller; previous app exited=$($initial.HasExited)."
