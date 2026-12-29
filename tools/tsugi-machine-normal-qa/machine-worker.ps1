# Disposable genuine standard-user machine updater acceptance worker.
param([Parameter(Mandatory)]$Config)
. (Join-Path $PSScriptRoot 'machine-common.ps1')
$lab=[string]$Config.root
$root=[string]$Config.installRoot
$nonce=[string]$Config.nonce
$mode=[string]$Config.mode
$role=[string]$Config.role
$signals=Join-Path $lab "$role-evidence"
$commands=Join-Path $lab "$role-commands"
$session=[Diagnostics.Process]::GetCurrentProcess().SessionId
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
if($sid -cne $Config.workerSid -or $mode -cnotin @('fresh','migration')){throw 'Wrong disposable worker'}
function Signal([string]$Kind,[hashtable]$Fields=@{}) {
    Write-MachineSignal (Join-Path $signals "$Kind.json") $Kind $nonce $Fields
}
function Command([string]$Kind,[int]$TimeoutMs=120000) {
    return Wait-MachineSignal (Join-Path $commands "$Kind.json") $Kind $nonce $TimeoutMs
}
$A=Get-ZipWitness $Config.a.zip $Config.a.zip_sha256 $Config.a.commit $Config.a.version
Assert-MachineProtocol $A
$legacyExe=Join-Path $root 'current/Tsugi.exe'
$launcher=Join-Path $root 'TsugiLauncher.exe'
$data=Join-Path $env:LOCALAPPDATA 'TSUGI'
if($role -ceq 'secondary') {
    $start=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
    $app=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe'] ([int]$Config.primaryPid)
    if(-not $start.WaitForExit(45000) -or $start.ExitCode -ne 0){throw 'Second actual user launcher failed'}
    Signal 'secondary-visible' @{pid=$app.Id;sid=$sid;session=$session}
    $null=Command 'close-secondary' 900000
    Close-ExactApp $app $legacyExe
    Signal 'secondary-closed'
    return
}
$profile=$null
if($mode -cne 'fresh'){
$old=Get-ZipWitness $Config.old.zip $Config.old.zip_sha256 $Config.old.commit $Config.old.version
Assert-Registration $root $old.Version -AllUsers
$launchAt=[Diagnostics.Stopwatch]::GetTimestamp()
$start=Start-Process -FilePath $legacyExe -WorkingDirectory (Split-Path -Parent $legacyExe) -PassThru
$app=Wait-ExactApp $legacyExe $old.Files['current/Tsugi.exe']
$profile=New-ProfileWitness $data $nonce
Signal 'old-visible' @{pid=$app.Id;sid=$sid;session=$session;visibleMs=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($launchAt,$app.TsugiObservedAt).TotalMilliseconds,1)}
$null=Command 'close-old'
Close-ExactApp $app $legacyExe
Signal 'old-closed'
$null=Command 'migration-complete' 600000
}
Assert-Payload $root $A
Assert-Registration $root $A.Version -AllUsers
Assert-MachineLayout $root $A $Config.a.helper_sha256
$null=Assert-Committed $root $A -Legacy
Assert-NoStandardWrites $root
if($profile){Assert-Profile $profile}
# Fresh installs use the actual stable shortcut. Legacy v1.1.9 handoff
# directly reopens current/Tsugi.exe after the first machine migration.
$launchAt=[Diagnostics.Stopwatch]::GetTimestamp()
$readyMs=$null
if($mode -ceq 'fresh'){
    $start=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
    $app=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe']
    if(-not $start.WaitForExit(45000) -or $start.ExitCode -ne 0){throw 'Fresh machine stable launcher readiness failed'}
    $readyMs=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($launchAt).TotalMilliseconds,1)
    $profile=New-ProfileWitness $data $nonce
} else {
    $start=Start-Process -FilePath $legacyExe -WorkingDirectory (Split-Path -Parent $legacyExe) -PassThru
    $app=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe']
}
Signal 'a-visible' @{pid=$app.Id;sid=$sid;session=$session;visibleMs=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($launchAt,$app.TsugiObservedAt).TotalMilliseconds,1);readyMs=$readyMs}
$null=Command 'close-a'
Close-ExactApp $app $legacyExe
Assert-Profile $profile
$stable=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
$again=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe'] $app.Id
if(-not $stable.WaitForExit(45000) -or $stable.ExitCode -ne 0){throw 'Normal stable launcher did not complete readiness'}
Assert-Profile $profile
Close-ExactApp $again $legacyExe
Signal 'complete' @{profile=$profile;stableReopened=$true}
