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
if($sid -cne $Config.workerSid -or $mode -cnotin @('fresh','migration','success','cancel','rollback','interrupted','other-user')){throw 'Wrong disposable worker'}
function Signal([string]$Kind,[hashtable]$Fields=@{}) {
    Write-MachineSignal (Join-Path $signals "$Kind.json") $Kind $nonce $Fields
}
function Command([string]$Kind,[int]$TimeoutMs=120000) {
    return Wait-MachineSignal (Join-Path $commands "$Kind.json") $Kind $nonce $TimeoutMs
}
function Receive-ExactHelperPid([string]$Prefix=''){
    $probe=Command ($Prefix+'helper-probe') 120000
    if([int]$probe.pid -le 0){throw 'Wrong disposable helper PID'}
    $access=[TsugiMachineAccessProbe]::Observe([int]$probe.pid)
    Signal ($Prefix+'helper-probe-result') @{pid=[int]$probe.pid;win32=$access}
    $authorized=Command ($Prefix+'helper-started') 120000
    if([int]$authorized.pid -ne [int]$probe.pid -or [TsugiMachineAccessProbe]::Observe([int]$probe.pid) -ne 0){throw 'Fixture observer did not obtain exact query/sync handle'}
    return [int]$probe.pid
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
if($mode -cin @('fresh','migration')){
    $null=Command 'close-a'
    Close-ExactApp $app $legacyExe
    Assert-Profile $profile
    Signal 'complete' @{profile=$profile}
    return
}
$B=Get-ZipWitness $Config.b.zip $Config.b.zip_sha256 $Config.b.commit $Config.b.version
Assert-MachineProtocol $B
if($B.Commit -ceq $A.Commit -or $B.Files['current/Tsugi.exe'] -ceq $A.Files['current/Tsugi.exe'] -or [version]$B.Version -le [version]$A.Version){throw 'Distinct newer exact candidate required'}
$null=Command 'begin-fixture' 120000
$journalPath=Join-Path $root '.tsugi-machine-versions/active-version.json'
$before=File-Sha $journalPath
$fixtureMode=if($mode -ceq 'rollback'){'fail-child'}elseif($mode -ceq 'interrupted'){'pause-after-trial'}else{'normal'}
$psi=[Diagnostics.ProcessStartInfo]::new()
$psi.FileName=$launcher
$psi.WorkingDirectory=$root
$psi.UseShellExecute=$false
$psi.CreateNoWindow=$true
$psi.RedirectStandardInput=$true
$psi.RedirectStandardOutput=$true
$psi.RedirectStandardError=$true
foreach($arg in @('--machine-supervise-fixture',[string]$app.Id,$B.Path,[string]$B.Bytes,$B.Digest,$B.Commit,"v$($B.Version)",$fixtureMode)){$psi.ArgumentList.Add($arg)}
$controller=[Diagnostics.Process]::Start($psi)
$errors=$controller.StandardError.ReadToEndAsync()
function Read-Phase([int]$TimeoutMs=600000){
    $task=$controller.StandardOutput.ReadLineAsync()
    if(-not $task.Wait($TimeoutMs) -or $null -eq $task.Result){throw 'Fixture supervisor produced no bounded JSON phase'}
    $line=$task.Result
    if($line.Length -gt 16384){throw 'Oversized fixture phase'}
    $event=$line | ConvertFrom-Json
    if($null -eq $event.PSObject.Properties['phase'] -or $event.phase -cnotmatch '^[a-z-]+$'){throw 'Malformed native fixture phase'}
    Write-Host "Fixture supervisor phase: $($event.phase)"
    return $event
}
function Await-RestorationLauncher([Diagnostics.Process]$Restored) {
    $record=Get-CimInstance Win32_Process -Filter "ProcessId=$($Restored.Id)"
    if(-not $record -or [int]$record.ParentProcessId -le 0){throw 'Missing restored application parent witness'}
    $parentId=[int]$record.ParentProcessId
    $parent=Get-Process -Id $parentId -ErrorAction SilentlyContinue
    if($parent -and -not $parent.HasExited){
        if(-not $parent.Path -or -not (Same-Path $parent.Path $launcher) -or $parent.SessionId -ne $session){throw 'Restored app has unexpected parent launcher'}
        Assert-Hash $parent.Path $A.Files['current/Tsugi.exe']
        # Acquire exact live process handle while it exists. Get-Process may
        # otherwise lose the exit status when process object was not spawned by us.
        $null=$parent.SafeHandle
        if(-not $parent.WaitForExit(45000)){throw 'Detached restoration launcher failed real renderer readiness timeout'}
        $code=$parent.ExitCode
        if($null -eq $code -or $code -ne 0){throw "Detached restoration launcher failed real renderer readiness exit=$code"}
        Write-Host "PASS exact restoration launcher $parentId completed renderer readiness"
    }else{
        Write-Host "Restoration launcher $parentId already exited before visible window witness"
    }
    $remaining=@(Get-Process -Name TsugiLauncher -ErrorAction SilentlyContinue|Where-Object{$_.SessionId -eq $session -and $_.Path -and (Same-Path $_.Path $launcher)})
    if($remaining.Count -ne 0){throw 'An exact restoration launcher remains live after prior app readiness'}
    $Restored.Refresh()
    if($Restored.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($Restored.MainWindowHandle)){throw 'Restored application not visible after launcher completion'}
}
function Wait-Controller([bool]$Success){
    if(-not $controller.WaitForExit(90000)){throw 'Exact supervisor failed to exit, leave disposable runner intact'}
    if(($controller.ExitCode -eq 0) -ne $Success){$detail=if($errors.Wait(1000)){$errors.Result}else{'<stderr still open>'};throw "Wrong fixture supervisor exit $($controller.ExitCode): $detail"}
}
$phase=Read-Phase 30000
if($phase.phase -ceq 'error' -and $mode -ceq 'other-user'){
    if($phase.error -cne 'update-other-session-active'){throw "Wrong second-user refusal before authorization: $($phase.error)"}
    $refusalCode=$phase.error
    Signal 'authorization' @{refused=$true;error=$refusalCode}
    Wait-Controller $false
} else {
    if($phase.phase -cne 'fixture-authorize' -or [int]$phase.broker_pid -ne $controller.Id -or [int]$phase.parent_pid -ne $app.Id -or [string]$phase.nonce -cnotmatch '^[0-9a-f]{32}$'){throw 'Untrusted fixture authorization request'}
    Signal 'authorization' @{refused=$false;brokerPid=$controller.Id;parentPid=$app.Id;requestNonce=[string]$phase.nonce}
    # Admin host starts only fixed protected helper + independent pinned B
    # arguments after this explicit authorization. This is a lab stand-in
    # for successful UAC approval, not automation of the secure desktop.
    $helperPid=Receive-ExactHelperPid
$pidReport=[Text.UTF8Encoding]::new($false).GetBytes((@{helper_pid=$helperPid}|ConvertTo-Json -Compress)+"`n")
    $controller.StandardInput.BaseStream.Write($pidReport,0,$pidReport.Length)
    $controller.StandardInput.BaseStream.Flush()
    $prepareAt=[Diagnostics.Stopwatch]::GetTimestamp()
    do{$phase=Read-Phase 600000}while($phase.phase -cnotin @('ready','error'))
    if($phase.phase -ceq 'error'){
        if($mode -cne 'other-user'){throw "Unexpected machine prepare failure: $($phase.error)"}
        if($phase.error -cne 'update-other-session-active'){throw "Wrong second-user refusal: $($phase.error)"}
        $refusalCode=$phase.error
        Wait-Controller $false
    } else {
        if($phase.tag -cne "v$($B.Version)" -or $phase.commit -cne $B.Commit -or $phase.sha256 -cne $B.Digest){throw 'READY proof mismatches independent candidate'}
        $app.Refresh()
        if($app.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle)){throw 'Old app unavailable at READY'}
        Assert-Hash $journalPath $before
        if($mode -ceq 'other-user'){
            # A package may stage while another user is viewing the old
            # application; the protected final permit MUST refuse before
            # this actual old app can close.
            $controller.StandardInput.BaseStream.WriteByte(1)
            $controller.StandardInput.BaseStream.Flush()
            $denied=Read-Phase 120000
            if($denied.phase -cne 'error' -or $denied.error -cne 'update-other-session-active'){throw 'Unsafe/incorrect: actual second user did not specifically block final permit before old app closure'}
            $refusalCode=$denied.error
            Wait-Controller $false
        } else {
        Signal 'prepared' @{pid=$app.Id;prepareMs=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($prepareAt).TotalMilliseconds,1)}
        $null=Command 'authorize-close'
        if($mode -ceq 'cancel'){
            $controller.StandardInput.Close()
            # Cancellation may exit cleanly or report canceled; require exit
            # and unchanged committed record, never a successful promotion.
            if(-not $controller.WaitForExit(90000)){throw 'Canceled controller still alive'}
        } else {
            $requestedAt=[Diagnostics.Stopwatch]::GetTimestamp()
            $controller.StandardInput.BaseStream.WriteByte(1)
            $controller.StandardInput.BaseStream.Flush()
            $permitted=Read-Phase 120000
            if($permitted.phase -cne 'permit-accepted'){throw 'Protected helper did not accept final permit before old app closure'}
            $app.Refresh()
            if($app.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle)){throw 'Old app unavailable at final permit acknowledgement'}
            if(-not $app.CloseMainWindow()){throw 'Could not gracefully request exact old close'}
            if($mode -ceq 'interrupted'){
                if(-not $app.WaitForExit(45000)){throw 'Exact old app did not close for interrupted trial'}
                $trial=Read-Phase 120000
                if($trial.phase -cne 'trial' -or $trial.transaction -cnotmatch '^[0-9a-f]{32}$'){throw 'No actual durable diagnostic trial interruption boundary'}
                $j=Read-Journal $root
                if(-not $j.trial -or $j.active.commit -cne $A.Commit -or $j.trial.target.commit -cne $B.Commit -or $j.trial.target.package_sha256 -cne $B.Digest){throw 'Wrong durable trial before interruption'}
                Signal 'trial-paused' @{transaction=$trial.transaction;oldPid=$app.Id}
                $null=Command 'helper-interrupted'
                $controller.StandardInput.BaseStream.WriteByte(1)
                $controller.StandardInput.BaseStream.Flush()
                Wait-Controller $false
                $null=Assert-Committed $root $A -Legacy -AllowTrial
                $restored=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe'] $app.Id
                Await-RestorationLauncher $restored
                Assert-Profile $profile
                Signal 'interrupted-restored' @{restoredPid=$restored.Id;sid=$sid;session=$session}
                $app=$restored
                # Ordinary launcher cannot write protected journal; abandoned
                # pending trial may remain while prior active app is usable.
                # Exercise a second authenticated elevated preparation, then
                # cancel before closure. It must retire abandoned pending.
                $null=Command 'recover-pending' 120000
                $retry=[Diagnostics.ProcessStartInfo]::new()
                $retry.FileName=$launcher
                $retry.WorkingDirectory=$root
                $retry.UseShellExecute=$false
                $retry.CreateNoWindow=$true
                $retry.RedirectStandardInput=$true
                $retry.RedirectStandardOutput=$true
                $retry.RedirectStandardError=$true
                foreach($arg in @('--machine-supervise-fixture',[string]$app.Id,$B.Path,[string]$B.Bytes,$B.Digest,$B.Commit,"v$($B.Version)",'normal')){$retry.ArgumentList.Add($arg)}
                $controller=[Diagnostics.Process]::Start($retry)
                $errors=$controller.StandardError.ReadToEndAsync()
                $phase=Read-Phase 30000
                if($phase.phase -cne 'fixture-authorize' -or [int]$phase.broker_pid -ne $controller.Id -or [int]$phase.parent_pid -ne $app.Id -or [string]$phase.nonce -cnotmatch '^[0-9a-f]{32}$'){throw 'Invalid elevated recovery preparation request'}
                Signal 'recovery-authorization' @{brokerPid=$controller.Id;parentPid=$app.Id;requestNonce=[string]$phase.nonce}
                $helperPid=Receive-ExactHelperPid 'recovery-'
                $pidReport=[Text.UTF8Encoding]::new($false).GetBytes((@{helper_pid=$helperPid}|ConvertTo-Json -Compress)+"`n")
                $controller.StandardInput.BaseStream.Write($pidReport,0,$pidReport.Length)
                $controller.StandardInput.BaseStream.Flush()
                do{$phase=Read-Phase 600000}while($phase.phase -cnotin @('ready','error'))
                if($phase.phase -cne 'ready' -or $phase.tag -cne "v$($B.Version)" -or $phase.commit -cne $B.Commit -or $phase.sha256 -cne $B.Digest){throw 'Protected recovery did not prepare exact candidate'}
                $controller.StandardInput.Close()
                if(-not $controller.WaitForExit(90000)){throw 'Canceled recovery controller remains alive'}
                $null=Assert-Committed $root $A -Legacy
                $app.Refresh()
                if($app.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle)){throw 'Protected pending recovery disturbed prior app'}
                Signal 'recovery-cleared' @{pid=$app.Id;sid=$sid;session=$session}
            } else {
            $goneAt=$null;$exitAt=$null;$visibleAt=$null;$commitAt=$null;$newProcess=$null;$selected=$null
            $clock=[Diagnostics.Stopwatch]::StartNew()
            do {
                $now=[Diagnostics.Stopwatch]::GetTimestamp()
                $app.Refresh()
                if($app.HasExited){if($null -eq $exitAt){$exitAt=$now};if($null -eq $goneAt){$goneAt=$now}}
                elseif($null -eq $goneAt -and ($app.MainWindowHandle -eq [IntPtr]::Zero -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle))){$goneAt=$now}
                $j=Read-Journal $root
                $candidate=if($j.active.commit -ceq $B.Commit){$j.active}elseif($j.trial -and $j.trial.target.commit -ceq $B.Commit){$j.trial.target}else{$null}
                if($candidate){
                    if($candidate.package_sha256 -cne $B.Digest){throw 'Wrong actual trial package digest'}
                    $stage=Get-StageRoot $root $candidate
                    if($selected -and -not (Same-Path $selected $stage)){throw 'Trial changed stage'}
                    $selected=$stage
                    if($j.active.commit -ceq $B.Commit -and -not $j.trial -and $null -eq $commitAt){$commitAt=$now}
                    if($null -eq $visibleAt){
                        $exe=Join-Path $stage 'current/Tsugi.exe'
                        $apps=@(Get-Process -Name Tsugi -ErrorAction SilentlyContinue|Where-Object{$_.Id -ne $app.Id -and $_.Path -and (Same-Path $_.Path $exe)})
                        if($apps.Count -gt 1){throw 'Multiple exact candidate app processes'}
                        if($apps.Count -eq 1){$p=$apps[0];$p.Refresh();if(-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero -and [TsugiAcceptanceWin]::IsWindowVisible($p.MainWindowHandle) -and [TsugiAcceptanceWin]::ClassName($p.MainWindowHandle) -cne '#32770'){$visibleAt=$now;$newProcess=$p}}
                    }
                } elseif($j.active.commit -cne $A.Commit){throw 'Unexpected active source'}
                if($controller.HasExited -and $goneAt -and $exitAt -and $visibleAt){if($mode -ceq 'rollback' -or $commitAt){break}}
                Start-Sleep -Milliseconds 20
            } while($clock.ElapsedMilliseconds -lt 90000)
            if(-not ($goneAt -and $exitAt -and $visibleAt -and $newProcess)){
                Write-Host "Handoff witness gone=$goneAt exit=$exitAt visible=$visibleAt committed=$commitAt selected=$selected"
                $app.Refresh(); $controller.Refresh()
                Write-Host "Old exact process pid=$($app.Id) exited=$($app.HasExited); controller pid=$($controller.Id) exited=$($controller.HasExited)"
                if($controller.HasExited){Write-Host "Controller exit=$($controller.ExitCode)";if($errors.Wait(1000)){Write-Host "Controller stderr: $($errors.Result)"};$remaining=$controller.StandardOutput.ReadLineAsync();if($remaining.Wait(1000)){Write-Host "Controller last phase: $($remaining.Result)"}}
                $j=Read-Journal $root; Write-Host "Actual protected journal active=$($j.active.commit) trial=$($j.trial.target.commit)"
                Get-Process -Name Tsugi,TsugiLauncher -ErrorAction SilentlyContinue|ForEach-Object{Write-Host "Process pid=$($_.Id) path=$($_.Path) HWND=$($_.MainWindowHandle) visible=$([TsugiAcceptanceWin]::IsWindowVisible($_.MainWindowHandle))"}
                throw 'Exact close/new visible window proof absent'
            }
            if($mode -ceq 'rollback'){
                Wait-Controller $false
                if(-not $newProcess.WaitForExit(45000)){throw 'Rejected visible trial still alive'}
                $null=Assert-Committed $root $A -Legacy
                $restored=Wait-ExactApp $legacyExe $A.Files['current/Tsugi.exe'] $app.Id
                Await-RestorationLauncher $restored
                Assert-Profile $profile
                Signal 'rolled-back' @{oldPid=$app.Id;trialPid=$newProcess.Id;restoredPid=$restored.Id;sid=$sid;session=$session}
                $app=$restored
            } else {
                Wait-Controller $true
                if(-not $commitAt){throw 'Durable commit not observed'}
                $active=Assert-Committed $root $B
                if(-not (Same-Path $active $selected)){throw 'Committed candidate not actual visible payload'}
                Assert-Payload $active $B
                Assert-Payload $root $A
                Assert-Registration $root $B.Version -AllUsers
                Assert-Links $root -AllUsers -Machine
                Assert-Profile $profile
                $current=$newProcess
                $metrics=@{oldWindowGoneToVisibleMs=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($goneAt,$visibleAt).TotalMilliseconds,1);oldWindowGoneToCommittedMs=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($goneAt,$commitAt).TotalMilliseconds,1);oldExitToVisibleMs=[Math]::Round([Diagnostics.Stopwatch]::GetElapsedTime($exitAt,$visibleAt).TotalMilliseconds,1);pid=$current.Id;sid=$sid;session=$session}
                Signal 'committed' $metrics
                Write-Host "MACHINE_WINDOW_GONE_TO_VISIBLE_MS=$($metrics.oldWindowGoneToVisibleMs) DURABLE_COMMIT_MS=$($metrics.oldWindowGoneToCommittedMs)"
                if($metrics.oldWindowGoneToVisibleMs -gt 5000 -or $metrics.oldWindowGoneToCommittedMs -gt 5000){throw 'Actual machine handoff exceeded five seconds'}
                $app=$current
                $legacyExe=Join-Path $active 'current/Tsugi.exe'
            }
            }
        }
        }
    }
}
if($mode -cin @('cancel','other-user')){
    $app.Refresh()
    if($app.HasExited -or -not [TsugiAcceptanceWin]::IsWindowVisible($app.MainWindowHandle)){throw 'Canceled/refused update closed original app'}
    $null=Assert-Committed $root $A -Legacy
    Assert-Hash $journalPath $before
    Assert-Profile $profile
    $status=@{pid=$app.Id;sid=$sid;session=$session}
    if($mode -ceq 'other-user'){$status.error=$refusalCode}
    Signal 'refused-or-canceled' $status
}
$null=Command 'close-final' 180000
Close-ExactApp $app $legacyExe
Assert-Profile $profile
# Prove normal stable launcher selection after success or restored prior
# state, not just the transient controller-launched process.
$selectedWitness=if($mode -ceq 'success'){$B}else{$A}
$selectedRoot=if($mode -ceq 'success'){Assert-Committed $root $B}else{Assert-Committed $root $A -Legacy}
Assert-NoStandardWrites $root $(if($mode -ceq 'success'){$selectedRoot}else{$null})
if($mode -ceq 'rollback'){
    # Exercise an ordinary user immediately closing the next real window
    # without waiting for restoration/launcher complete; no process kill.
    $witnessedEarly=$false
    for($attempt=0;$attempt -lt 3 -and -not $witnessedEarly;$attempt++){
        $earlyLauncher=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
        $earlyApp=Wait-ExactApp (Join-Path $selectedRoot 'current/Tsugi.exe') $selectedWitness.Files['current/Tsugi.exe'] $app.Id
        $launcherStillLive=-not $earlyLauncher.HasExited
        if(-not $earlyApp.CloseMainWindow() -or -not $earlyApp.WaitForExit(45000)){throw 'Actual early-close app did not exit gracefully'}
        if(-not $earlyLauncher.WaitForExit(45000) -or $earlyLauncher.ExitCode -ne 0){throw 'Actual early close left stable launcher running or fatal'}
        if($launcherStillLive){$witnessedEarly=$true}
    }
    if(-not $witnessedEarly){throw 'No actual visible window observed before launcher readiness; early-close test not witnessed'}
    Write-Host 'PASS actual visible app early close while exact stable launcher live; launcher exited zero with no fatal/orphan'

}
$stable=Start-Process -FilePath $launcher -WorkingDirectory $root -PassThru
$again=Wait-ExactApp (Join-Path $selectedRoot 'current/Tsugi.exe') $selectedWitness.Files['current/Tsugi.exe'] $app.Id
if(-not $stable.WaitForExit(45000) -or $stable.ExitCode -ne 0){throw 'Normal stable launcher did not complete readiness'}
Assert-Profile $profile
Close-ExactApp $again (Join-Path $selectedRoot 'current/Tsugi.exe')
Signal 'complete' @{profile=$profile;stableReopened=$true}
