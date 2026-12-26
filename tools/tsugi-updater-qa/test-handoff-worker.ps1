$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot '../../packages/desktop/app/src/tsugi_update_handoff.ps1'
if ([Convert]::ToBase64String([IO.File]::ReadAllBytes($file)).Length -gt 32766) { throw 'Embedded helper exceeds Windows environment value limits.' }
$tokens = $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors -join "`n") }
$worker = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.ScriptBlockExpressionAst] -and
        $node.ScriptBlock.ParamBlock -and
        $node.ScriptBlock.ParamBlock.Parameters.Count -eq 5
}, $true)
if (-not $worker) { throw 'The handoff worker could not be found.' }
$workerText = $worker.Extent.Text.Substring(1, $worker.Extent.Text.Length - 2)
$lockType = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.StringConstantExpressionAst] -and $node.Value.Contains('public static class TsugiFileLocks')
}, $true)
if (-not $lockType) { throw 'The handoff lock checker could not be found.' }
# Compile the production Restart Manager class unchanged, apart from its test
# type name. Windows Forms/Drawing remain covered by the real Windows PowerShell
# bootstrap below; pwsh's Add-Type does not automatically reference those UI assemblies.
$lockClass = [regex]::Match($lockType.Value, '(?ms)^public static class TsugiFileLocks \{.*\}\s*$')
$pinClass = [regex]::Match($lockType.Value, '(?ms)^public static class TsugiInstallerPin \{.*?(?=^public static class TsugiFileLocks)')
if (-not $pinClass.Success) { throw 'The handoff file pin could not be isolated.' }
Add-Type -TypeDefinition ("using System; using System.IO; using System.Runtime.InteropServices;`n" + $pinClass.Value)
if (-not $lockClass.Success) { throw 'The handoff lock checker class could not be isolated.' }
$lockUsings = @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
'@
Add-Type -TypeDefinition ($lockUsings + "`n" + $lockClass.Value.Replace('class TsugiFileLocks', 'class TsugiFileLocksCompileCheck'))

Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Threading;
public static class TsugiFileLocksFixture {
    public static bool WaitUntilClear(string[] paths) {
        if (!Array.Exists(paths, p => Path.GetFileName(p) == "Tsugi.exe")) throw new Exception("Missing app file");
        var stamp = Array.Find(paths, p => Path.GetFileName(p) == "BUILD-INFO.json");
        if (stamp == null) throw new Exception("Missing build stamp");
        var gate = Path.Combine(Path.GetDirectoryName(stamp), "fixture-go");
        var time = System.Diagnostics.Stopwatch.StartNew();
        while (!File.Exists(gate)) {
            if (time.ElapsedMilliseconds > 10000) throw new Exception("The caller did not receive the lock phase");
            Thread.Sleep(20);
        }
        return !Array.Exists(paths, p => Path.GetFileName(p) == "locked");
    }
}
'@

# Replace only the Windows-only lock scan and process launch.
$mocks = @'
function Start-Process($FilePath, $ArgumentList, [switch]$Wait, [switch]$PassThru) {
    $expectedArgs = @('/CURRENTUSER', ('/DIR="' + (Split-Path -Parent $FilePath) + '"'), '/VERYSILENT', '/SUPPRESSMSGBOXES', '/SP-', '/NORESTART', '/NOCLOSEAPPLICATIONS', '/TSUGIUPDATER=1')
    if ((Split-Path -Leaf $FilePath) -cne 'verified setup.exe' -or
        ($ArgumentList -join ';') -cne ($expectedArgs -join ';') -or
        -not $Wait -or -not $PassThru) { throw 'Incorrect Setup handoff.' }
    [IO.File]::WriteAllText((Join-Path (Split-Path -Parent $FilePath) 'fixture-setup-started'), 'yes')
    [pscustomobject]@{ ExitCode = 0 }
}
'@

