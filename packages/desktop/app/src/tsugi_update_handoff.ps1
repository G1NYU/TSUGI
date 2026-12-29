$ErrorActionPreference = 'Stop'
# Load the Windows UI and compile the lock probe before the installer is supplied.
try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    Add-Type -ReferencedAssemblies System.dll, System.Core.dll, System.Windows.Forms.dll, System.Drawing.dll -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
public static class TsugiHandoffWindow {
    public static Task<int> ReadPermit() {
        return Task.Factory.StartNew(() => Console.In.Read(), CancellationToken.None,
            TaskCreationOptions.None, TaskScheduler.Default);
    }
    [DllImport("user32.dll")]
    static extern bool SystemParametersInfo(uint action, uint param, out int value, uint flags);
    [DllImport("user32.dll")]
    static extern bool ReleaseCapture();
    [DllImport("user32.dll")]
    static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wparam, IntPtr lparam);
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    public static void Move(Form form) {
        ReleaseCapture();
        SendMessage(form.Handle, 0xA1, (IntPtr)2, IntPtr.Zero);
    }
    public static void RoundWindow(Form form) {
        int preference = 2;
        DwmSetWindowAttribute(form.Handle, 33, ref preference, sizeof(int));
    }
    public static bool AllowAnimation() {
        int value;
        return SystemParametersInfo(0x1042, 0, out value, 0) && value != 0;
    }
}
public sealed class TsugiPrivateFont : IDisposable {
    private readonly PrivateFontCollection collection = new PrivateFontCollection();
    private readonly List<Font> fonts = new List<Font>();
    private GCHandle bytes;
    public TsugiPrivateFont(string file) {
        try {
            // Read into pinned memory: the installer can replace every old file during Setup.
            var data = File.ReadAllBytes(file);
            bytes = GCHandle.Alloc(data, GCHandleType.Pinned);
            collection.AddMemoryFont(bytes.AddrOfPinnedObject(), data.Length);
        } catch { Dispose(); throw; }
    }
    public Font Create(float size) {
        var font = new Font(collection.Families[0], size, FontStyle.Regular);
        fonts.Add(font);
        return font;
    }
    public void Dispose() {
        foreach (var font in fonts) font.Dispose();
        fonts.Clear();
        collection.Dispose();
        if (bytes.IsAllocated) bytes.Free();
    }
}
public sealed class TsugiStageTrack : Control {
    public Color TrackColor { get; set; }
    public Color AccentColor { get; set; }
    public double Pulse { get; set; }
    public int Stage { get; set; }
    public string StageLabel { get; set; }
    public bool Stopped { get; set; }
    public Color PillInk { get; set; }
    public Color MutedColor { get; set; }
    public Color CompletedColor { get; set; }
    public Color ErrorColor { get; set; }
    public Color ErrorInk { get; set; }
    static readonly string[] Labels = { "CLOSE", "CHECK", "INSTALL", "REOPEN" };
    public TsugiStageTrack() {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
            ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        AccessibleRole = AccessibleRole.ProgressBar;
        AccessibleName = "Update stage";
        TabStop = false;
    }
    private static void FillPill(Graphics g, Color color, float x, float y, float w, float h) {
        float radius = Math.Min(w, h);
        if (radius <= 0) return;
        using (var path = new GraphicsPath()) {
            path.AddArc(x, y, radius, radius, 90, 180);
            path.AddArc(x+w-radius, y, radius, radius, 270, 180);
            path.CloseFigure();
            using (var brush = new SolidBrush(color)) g.FillPath(brush, path);
        }
    }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        // The reference has a 28px capsule, a 6px gap, a slender round track
        // and the actual stage labels below. Scale the geometry, not the work.
        float scale = Height / 64f;
        float h = 10 * scale;
        float gap = 2 * scale;
        float y = 34 * scale;
        float width = (Width - (Labels.Length - 1) * gap) / Labels.Length;
        if (width <= 0) return;
        for (int i = 0; i < Labels.Length; i++) {
            float x = i * (width + gap);
            FillPill(e.Graphics, TrackColor, x, y, width, h);
            if (i == Stage && !Stopped) {
                // In-flight work is indeterminate: never guess a percentage.
                float segment = width * .26f;
                FillPill(e.Graphics, AccentColor, x+(width-segment)*(float)Pulse, y, segment, h);
            }
            Color labelColor = i < Stage ? CompletedColor : i == Stage ? (Stopped ? ErrorColor : AccentColor) : MutedColor;
            using (var brush = new SolidBrush(labelColor))
                e.Graphics.DrawString(Labels[i], Font, brush, x, y + h + 5 * scale);
        }
        // Completed stages form the continuous measured portion of the track.
        if (Stage > 0) FillPill(e.Graphics, AccentColor, 0, y, Stage * (width + gap) - gap, h);
        if (!String.IsNullOrEmpty(StageLabel)) {
            var size = e.Graphics.MeasureString(StageLabel, Font);
            float pillWidth = Math.Min(Width, size.Width + 20 * scale);
            float anchor = Math.Max(0, Stage) * (width + gap);
            float x = Math.Max(0, Math.Min(Width - pillWidth, Stage <= 0 ? anchor : anchor - pillWidth));
            float pillHeight = 28 * scale;
            FillPill(e.Graphics, Stopped ? ErrorColor : AccentColor, x, 0, pillWidth, pillHeight);
            using (var brush = new SolidBrush(Stopped ? ErrorInk : PillInk))
                e.Graphics.DrawString(StageLabel, Font, brush, x + (pillWidth-size.Width)/2, (pillHeight-size.Height)/2);
        }
    }
}
public static class TsugiInstallerPin {
    [StructLayout(LayoutKind.Sequential)]
    struct FileInfo {
        public uint Attributes, CreationLow, CreationHigh, AccessLow, AccessHigh,
            WriteLow, WriteHigh, Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle handle, out FileInfo info);
    public static string Identity(FileStream file) {
        FileInfo info;
        if (!GetFileInformationByHandle(file.SafeFileHandle, out info) || info.Links != 1 || (info.Attributes & 0x410) != 0)
            throw new IOException("Installer is not an ordinary, single-link file.");
        return String.Format("{0:X8}:{1:X8}:{2:X8}", info.Volume, info.IndexHigh, info.IndexLow);
    }
    public static FileStream Open(string path, string expected) {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("Installer is a reparse point.");
        var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try {
            if (Identity(stream) != expected) throw new IOException("The downloaded installer identity changed.");
            return stream;
        } catch { stream.Dispose(); throw; }
    }
}
public sealed class TsugiFileLocks : IDisposable {
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmStartSession(out uint session, int flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmRegisterResources(uint session, uint count, string[] paths, uint n, IntPtr processes, uint m, IntPtr services);
    [DllImport("rstrtmgr.dll")]
    static extern int RmGetList(uint session, out uint need, ref uint provided, IntPtr entries, ref uint reasons);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint session);

