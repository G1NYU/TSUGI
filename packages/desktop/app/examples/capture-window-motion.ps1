param([Parameter(Mandatory)][string]$Probe,[Parameter(Mandatory)][string]$Destination,[string]$Exercise)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Motion capture requires the isolated Actions runner desktop.' }
Add-Type -AssemblyName System.Windows.Forms,System.Drawing.Common
Add-Type @'
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class WindowAnimationSetting {
    [StructLayout(LayoutKind.Sequential)] public struct Value { public uint Size; public int Enabled; }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
    private delegate bool EnumCallback(System.IntPtr window,System.IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumCallback callback,System.IntPtr unused);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(System.IntPtr window,out Rect bounds);
    [DllImport("user32.dll")] private static extern System.IntPtr GetWindow(System.IntPtr window,uint command);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(System.IntPtr window);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(System.IntPtr window,StringBuilder name,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(System.IntPtr window,StringBuilder title,int size);
    [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint size, ref Value value, uint flags);
    [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr window,int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr window);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(System.IntPtr window);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window,out uint process);
    public static System.IntPtr FindMain(uint pid) {
        var best = System.IntPtr.Zero;
        var area = 0;
        EnumWindows((window, _) => {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner != pid || GetWindow(window,4) != System.IntPtr.Zero) return true;
            Rect bounds;
            if (!GetWindowRect(window,out bounds)) return true;
            int width=bounds.Right-bounds.Left,height=bounds.Bottom-bounds.Top;
            if (width>=480 && height>=320 && width*height>area) { area=width*height; best=window; }
            return true;
        },System.IntPtr.Zero);
        return best;
    }
    public static System.IntPtr[] HideRunnerOverlays(uint appPid, bool includeTerminals) {
        var hidden = new List<System.IntPtr>();
        EnumWindows((window, _) => {
            uint owner;
            GetWindowThreadProcessId(window,out owner);
            if (owner == appPid || !IsWindowVisible(window)) return true;
            var name = new StringBuilder(160);
            GetClassName(window,name,name.Capacity);
            var cls = name.ToString();
            var title = new StringBuilder(160);
            if (cls == "#32770") GetWindowText(window,title,title.Capacity);
            bool memoryNotice = cls == "#32770" && title.ToString() == "System Properties";
            bool terminal = cls == "ConsoleWindowClass" || cls.StartsWith("CASCADIA_") || cls == "PseudoConsoleWindow";
            if (memoryNotice || (includeTerminals && terminal)) {
                if (ShowWindowAsync(window,0)) hidden.Add(window);
            }
            return true;
        },System.IntPtr.Zero);
        return hidden.ToArray();
    }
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
$w = if ($Exercise) { 320 } else { 224 }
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
$hiddenTerminals = @()
try {
    if ($Exercise) {
        # Reuse the runner console rather than applying SW_HIDE to TSUGI's
        # first ShowWindow. The renderer window itself must be visible.
        $process = Start-Process -FilePath $Probe -ArgumentList '--remote-debugging-port','49173' -PassThru -NoNewWindow
        $deadline = [DateTime]::UtcNow.AddSeconds(25)
        do {
            if ($process.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw 'Real TSUGI window did not appear.' }
            $hwnd = [WindowAnimationSetting]::FindMain($process.Id)
            if ($hwnd -eq 0) { Start-Sleep -Milliseconds 100 }
        } while ($hwnd -eq 0)
        Write-Host "Found owned TSUGI top-level test window: $hwnd"
        $hiddenTerminals = @([WindowAnimationSetting]::HideRunnerOverlays($process.Id,$true))
        Write-Host "Temporarily hid $($hiddenTerminals.Count) runner overlays from the frame capture."
        [void][WindowAnimationSetting]::BringWindowToTop($hwnd)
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
                [void][WindowAnimationSetting]::BringWindowToTop($hwnd)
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
                if ($Exercise) {
                    # A VM paging-file notice can appear midway through a run. Exclude only the
                    # known runner dialog, never a dialog belonging to the app under test.
                    foreach ($overlay in [WindowAnimationSetting]::HideRunnerOverlays($process.Id,$false)) {
                        if ($hiddenTerminals -notcontains $overlay) { $hiddenTerminals += $overlay }
                    }
                }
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
    foreach ($terminal in $hiddenTerminals) { [void][WindowAnimationSetting]::ShowWindowAsync($terminal,8) }
    [void][WindowAnimationSetting]::SystemParametersInfo(0x0049,8,[ref]$original,0)
    foreach ($frames in $phases.Values) { foreach ($frame in $frames) { $frame.Bitmap.Dispose() } }
    $capture.Dispose()
    $snapshot.Dispose()
}
