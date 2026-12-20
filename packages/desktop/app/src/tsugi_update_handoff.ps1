$ErrorActionPreference = 'Stop'
$config = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)))
$parentProcess = [Diagnostics.Process]::GetProcessById([int]$config.parent)
# Acquire the real process handle while the parent is still waiting for READY.
$null = $parentProcess.Handle
$root = [IO.Path]::GetFullPath([string]$config.root).TrimEnd('\')
$currentExe = Join-Path $root 'current\Tsugi.exe'
$installer = [string]$config.installer
$key = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1'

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

try {
    $scope = InstalledScope
    $before = (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit
    if ($before -cnotmatch '^[0-9a-f]{40}$') { exit 1 }
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class TsugiFileLocks {
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmStartSession(out uint session, int flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmRegisterResources(uint session, uint count, string[] paths, uint n, IntPtr processes, uint m, IntPtr services);
    [DllImport("rstrtmgr.dll")]
    static extern int RmGetList(uint session, out uint need, ref uint provided, IntPtr entries, ref uint reasons);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint session);
    public static bool IsClear(string[] paths) {
        uint session;
        int code = RmStartSession(out session, 0, new StringBuilder(33));
        if (code != 0) throw new Win32Exception(code);
        try {
            for (int i = 0; i < paths.Length; i += 64) {
                var chunk = new string[Math.Min(64, paths.Length - i)];
                Array.Copy(paths, i, chunk, 0, chunk.Length);
                code = RmRegisterResources(session, (uint)chunk.Length, chunk, 0, IntPtr.Zero, 0, IntPtr.Zero);
                if (code != 0) throw new Win32Exception(code);
            }
            uint provided = 0, reasons = 0, need;
            code = RmGetList(session, out need, ref provided, IntPtr.Zero, ref reasons);
            if (code == 234) return false;
            if (code != 0) throw new Win32Exception(code);
            return need == 0;
        } finally { RmEndSession(session); }
    }
}
'@
} catch { exit 1 }
[Console]::WriteLine('READY')
[Console]::Out.Flush()
if ([Console]::OpenStandardInput().ReadByte() -ne 1) { exit 0 }
$handle = $null
$originalExited = $false
try {
    $originalExited = $parentProcess.WaitForExit(45000)
    if (-not $originalExited) { throw 'TSUGI did not close in time. No installer was started.' }
    if ((InstalledScope) -ne $scope) { throw 'The installation scope changed.' }
    # Keep a read-only sharing handle until Windows has opened the verified EXE.
    $handle = [IO.File]::Open($installer, 'Open', 'Read', 'Read')
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $actual = ([BitConverter]::ToString($sha.ComputeHash($handle))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
    if ($actual -cne $config.sha256) { throw 'The downloaded installer no longer matches its checksum.' }
    $files = @([IO.Directory]::EnumerateFiles((Join-Path $root 'current'), '*', 'AllDirectories'))
    $files += @('BUILD-INFO.json','.tsugi-installed','README-INSTALL.txt','LICENSE') | ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }
    $deadline = [DateTime]::UtcNow.AddSeconds(12)
    do {
        $locked = -not [TsugiFileLocks]::IsClear([string[]]$files)
        if ($locked) { Start-Sleep -Milliseconds 250 }
    } while ($locked -and [DateTime]::UtcNow -lt $deadline)
    if ($locked) { throw 'A TSUGI file is still in use. Close the other window or player and try again.' }
    $setup = Start-Process -FilePath $installer -ArgumentList @($scope, ('/DIR="' + $root + '"'), '/SILENT', '/SUPPRESSMSGBOXES', '/SP-', '/NORESTART', '/NOCLOSEAPPLICATIONS', '/TSUGIUPDATER=1') -Wait -PassThru
    $after = (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit
    if ($setup.ExitCode -ne 0 -or $after -cne $config.commit) { throw 'Setup did not finish installing the selected update.' }
    Start-Process -FilePath $currentExe -WorkingDirectory (Split-Path -Parent $currentExe)
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [void][Windows.Forms.MessageBox]::Show("Update not installed. $($_.Exception.Message)", 'TSUGI update')
    $restored = try { (Get-Content -LiteralPath (Join-Path $root 'BUILD-INFO.json') -Raw | ConvertFrom-Json).commit } catch { '' }
    if ($originalExited -and $restored -ceq $before -and (Test-Path -LiteralPath $currentExe -PathType Leaf)) {
        Start-Process -FilePath $currentExe -WorkingDirectory (Split-Path -Parent $currentExe)
    }
} finally {
    if ($null -ne $handle) { $handle.Dispose() }
}