    readonly string[] paths;
    readonly uint session;
    bool disposed;

    static string[] InstalledFiles(string root) {
        var files = new List<string>(Directory.EnumerateFiles(Path.Combine(root, "current"), "*", SearchOption.AllDirectories));
        foreach (var name in new[] { "BUILD-INFO.json", ".tsugi-installed", "README-INSTALL.txt", "LICENSE" }) {
            string path = Path.Combine(root, name);
            if (File.Exists(path)) files.Add(path);
        }
        files.Sort(StringComparer.Ordinal);
        return files.ToArray();
    }
    TsugiFileLocks(string[] paths) {
        this.paths = paths;
        var clock = Stopwatch.StartNew();
        int code = RmStartSession(out session, 0, new StringBuilder(33));
        if (code != 0) throw new Win32Exception(code);
        try {
            // Restart Manager registration writes the Windows registry. Batch the entire inventory.
            code = RmRegisterResources(session, (uint)paths.Length, paths, 0, IntPtr.Zero, 0, IntPtr.Zero);
            if (code != 0) throw new Win32Exception(code);
            Console.Error.WriteLine("TSUGI updater: registered {0} paths in {1}ms", paths.Length, clock.ElapsedMilliseconds);
        } catch { Dispose(); throw; }
    }

    // Only register filenames during the existing download; never cache a lock result.
    // The verified install root and current inventory are checked again after the old PID exits.
    public static Task<TsugiFileLocks> Warm(string root) {
        return Task.Factory.StartNew(() => {
            try { return new TsugiFileLocks(InstalledFiles(root)); }
            catch { return null; } // The real post-exit check still runs and fails closed.
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
    }
    public static void ReleaseWarm(Task<TsugiFileLocks> warm) {
        if (warm == null) return;
        try {
            var probe = warm.GetAwaiter().GetResult();
            if (probe != null) probe.Dispose();
        } catch { }
    }
    public static bool WaitUntilClear(string root, Task<TsugiFileLocks> warm) {
        var clock = Stopwatch.StartNew();
        var prepared = warm == null ? null : warm.GetAwaiter().GetResult();
        var current = InstalledFiles(root);
        bool reused = prepared != null && !prepared.disposed && prepared.paths.Length == current.Length;
        if (reused) {
            for (int i = 0; i < current.Length; i++) {
                if (!String.Equals(prepared.paths[i], current[i], StringComparison.Ordinal)) {
                    reused = false;
                    break;
                }
            }
        }
        if (!reused && prepared != null) prepared.Dispose();
        using (var probe = reused ? prepared : new TsugiFileLocks(current)) {
            var clear = probe.WaitUntilClear();
            Console.Error.WriteLine("TSUGI updater: checked {0} paths, pre-registered={1}, clear={2}, elapsed={3}ms", current.Length, reused, clear, clock.ElapsedMilliseconds);
            return clear;
        }
    }

    bool WaitUntilClear() {
        var deadline = Stopwatch.StartNew();
        do {
            uint provided = 0, reasons = 0, need;
            int code = RmGetList(session, out need, ref provided, IntPtr.Zero, ref reasons);
            if (code == 0 && need == 0 && reasons == 0) return true;
            if (code != 0 && code != 234) throw new Win32Exception(code);
            Thread.Sleep(250);
        } while (deadline.ElapsedMilliseconds < 12000);
        return false;
    }

    public void Dispose() {
        if (disposed) return;
        disposed = true;
        RmEndSession(session);
    }
}
'@
    $progress = New-Object Windows.Forms.Form
    $progress.Text = 'Updating TSUGI'
    $progress.ClientSize = [Drawing.Size]::new(440, 274)
    $progress.StartPosition = 'Manual'
    $progress.FormBorderStyle = 'None'
    $progress.ControlBox = $false
    $progress.AutoScaleDimensions = [Drawing.SizeF]::new(96, 96)
    $progress.AutoScaleMode = 'Dpi'
    $progress.Font = [Drawing.SystemFonts]::MessageBoxFont
    $progress.Add_FormClosing({ if ($_.CloseReason -eq [Windows.Forms.CloseReason]::UserClosing) { $_.Cancel = $true } })
    $progress.TopMost = $true

    $contrast = [Windows.Forms.SystemInformation]::HighContrast
    if ($contrast) {
        $progress.BackColor = [Drawing.SystemColors]::Window
        $progress.ForeColor = [Drawing.SystemColors]::WindowText
        $muted = [Drawing.SystemColors]::WindowText
        $track = [Drawing.SystemColors]::GrayText
    } else {
        $progress.BackColor = [Drawing.ColorTranslator]::FromHtml('#181C23')
        $progress.ForeColor = [Drawing.ColorTranslator]::FromHtml('#F5E7CF')
        $muted = [Drawing.ColorTranslator]::FromHtml('#B4BCC7')
        $track = [Drawing.ColorTranslator]::FromHtml('#363D48')
    }

    $art = New-Object Windows.Forms.PictureBox
    $art.Location = [Drawing.Point]::new(24, 21)
    $art.Size = [Drawing.Size]::new(32, 32)
    $art.SizeMode = 'Zoom'
    $art.TabStop = $false

    $brand = New-Object Windows.Forms.Label
    $brand.Text = 'TSUGI Update'
    $brand.AutoSize = $true
    $brand.Location = [Drawing.Point]::new(65, 28)
    $brandFont = [Drawing.Font]::new($progress.Font.FontFamily, 11, [Drawing.FontStyle]::Bold)
    $brand.Font = $brandFont
    $brand.ForeColor = $muted

    $version = New-Object Windows.Forms.Label
    $version.Location = [Drawing.Point]::new(320, 28)
    $version.Size = [Drawing.Size]::new(96, 20)
    $version.TextAlign = 'TopRight'
    $version.ForeColor = $muted

    $message = New-Object Windows.Forms.Label
    $message.AutoSize = $false
    $message.Location = [Drawing.Point]::new(24, 68)
    $message.Size = [Drawing.Size]::new(392, 40)
    $titleFont = [Drawing.Font]::new($progress.Font.FontFamily, 17, [Drawing.FontStyle]::Bold)
    $message.Font = $titleFont
    $message.Text = 'Preparing the update'

    $detail = New-Object Windows.Forms.Label
    $detail.Location = [Drawing.Point]::new(25, 112)
    $detail.Size = [Drawing.Size]::new(390, 44)
    $detail.ForeColor = $muted
    $detail.Text = 'Getting ready to close TSUGI safely.'

    $bar = New-Object TsugiStageTrack
    $bar.Location = [Drawing.Point]::new(24, 168)
    $bar.Size = [Drawing.Size]::new(392, 64)
    $bar.StageLabel = 'Preparing'
    $bar.PillInk = $progress.BackColor
    $bar.MutedColor = $muted
    $bar.TrackColor = $track
    $bar.AccentColor = $progress.ForeColor
    $bar.CompletedColor = [Drawing.ColorTranslator]::FromHtml('#82C3AA')
    $bar.ErrorColor = [Drawing.ColorTranslator]::FromHtml('#F2A7AA')
    $bar.ErrorInk = $progress.BackColor
    if ($contrast) {
        $bar.AccentColor = [Drawing.SystemColors]::Highlight
        $bar.PillInk = [Drawing.SystemColors]::HighlightText
        $bar.CompletedColor = $progress.ForeColor
        $bar.ErrorColor = [Drawing.SystemColors]::Highlight
        $bar.ErrorInk = [Drawing.SystemColors]::HighlightText
    }
    $bar.Stage = -1
    $bar.Pulse = 0.5

    $stage = New-Object Windows.Forms.Label
    $stage.Location = [Drawing.Point]::new(24, 240)
    $stage.Size = [Drawing.Size]::new(392, 18)
    $stage.Text = 'Preparing'
    $stage.ForeColor = $muted
    $progress.Controls.AddRange(@($art, $brand, $version, $message, $detail, $bar, $stage))
    foreach ($dragTarget in @($progress, $art, $brand, $version)) {
        $dragTarget.Add_MouseDown({ if ($_.Button -eq [Windows.Forms.MouseButtons]::Left) { [TsugiHandoffWindow]::Move($progress) } })
    }
    $pulse = New-Object Windows.Forms.Timer
    $pulse.Interval = 30
    $pulseClock = [Diagnostics.Stopwatch]::new()
    $pulse.Add_Tick({
        $cycle = ($pulseClock.Elapsed.TotalSeconds % 2.4) / 2.4
        $bar.Pulse = (0.5 - 0.5 * [Math]::Cos(2 * [Math]::PI * $cycle))
        $bar.Invalidate()
    })
} catch { exit 1 }
function InstalledScope {
    $matches = @()
    foreach ($hive in @([Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryHive]::LocalMachine)) {
        $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, [Microsoft.Win32.RegistryView]::Registry64)
        try {
            $entry = $base.OpenSubKey($key)
            if ($null -eq $entry) { continue }
            try {
                $location = [string]$entry.GetValue('InstallLocation', '')
                if ($location -and [IO.Path]::GetFullPath($location).TrimEnd('\') -eq $root) { $matches += $hive }
                else { throw 'The existing TSUGI installation scope or folder could not be verified.' }
            } finally { $entry.Dispose() }
        } finally { $base.Dispose() }
    }
    if ($matches.Count -ne 1) { throw 'The existing installation scope could not be verified.' }
    if ($matches[0] -eq [Microsoft.Win32.RegistryHive]::CurrentUser) { return '/CURRENTUSER' }
    return '/ALLUSERS'
}

function Set-UpdatePhase([string]$phase) {
    $phasesInOrder = @('closing', 'checking-locks', 'installing', 'reopening')
    $bar.Stage = [Array]::IndexOf($phasesInOrder, $phase)
    $stage.Text = 'Step ' + ($bar.Stage + 1) + ' of ' + $phasesInOrder.Count
    $bar.StageLabel = @('Closing', 'Checking', 'Installing', 'Reopening')[$bar.Stage]
    $bar.AccessibleDescription = $stage.Text + ': ' + $bar.StageLabel
    $bar.Invalidate()
    switch ($phase) {
        'closing' { $message.Text = 'Closing TSUGI'; $detail.Text = 'Finishing up safely before Setup starts.' }
        'checking-locks' { $message.Text = 'Getting Windows ready'; $detail.Text = 'Making sure no TSUGI files are still in use.' }
        'installing' { $message.Text = 'Installing the update'; $detail.Text = 'Leave this window open. TSUGI will reopen on its own.' }
        'reopening' { $message.Text = 'Reopening TSUGI'; $detail.Text = 'The update is installed. Starting TSUGI again.' }
    }
}

$bodyFace = $null
$headingFace = $null
$installerPin = $null
$warmLocks = $null
$key = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
# The warm helper is already running during the download. The root is only
# useful if it is the real registered install; no installer or permission yet.
try {
    if ($env:TSUGI_HANDOFF_ROOT) {
        $root = [IO.Path]::GetFullPath($env:TSUGI_HANDOFF_ROOT).TrimEnd('\')
        $null = InstalledScope
        $warmLocks = [TsugiFileLocks]::Warm($root)
    }
} catch { }
$payload = [Console]::In.ReadLine()
if ([string]::IsNullOrEmpty($payload)) { [TsugiFileLocks]::ReleaseWarm($warmLocks); $progress.Dispose(); exit 0 }
try {
    $config = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)))
    $parentProcess = [Diagnostics.Process]::GetProcessById([int]$config.parent)
    # Acquire the real process handle while the parent is still waiting for READY.
    $null = $parentProcess.Handle
    $root = [IO.Path]::GetFullPath([string]$config.root).TrimEnd('\')
    $currentExe = Join-Path $root 'current\Tsugi.exe'
    $installer = [string]$config.installer
    # The parent has already SHA-256 verified and pinned the file. Acquire our
    # own deny-write/delete handle to the same identity before acknowledging READY.
    try { $installerPin = [TsugiInstallerPin]::Open($installer, [string]$config.fileIdentity) }
    catch { [Console]::WriteLine('INTEGRITY'); [Console]::Out.Flush(); throw }
    $scope = InstalledScope
    $before = (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit
    if ($before -cnotmatch '^[0-9a-f]{40}$') { throw 'The installed build could not be verified.' }
    $version.Text = [string]$config.tag
    if (-not $contrast) {
        try {
            $fontRoot = Join-Path $root 'current\web\native-fonts'
            $bodyFace = [TsugiPrivateFont]::new((Join-Path $fontRoot 'Onest-Regular.ttf'))
            $headingFace = [TsugiPrivateFont]::new((Join-Path $fontRoot 'Outfit-SemiBold.ttf'))
            $body = $bodyFace.Create($progress.Font.Size)
            $heading = $headingFace.Create(17)
            $brandHeading = $headingFace.Create(11)
            foreach ($label in @($brand, $version, $message, $detail, $stage)) { $label.UseCompatibleTextRendering = $true }
            $brand.Font = $brandHeading
            $version.Font = $body
            $message.Font = $heading
            $detail.Font = $body
            $stage.Font = $body
            $bar.Font = $body
        } catch { }
    }
    try {
        $badgeIcon = [Drawing.Icon]::ExtractAssociatedIcon($currentExe)
        if ($badgeIcon) { $art.Image = $badgeIcon.ToBitmap(); $badgeIcon.Dispose() }
    } catch { }
    $workArea = [Windows.Forms.Screen]::FromHandle($parentProcess.MainWindowHandle).WorkingArea
    $progress.Location = [Drawing.Point]::new(
        ($workArea.X + [Math]::Max(0, ($workArea.Width - $progress.Width) / 2)),
        ($workArea.Y + [Math]::Max(0, ($workArea.Height - $progress.Height) / 2)))
    $progress.Show()
    if (-not $contrast) { [TsugiHandoffWindow]::RoundWindow($progress) }
    $progress.Refresh()
    [Windows.Forms.Application]::DoEvents()
    if (-not $contrast -and [TsugiHandoffWindow]::AllowAnimation()) {
        $pulseClock.Start()
        $pulse.Start()
    }
    # Paint the native window before telling TSUGI it is safe to hand off.
    [Console]::WriteLine('READY')
    [Console]::Out.Flush()
    $permission = [TsugiHandoffWindow]::ReadPermit()
    while (-not $permission.Wait(30)) { [Windows.Forms.Application]::DoEvents() }
    if ($permission.Result -ne 1) { [TsugiFileLocks]::ReleaseWarm($warmLocks); $installerPin.Dispose(); $progress.Dispose(); exit 0 }
} catch { [TsugiFileLocks]::ReleaseWarm($warmLocks); if ($installerPin) { $installerPin.Dispose() }; $progress.Dispose(); exit 1 }
$originalExited = $false
$installed = $false
try {
    $handoffClock = [Diagnostics.Stopwatch]::StartNew()
    Set-UpdatePhase 'closing'
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        [Windows.Forms.Application]::DoEvents()
        $originalExited = $parentProcess.WaitForExit(30)
    } while (-not $originalExited -and [DateTime]::UtcNow -lt $deadline)
    if (-not $originalExited) { throw 'TSUGI did not close in time. No installer was started.' }
    if ((InstalledScope) -ne $scope) { throw 'The installation scope changed.' }
    $setupArguments = @($scope, ('/DIR="' + $root + '"'), '/VERYSILENT', '/SUPPRESSMSGBOXES', '/SP-', '/NORESTART', '/NOCLOSEAPPLICATIONS', '/TSUGIUPDATER=1')
    $phases = [Collections.Concurrent.ConcurrentQueue[string]]::new()
    [Console]::Error.WriteLine("TSUGI updater: old PID exited in $($handoffClock.ElapsedMilliseconds)ms")
    Set-UpdatePhase 'checking-locks'
    [Windows.Forms.Application]::DoEvents()
    $operation = [PowerShell]::Create()
    try {
        # Keep the progress form responsive during lock checks and Setup.
        [void]$operation.AddScript({
            param($installer, $root, $identity, $setupArgs, $phases, $warmLocks)
            $ErrorActionPreference = 'Stop'
            # Confirm the launch path still points to the pinned file. No second hash.
            $handle = [TsugiInstallerPin]::Open($installer, $identity)
            try {
                $phases.Enqueue('checking-locks')
                if (-not [TsugiFileLocks]::WaitUntilClear($root, $warmLocks)) {
                    throw 'A TSUGI file is still in use. Close the other window or player and try again.'
                }
                $launchPin = [TsugiInstallerPin]::Open($installer, $identity)
                try {
                    $phases.Enqueue('installing')
                    (Start-Process -FilePath $installer -ArgumentList $setupArgs -Wait -PassThru).ExitCode
                } finally { $launchPin.Dispose() }
            } finally { $handle.Dispose() }
        }.ToString()).AddArgument($installer).AddArgument($root).AddArgument([string]$config.fileIdentity).AddArgument($setupArguments).AddArgument($phases).AddArgument($warmLocks)
        $pending = $operation.BeginInvoke()
        [string]$phase = ''
        while (-not $pending.AsyncWaitHandle.WaitOne(30)) {
            while ($phases.TryDequeue([ref]$phase)) { Set-UpdatePhase $phase }
            [Windows.Forms.Application]::DoEvents()
        }
        $exitCode = $operation.EndInvoke($pending)
        if ($operation.HadErrors -or $exitCode.Count -ne 1 -or [int]$exitCode[0] -ne 0) {
            throw 'Windows Setup could not complete the update.'
        }
    } finally { $operation.Dispose() }
    [Console]::Error.WriteLine("TSUGI updater: Setup returned after $($handoffClock.ElapsedMilliseconds)ms")
    $after = (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit
    if ($after -cne $config.commit) { throw 'Setup did not finish installing the selected update.' }
    $installed = $true
    Set-UpdatePhase 'reopening'
    [Windows.Forms.Application]::DoEvents()
    $reopened = Start-Process -FilePath $currentExe -WorkingDirectory (Split-Path -Parent $currentExe) -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        [Windows.Forms.Application]::DoEvents()
        $reopened.Refresh()
        if ($reopened.HasExited) { throw 'TSUGI closed before its new window appeared. Open TSUGI again from Start.' }
        if ($reopened.MainWindowHandle -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 30
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($reopened.MainWindowHandle -eq [IntPtr]::Zero) {
        throw 'Setup finished, but the new TSUGI window has not appeared yet.'
    }
    [Console]::Error.WriteLine("TSUGI updater: visible window after $($handoffClock.ElapsedMilliseconds)ms")
} catch {
    $pulse.Stop()
    $stage.Text = 'Update stopped'
    $bar.StageLabel = 'Stopped'
    $bar.Stopped = $true
    $bar.Invalidate()
    $message.Text = $(if ($installed) { 'Update installed' } else { 'Update interrupted' })
    $detail.Text = $(if ($installed) { 'TSUGI could not reopen automatically.' } else { 'Setup could not finish this update.' })
    [void][Windows.Forms.MessageBox]::Show($progress, $_.Exception.Message, 'TSUGI update')
    $restored = try { (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit } catch { '' }
    if ($originalExited -and $restored -ceq $before -and (Test-Path -LiteralPath $currentExe -PathType Leaf)) {
        Start-Process -FilePath $currentExe -WorkingDirectory (Split-Path -Parent $currentExe)
    }
} finally {
    [TsugiFileLocks]::ReleaseWarm($warmLocks)
    $installerPin.Dispose()
    $pulse.Dispose()
    if ($art.Image) { $art.Image.Dispose() }
    $brandFont.Dispose()
    $titleFont.Dispose()
    $progress.Dispose()
    if ($headingFace) { $headingFace.Dispose() }
    if ($bodyFace) { $bodyFace.Dispose() }
}
