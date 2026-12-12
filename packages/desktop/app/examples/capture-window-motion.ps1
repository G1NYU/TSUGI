param([Parameter(Mandatory)][string]$Probe,[Parameter(Mandatory)][string]$Destination,[string]$Exercise)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing.Common
Add-Type @'
using System.Runtime.InteropServices;
public static class WindowAnimationSetting {
    [StructLayout(LayoutKind.Sequential)] public struct Value { public uint Size; public int Enabled; }
    [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint size, ref Value value, uint flags);
    [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr window,int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr window);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern System.IntPtr FindWindow(string windowClass,string title);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window,out uint process);
}
'@
$original = [WindowAnimationSetting+Value]::new()
$original.Size = 8
if (-not [WindowAnimationSetting]::SystemParametersInfo(0x0048,8,[ref]$original,0)) { throw 'Cannot read runner animation settings.' }
$enabled = $original
$enabled.Enabled = 1
if (-not [WindowAnimationSetting]::SystemParametersInfo(0x0049,8,[ref]$enabled,0)) { throw 'Cannot enable runner window animations.' }

$labels = @{ 'maximize'='01-maximize'; 'minimize maximized'='02-minimize-maximized'; 'restore maximized via system command'='03-restore-maximized'; 'restore windowed'='06-restore-windowed'; 'minimize windowed'='07-minimize-windowed'; 'restore windowed via system command'='08-restore-windowed-taskbar' }
if ($Exercise) {
    $labels = @{}
    foreach ($pane in @('home','anime')) {
        foreach ($kind in @('01-maximize','02-minimize-maximized','03-restore-maximized','04-restore-windowed','05-minimize-windowed','06-restore-taskbar')) {
            $labels["$pane-$kind"] = "$pane-$kind"
        }
    }
}
$phases = @{}
$root = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$w = 224
$h = [int]($w * $root.Height / $root.Width)
$snapshot = [System.Drawing.Bitmap]::new($root.Width,$root.Height)
$capture = [System.Drawing.Graphics]::FromImage($snapshot)
$phaseFile = Join-Path $Destination 'phase.txt'
$restoreFile = Join-Path $Destination 'restore.txt'
$lastRestore = ''
$lastPhase = ''
$seenIconic = @{}
$process = $null
$exerciseProcess = $null
try {
    if ($Exercise) {
        # Hide debug consoles only. TSUGI creates and shows its own real window.
        $process = Start-Process -FilePath $Probe -ArgumentList '--remote-debugging-port','49173' -PassThru -WindowStyle Hidden
        $deadline = [DateTime]::UtcNow.AddSeconds(25)
        do {
            if ($process.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw 'Real TSUGI window did not appear.' }
            $hwnd = [WindowAnimationSetting]::FindWindow('AIOStreamsDesktop',$null)
            $owner = [uint32]0
            if ($hwnd -ne 0) { [void][WindowAnimationSetting]::GetWindowThreadProcessId($hwnd,[ref]$owner) }
            if ($owner -ne $process.Id) { Start-Sleep -Milliseconds 100 }
        } while ($owner -ne $process.Id)
        [void][WindowAnimationSetting]::SetForegroundWindow($hwnd)
        $out = Join-Path $Destination 'exercise-out.txt'
        $err = Join-Path $Destination 'exercise-error.txt'
        $exerciseProcess = Start-Process -FilePath (Get-Command node).Source -ArgumentList "`"$Exercise`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
    } else {
        # The fixture needs a real visible window on the dedicated Windows runner.
        $process = Start-Process -FilePath $Probe -PassThru -NoNewWindow
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(100)
    while (-not $process.HasExited -and (-not $exerciseProcess -or -not $exerciseProcess.HasExited)) {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'The motion exercise stalled.' }
        if ($Exercise -and (Test-Path -LiteralPath $restoreFile)) {
            $restore = Get-Content -LiteralPath $restoreFile -Raw -ErrorAction SilentlyContinue
            if ($restore -and $labels.ContainsKey($restore) -and $restore -ne $lastRestore) {
                $lastRestore = $restore
                $minPhase = if ($restore -match '^(.+)-03-') { "$($Matches[1])-02-minimize-maximized" } else { ($restore -replace '-06-restore-taskbar$','-05-minimize-windowed') }
                if (-not [WindowAnimationSetting]::IsIconic($hwnd)) {
                    Get-Content -LiteralPath $out,$err -ErrorAction SilentlyContinue
                    throw "TSUGI was not minimized at $restore; observed iconic during animation: $($seenIconic[$minPhase])."
                }
                if (-not [WindowAnimationSetting]::ShowWindowAsync($hwnd,9)) { throw "Windows could not restore TSUGI at $restore." }
                [void][WindowAnimationSetting]::SetForegroundWindow($hwnd)
            }
        }
        $phase = if (Test-Path -LiteralPath $phaseFile) { Get-Content -LiteralPath $phaseFile -Raw -ErrorAction SilentlyContinue } else { '' }
        if ($phase -match '^(\d+) (.+)$' -and $labels.ContainsKey($Matches[2])) {
            $label = $labels[$Matches[2]]
            $elapsed = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]$Matches[1]
            if ($Exercise -and $label -ne $lastPhase) { $lastPhase = $label; Write-Host "Capturing $label" }
            if ($Exercise -and [WindowAnimationSetting]::IsIconic($hwnd)) { $seenIconic[$label] = $true }
            if (-not $phases.ContainsKey($label)) { $phases[$label] = [System.Collections.Generic.List[object]]::new() }
            $frames = $phases[$label]
            if ($frames.Count -lt 12 -and $elapsed -lt 590 -and ($frames.Count -eq 0 -or $elapsed - $frames[$frames.Count-1].Time -ge 28)) {
                $capture.CopyFromScreen($root.Location,[System.Drawing.Point]::Empty,$root.Size)
                $frame = $snapshot.GetThumbnailImage($w,$h,$null,[IntPtr]::Zero)
                $frames.Add(@{ Bitmap=$frame; Time=$elapsed })
            }
        }
        Start-Sleep -Milliseconds 7
    }
    if ($Exercise) {
        $exerciseProcess.WaitForExit(3000) | Out-Null
        Get-Content -LiteralPath $out,$err -ErrorAction SilentlyContinue
        if ($exerciseProcess.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $Destination 'done.txt'))) { throw 'Real TSUGI window exercise did not pass.' }
    } else {
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "Native fixture exited $($process.ExitCode)." }
    }
    foreach ($label in ($phases.Keys | Sort-Object)) {
        $frames = $phases[$label]
        if ($frames.Count -lt 4) { throw "Only $($frames.Count) captured frames for $label." }
        $sheet = [System.Drawing.Bitmap]::new($w*4,($h+16)*[int][Math]::Ceiling($frames.Count/4.0))
        $surface = [System.Drawing.Graphics]::FromImage($sheet)
        try {
            $surface.Clear([System.Drawing.Color]::FromArgb(20,20,20))
            for ($i=0; $i -lt $frames.Count; $i++) {
                $x = ($i % 4) * $w
                $y = [int][Math]::Floor($i / 4) * ($h+16)
                $surface.DrawImageUnscaled($frames[$i].Bitmap,$x,$y)
                $surface.DrawString("$($frames[$i].Time) ms",[System.Drawing.SystemFonts]::DefaultFont,[System.Drawing.Brushes]::White,$x+2,$y+$h)
            }
            $jpg = Join-Path $Destination "$label.jpg"
            $sheet.Save($jpg,[System.Drawing.Imaging.ImageFormat]::Jpeg)
            $base64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($jpg))
            for ($offset=0; $offset -lt $base64.Length; $offset+=3072) {
                Write-Host "FRAME_JPEG $label $offset $($base64.Substring($offset,[Math]::Min(3072,$base64.Length-$offset)))"
            }
        } finally { $surface.Dispose(); $sheet.Dispose() }
    }
    if ($phases.Count -ne $labels.Count) { throw 'Not every native window transition was captured.' }
} finally {
    if ($exerciseProcess -and -not $exerciseProcess.HasExited) { Stop-Process -Id $exerciseProcess.Id }
    if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id }
    [void][WindowAnimationSetting]::SystemParametersInfo(0x0049,8,[ref]$original,0)
    foreach ($frames in $phases.Values) { foreach ($frame in $frames) { $frame.Bitmap.Dispose() } }
    $capture.Dispose()
    $snapshot.Dispose()
}
