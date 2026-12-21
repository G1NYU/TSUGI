$ErrorActionPreference = 'Stop'
# Load the Windows UI and compile the lock probe before the installer is supplied.
try {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class TsugiFileLocks {
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmStartSession(out uint session, int flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmRegisterResources(uint session, uint count, string[] paths, uint n, IntPtr processes, uint m, IntPtr services);
    [DllImport("rstrtmgr.dll")]
    static extern int RmGetList(uint session, out uint need, ref uint provided, IntPtr entries, ref uint reasons);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint session);
    public static bool WaitUntilClear(string[] paths) {
        var deadline = Stopwatch.StartNew();
        uint session;
        int code = RmStartSession(out session, 0, new StringBuilder(33));
        if (code != 0) throw new Win32Exception(code);
        try {
            // All TSUGI files belong to this one update. Avoid repeated registry writes.
            code = RmRegisterResources(session, (uint)paths.Length, paths, 0, IntPtr.Zero, 0, IntPtr.Zero);
            if (code != 0) throw new Win32Exception(code);
            do {
                uint provided = 0, reasons = 0, need;
                code = RmGetList(session, out need, ref provided, IntPtr.Zero, ref reasons);
                if (code == 0 && need == 0) return true;
                if (code != 0 && code != 234) throw new Win32Exception(code);
                Thread.Sleep(250);
            } while (deadline.ElapsedMilliseconds < 12000);
            return false;
        } finally { RmEndSession(session); }
    }
}
'@
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $progress = New-Object Windows.Forms.Form
    $progress.Text = 'Updating TSUGI'
    $progress.ClientSize = [Drawing.Size]::new(380, 106)
    $progress.StartPosition = 'CenterScreen'
    $progress.FormBorderStyle = 'FixedDialog'
    $progress.ControlBox = $false
    $progress.AutoScaleMode = 'Font'
    $message = New-Object Windows.Forms.Label
    $message.Text = 'Closing TSUGI safely…'
    $message.AutoSize = $true
    $message.Location = [Drawing.Point]::new(20, 20)
    $bar = New-Object Windows.Forms.ProgressBar
    $bar.Style = 'Marquee'
    $bar.Location = [Drawing.Point]::new(20, 56)
    $bar.Size = [Drawing.Size]::new(340, 12)
    $progress.Controls.AddRange(@($message, $bar))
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

$payload = [Console]::In.ReadLine()
if ([string]::IsNullOrEmpty($payload)) { $progress.Dispose(); exit 0 }
try {
    $config = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)))
    $parentProcess = [Diagnostics.Process]::GetProcessById([int]$config.parent)
    # Acquire the real process handle while the parent is still waiting for READY.
    $null = $parentProcess.Handle
    $root = [IO.Path]::GetFullPath([string]$config.root).TrimEnd('\')
    $currentExe = Join-Path $root 'current\Tsugi.exe'
    $installer = [string]$config.installer
    $key = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'
    $scope = InstalledScope
    $before = (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit
    if ($before -cnotmatch '^[0-9a-f]{40}$') { throw 'The installed build could not be verified.' }
} catch { $progress.Dispose(); exit 1 }
[Console]::WriteLine('READY')
[Console]::Out.Flush()
if ([Console]::In.Read() -ne 1) { $progress.Dispose(); exit 0 }
$originalExited = $false
try {
    $progress.Show()
    $progress.Activate()
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        [Windows.Forms.Application]::DoEvents()
        $originalExited = $parentProcess.WaitForExit(100)
    } while (-not $originalExited -and [DateTime]::UtcNow -lt $deadline)
    if (-not $originalExited) { throw 'TSUGI did not close in time. No installer was started.' }
    if ((InstalledScope) -ne $scope) { throw 'The installation scope changed.' }
    $setupArguments = @($scope, ('/DIR="' + $root + '"'), '/VERYSILENT', '/SUPPRESSMSGBOXES', '/SP-', '/NORESTART', '/NOCLOSEAPPLICATIONS', '/TSUGIUPDATER=1')
    $phases = [Collections.Concurrent.ConcurrentQueue[string]]::new()
    $message.Text = 'Verifying the installer…'
    [Windows.Forms.Application]::DoEvents()
    $operation = [PowerShell]::Create()
    try {
        # Keep the progress form responsive during checksum, lock checks and Setup.
        [void]$operation.AddScript({
            param($installer, $root, $expectedHash, $setupArgs, $phases)
            $ErrorActionPreference = 'Stop'
            # Keep the verified file open without write or delete sharing through Setup.
            $handle = [IO.File]::Open($installer, 'Open', 'Read', 'Read')
            try {
                $sha = [Security.Cryptography.SHA256]::Create()
                try { $actual = ([BitConverter]::ToString($sha.ComputeHash($handle))).Replace('-', '').ToLowerInvariant() }
                finally { $sha.Dispose() }
                if ($actual -cne $expectedHash) { throw 'The downloaded installer no longer matches its checksum.' }
                $phases.Enqueue('Checking for files still in use…')
                $files = @([IO.Directory]::EnumerateFiles((Join-Path $root 'current'), '*', 'AllDirectories'))
                $files += @('BUILD-INFO.json','.tsugi-installed','README-INSTALL.txt','LICENSE') | ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }
                if (-not [TsugiFileLocks]::WaitUntilClear([string[]]$files)) {
                    throw 'A TSUGI file is still in use. Close the other window or player and try again.'
                }
                $phases.Enqueue('Installing the update. TSUGI will reopen automatically.')
                (Start-Process -FilePath $installer -ArgumentList $setupArgs -Wait -PassThru).ExitCode
            } finally { $handle.Dispose() }
        }.ToString()).AddArgument($installer).AddArgument($root).AddArgument([string]$config.sha256).AddArgument($setupArguments).AddArgument($phases)
        $pending = $operation.BeginInvoke()
        [string]$phase = ''
        while (-not $pending.AsyncWaitHandle.WaitOne(100)) {
            while ($phases.TryDequeue([ref]$phase)) { $message.Text = $phase }
            [Windows.Forms.Application]::DoEvents()
        }
        $exitCode = $operation.EndInvoke($pending)
        if ($operation.HadErrors -or $exitCode.Count -ne 1 -or [int]$exitCode[0] -ne 0) {
            throw 'Windows Setup could not complete the update.'
        }
    } finally { $operation.Dispose() }
    $after = (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit
    if ($after -cne $config.commit) { throw 'Setup did not finish installing the selected update.' }
    $message.Text = 'Reopening TSUGI…'
    [Windows.Forms.Application]::DoEvents()
    $reopened = Start-Process -FilePath $currentExe -WorkingDirectory (Split-Path -Parent $currentExe) -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(5)
    do {
        [Windows.Forms.Application]::DoEvents()
        $reopened.Refresh()
        if ($reopened.HasExited -or $reopened.MainWindowHandle -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 100
    } while ([DateTime]::UtcNow -lt $deadline)
} catch {
    $progress.Hide()
    [void][Windows.Forms.MessageBox]::Show("Update not installed. $($_.Exception.Message)", 'TSUGI update')
    $restored = try { (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit } catch { '' }
    if ($originalExited -and $restored -ceq $before -and (Test-Path -LiteralPath $currentExe -PathType Leaf)) {
        Start-Process -FilePath $currentExe -WorkingDirectory (Split-Path -Parent $currentExe)
    }
} finally {
    $progress.Dispose()
}
