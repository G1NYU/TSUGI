# Simulate the native verified handle, not a second hash in the updater.
function Open-TestVerifiedInstaller([string]$Path, [string]$Digest, [string]$HelperSource) {
    if (-not ('TsugiInstallerPin' -as [type])) {
        $pinClass = [regex]::Match($HelperSource, '(?ms)^public static class TsugiInstallerPin \{.*?(?=^public (?:static|sealed) class TsugiFileLocks)')
        if (-not $pinClass.Success) { throw 'The handoff file pin could not be isolated.' }
        Add-Type -TypeDefinition ("using System; using System.IO; using System.Runtime.InteropServices;`n" + $pinClass.Value)
    }
    $file = [IO.File]::Open($Path, 'Open', 'Read', 'Read')
    try {
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $actual = ([BitConverter]::ToString($sha.ComputeHash($file))).Replace('-', '').ToLowerInvariant() }
        finally { $sha.Dispose() }
        if ($actual -cne $Digest) { throw 'Installer fixture checksum mismatch.' }
        return $file
    } catch { $file.Dispose(); throw }
}