function Invoke-Fixture([string]$identity, [string]$expectedError = '') {
    $gate = Join-Path $root 'fixture-go'
    $started = Join-Path $root 'fixture-setup-started'
    Remove-Item -LiteralPath $gate, $started -Force -ErrorAction SilentlyContinue
    $phases = [Collections.Concurrent.ConcurrentQueue[string]]::new()
    $operation = [PowerShell]::Create()
    try {
        # The worker must receive its param block first, then the test-only overrides.
        $fixture = $workerText.Insert($worker.ScriptBlock.ParamBlock.Extent.EndOffset - $worker.Extent.StartOffset - 1, "`n$mocks`n").Replace('[TsugiFileLocks]', '[TsugiFileLocksFixture]')
        $scope = '/CURRENTUSER'
        # Use the actual production argument expression, so the launch assertion
        # catches changes to the complete expected silent setup invocation.
        $setupAssignment = $ast.Find({
            param($node)
            $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and
                $node.Left.Extent.Text -ceq '$setupArguments'
        }, $true)
        if (-not $setupAssignment) { throw 'The actual Setup argument assignment could not be found.' }
        . ([scriptblock]::Create($setupAssignment.Extent.Text))
        [void]$operation.AddScript($fixture).AddArgument($setup).AddArgument($root).AddArgument($identity).AddArgument($setupArguments).AddArgument($phases)
        $pending = $operation.BeginInvoke()
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $checkedBeforeFinish = $false
        while (-not $pending.AsyncWaitHandle.WaitOne(20)) {
            if ($clock.Elapsed.TotalSeconds -gt 15) { throw 'The handoff worker did not finish.' }
            if (-not $checkedBeforeFinish -and $phases.Count -eq 1) {
                $checkedBeforeFinish = $true
                [IO.File]::WriteAllText($gate, 'go')
            }
        }
        $caught = $false
        try { $result = $operation.EndInvoke($pending) }
        catch {
            if (-not $expectedError -or $_.Exception.Message -notlike "*$expectedError*") { throw }
            $caught = $true
        }
        if ($expectedError) {
            if (-not $caught -or (Test-Path -LiteralPath $started)) { throw "Setup was not blocked: $expectedError" }
        } elseif ($operation.HadErrors -or $result.Count -ne 1 -or $result[0] -ne 0 -or -not (Test-Path -LiteralPath $started)) {
            throw 'Unexpected Setup result.'
        }
        if ($expectedError -like '*identity*') {
            if ($phases.Count -ne 0) { throw 'The worker continued after failing file identity verification.' }
        } elseif (-not $checkedBeforeFinish -or $phases.Count -ne $(if ($expectedError) { 1 } else { 2 })) {
            throw 'Lock checking must report progress before Setup, and blocked files must prevent launch.'
        }
    } finally { $operation.Dispose() }
}

$root = Join-Path ([IO.Path]::GetTempPath()) ('tsugi-handoff-' + [guid]::NewGuid())
$current = Join-Path $root 'current'
$setup = Join-Path $root 'verified setup.exe'
try {
    New-Item -ItemType Directory -Path $current | Out-Null
    New-Item -ItemType File -Path (Join-Path $current 'Tsugi.exe'), (Join-Path $root 'BUILD-INFO.json') | Out-Null
    if ($IsWindows) {
        $start = [Diagnostics.ProcessStartInfo]::new(
            (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'))
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardInput = $true
        $start.RedirectStandardOutput = $true
        $bootstrap = Join-Path (Split-Path -Parent $file) 'tsugi_update_bootstrap.ps1'
        $start.Environment['TSUGI_HANDOFF_SCRIPT'] = [Convert]::ToBase64String([IO.File]::ReadAllBytes($file))
        foreach ($arg in @('-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
            [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes([IO.File]::ReadAllText($bootstrap))))) {
            $start.ArgumentList.Add($arg)
        }
        $warm = [Diagnostics.Process]::Start($start)
        try {
            $warm.StandardInput.Close()
            if (-not $warm.WaitForExit(20000) -or $warm.ExitCode -ne 0 -or $warm.StandardOutput.ReadToEnd()) {
                throw 'Prewarmed helper did not exit quietly without an installer or permit.'
            }
        } finally {
            if (-not $warm.HasExited) { $warm.Kill() }
            $warm.Dispose()
        }
        # The real Restart Manager must accept more than the old 64-file batch.
        [string[]]$paths = foreach ($i in 1..150) {
            $path = Join-Path $current "asset-$i"
            [IO.File]::WriteAllText($path, 'asset')
            $path
        }
        if (-not [TsugiFileLocksCompileCheck]::WaitUntilClear($paths)) {
            throw 'Restart Manager did not clear the complete unlocked fixture.'
        }
    }
    [IO.File]::WriteAllText($setup, 'fixture installer')
    $parentPin = [IO.File]::Open($setup, 'Open', 'Read', 'Read')
    try {
        $identity = [TsugiInstallerPin]::Identity($parentPin)
        $helperPin = [TsugiInstallerPin]::Open($setup, $identity)
        try {
            # Parent can exit once the helper has acquired the exact same pin.
            $parentPin.Dispose()
            $blocked = $false
            try { [IO.File]::WriteAllText($setup, 'tampered') } catch { $blocked = $true }
            if (-not $blocked) { throw 'The helper failed to retain the deny-write pin.' }
            $blocked = $false
            try { [IO.File]::Delete($setup) } catch { $blocked = $true }
            if (-not $blocked) { throw 'The helper failed to retain the deny-delete pin.' }
            Invoke-Fixture $identity
            Invoke-Fixture '00000000:00000000:00000000' 'identity changed'
            New-Item -ItemType File -Path (Join-Path $current 'locked') | Out-Null
            Invoke-Fixture $identity 'still in use'
        } finally { $helperPin.Dispose() }
    } finally { $parentPin.Dispose() }
    Write-Host 'PASS: continuous verified file pin, wrong-identity rejection, lock progress and blocked Setup.'
} finally { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
