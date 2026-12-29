# Windows machine updater acceptance. Actual elevated host + ordinary visible
# workers, not an automation of UAC's secure desktop. Private diagnostic A/B
# is never a release package. Requires exact input pins from reviewed producer.
param([Parameter(Mandatory)][string]$InputManifest,[Parameter(Mandatory)][ValidateSet('fresh','migration','success','cancel','rollback','interrupted','other-user')][string]$Mode,[Parameter(Mandatory)][string]$Evidence)
. (Join-Path $PSScriptRoot 'machine-common.ps1')
if($env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Disposable hosted Windows CI only'}
$hostIdentity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($hostIdentity)
if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Hosted administrative parent required'}
$hostSession=[Diagnostics.Process]::GetCurrentProcess().SessionId
Assert-FreshAccount
$m=Get-Content -LiteralPath $InputManifest -Raw|ConvertFrom-Json
if($m.format -ne 1 -or $m.fixture_only -ne $true){throw 'Only exact reviewed private diagnostic producer input'}
$oldCommit='6f9630ef8d07460fccd123c4ffadcbcb22308713'
$oldSetup='08b86fca3199f9736dc2e8a98d68f8bfcdca2054123d20bbd0860870835e1da4'
$oldZip='9327db7e9b8ef0f20b006136067f873e0a77fe25ac77e3c0603e74a829142d49'
if($m.old.commit -cne $oldCommit -or $m.old.version -cne '1.1.9' -or $m.old.setup_sha256 -cne $oldSetup -or $m.old.zip_sha256 -cne $oldZip){throw 'Wrong exact public 1.1.9 input'}
Assert-Hash $m.old.setup $oldSetup
Assert-Hash $m.a.setup $m.a.setup_sha256
$old=Get-ZipWitness $m.old.zip $oldZip $oldCommit '1.1.9'
$A=Get-ZipWitness $m.a.zip $m.a.zip_sha256 $m.a.commit $m.a.version
Assert-MachineProtocol $A
if($m.a.helper_sha256 -cnotmatch '^[0-9a-f]{64}$' -or $A.Commit -ceq $old.Commit -or [version]$A.Version -le [version]$old.Version){throw 'Wrong exact machine migration identity'}
$B=$null
if($Mode -cnotin @('fresh','migration')){
    $B=Get-ZipWitness $m.b.zip $m.b.zip_sha256 $m.b.commit $m.b.version
    Assert-MachineProtocol $B
    if($B.Commit -ceq $A.Commit -or $B.Files['current/Tsugi.exe'] -ceq $A.Files['current/Tsugi.exe'] -or [version]$B.Version -le [version]$A.Version){throw 'Separate actual B machine fixture required'}
}
$id=[Guid]::NewGuid().ToString('N')
$lab=Join-Path $env:SystemDrive "TSUGI-MACHINE-QA-$id"
$root=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'TSUGI'
if(Test-Path -LiteralPath $root){throw 'Canonical machine root already exists; refuse destructive test'}
New-Item -ItemType Directory -Path $lab|Out-Null
New-Item -ItemType Directory -Path $Evidence -Force|Out-Null
& icacls.exe $lab /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if($LASTEXITCODE -ne 0){throw 'Could not isolate machine QA fixtures'}
foreach($folder in @('scripts','old','a','b','primary-evidence','primary-temp','primary-commands','secondary-evidence','secondary-temp','secondary-commands')){
    New-Item -ItemType Directory -Path (Join-Path $lab $folder)|Out-Null
}
foreach($file in @('machine-common.ps1','machine-worker.ps1','machine-worker-entry.ps1')){
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination (Join-Path $lab "scripts/$file")
}
function Copy-Pinned([string]$Source,[string]$Hash,[string]$Name){
    Assert-Hash $Source $Hash
    $dest=Join-Path $lab $Name
    Copy-Item -LiteralPath $Source -Destination $dest
    Assert-Hash $dest $Hash
    return $dest
}
$oldSetupPath=Copy-Pinned $m.old.setup $oldSetup 'old/Tsugi-windows-x64-setup.exe'
$oldPath=Copy-Pinned $m.old.zip $oldZip 'old/Tsugi-windows-x64.zip'
$aSetupPath=Copy-Pinned $m.a.setup $m.a.setup_sha256 'a/Tsugi-windows-x64-setup.exe'
$aPath=Copy-Pinned $m.a.zip $m.a.zip_sha256 'a/Tsugi-windows-x64.zip'
$bPath=$null
if($B){$bPath=Copy-Pinned $m.b.zip $m.b.zip_sha256 'b/Tsugi-windows-x64.zip'}
$fixture=[ordered]@{
  old=@{zip=$oldPath;zip_sha256=$oldZip;commit=$oldCommit;version='1.1.9'}
  a=@{zip=$aPath;zip_sha256=$A.Digest;commit=$A.Commit;version=$A.Version;helper_sha256=$m.a.helper_sha256}
  b=if($B){@{zip=$bPath;zip_sha256=$B.Digest;commit=$B.Commit;version=$B.Version}}else{$null}
}
function Create-Standard([string]$Role,[int]$PrimaryPid=0){
    $name='tsugim'+[Guid]::NewGuid().ToString('N').Substring(0,12)
    $pw=ConvertTo-SecureString (([Guid]::NewGuid().ToString('N'))+'Aa1!') -AsPlainText -Force
    $u=New-LocalUser -Name $name -Password $pw -Description 'Disposable TSUGI machine update QA'
    $sid=$u.SID.Value
    $usersSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
    $adminSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    if(@(Get-LocalGroupMember -SID $usersSid|Where-Object {$_.SID.Value -ceq $sid}).Count -eq 0){Add-LocalGroupMember -SID $usersSid -Member $u}
    if(@(Get-LocalGroupMember -SID $adminSid|Where-Object {$_.SID.Value -ceq $sid}).Count -ne 0){throw 'Worker unexpectedly admin'}
    & icacls.exe $lab /grant:r "*$($sid):(OI)(CI)RX" | Out-Null
    if($LASTEXITCODE -ne 0){throw 'Could not grant fixture read-only access'}
    foreach($part in @('evidence','temp')){
        & icacls.exe (Join-Path $lab "$Role-$part") /grant:r "*$($sid):(OI)(CI)M" | Out-Null
        if($LASTEXITCODE -ne 0){throw 'Could not grant worker-owned data access'}
    }
    # Keep other worker's evidence/temp inaccessible to this worker except
    # read-only inherited ACL. Neither worker can change input/commands/scripts.
    $inputPath=Join-Path $lab "$Role-input.json"
    $cfg=@{format=1;fixture_only=$true;root=$lab;role=$Role;installRoot=$root;nonce=$id;mode=$Mode;workerSid=$sid;parentSession=$hostSession;primaryPid=$PrimaryPid;old=$fixture.old;a=$fixture.a;b=$fixture.b}
    $cfg|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $inputPath -Encoding utf8
    $entry=Join-Path $lab 'scripts/machine-worker-entry.ps1'
    $cred=[PSCredential]::new("$env:COMPUTERNAME\$name",$pw)
    $p=Start-Process -FilePath (Get-Command pwsh).Source -Credential $cred -LoadUserProfile -ArgumentList @('-NoLogo','-NoProfile','-File',('"'+$entry+'"'),'-InputFile',('"'+$inputPath+'"')) -WorkingDirectory (Join-Path $lab 'scripts') -PassThru
    return [pscustomobject]@{Role=$Role;Pid=$p.Id;Process=$p;Sid=$sid}
}
function Signal-To($Worker,[string]$Kind,[hashtable]$Fields=@{}){
    Write-MachineSignal (Join-Path $lab "$($Worker.Role)-commands/$Kind.json") $Kind $id $Fields
}
function Signal-From($Worker,[string]$Kind,[int]$TimeoutMs=120000){
    return Wait-MachineSignal (Join-Path $lab "$($Worker.Role)-evidence/$Kind.json") $Kind $id $TimeoutMs $Worker.Process
}
function Authorize-FixtureObserver($Worker,[Diagnostics.Process]$ExactHelper,[string]$Prefix=''){
    Signal-To $Worker ($Prefix+'helper-probe') @{pid=$ExactHelper.Id}
    $probe=Signal-From $Worker ($Prefix+'helper-probe-result')
    if([int]$probe.pid -ne $ExactHelper.Id -or $ExactHelper.HasExited){throw 'Wrong actual disposable helper observation probe'}
    if([int]$probe.win32 -eq 5){
        # Host-only narrow DACL grant substitutes the process handle that
        # production ShellExecuteEx returns to the ordinary supervisor.
        # This is not a production permission change or general elevation.
        $null=Assert-ExactProcessOwner $ExactHelper.Id (Join-Path $root 'TsugiMachineUpdater.exe') $m.a.helper_sha256 $hostIdentity.User.Value $hostSession -AllowHidden -Elevated
        [TsugiFixtureObserverGrant]::Grant($ExactHelper.Handle,$Worker.Sid)
        $report.fixture_observation_grants+=1
        Write-Host 'PASS actual ordinary fixture observation access denied; exact owned helper DACL gained only query-limited/synchronize ACE for original SID (fixture only).'
    } elseif([int]$probe.win32 -ne 0){
        throw "Fixture observation probe returned unexpected Win32 error $($probe.win32)"
    }
    Signal-To $Worker ($Prefix+'helper-started') @{pid=$ExactHelper.Id}
}

function Install-Default([string]$Path,[string]$Digest,[switch]$FreshAllUsers){
    Assert-Hash $Path $Digest
    # No scope and no destination override. Old public default is ALLUSERS;
    # next Setup must reuse existing HKLM scope and canonical folder.
    $args='/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS=desktopicon'
    if($FreshAllUsers){$args='/ALLUSERS '+$args}
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $p=Start-Process -FilePath $Path -ArgumentList $args -Wait -PassThru
    if($p.ExitCode -ne 0){throw "Default Setup exited $($p.ExitCode)"}
    return [Math]::Round($clock.Elapsed.TotalMilliseconds,1)
}
function Assert-WorkerProfile($Worker,$Profile){
    $token=Get-Content -LiteralPath (Join-Path $lab "$($Worker.Role)-evidence/standard-token.json") -Raw|ConvertFrom-Json
    if($token.admin -or $token.sid -cne $Worker.Sid -or $token.session -ne $hostSession -or $token.station -cne 'WinSta0' -or $token.desktop -cne 'Default'){throw 'Not genuine ordinary interactive token'}
    $record=Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($Worker.Sid)"
    $bound=[IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables([string]$record.ProfileImagePath))
    if(-not (Same-Path $token.profile $bound)){throw 'Worker profile did not match actual registered SID'}
    $expectedRoot=Join-Path $bound 'AppData/Local/TSUGI'
    if(-not (Same-Path $Profile.Data (Join-Path $expectedRoot "installed-updater-$id.txt")) -or -not (Same-Path $Profile.WebView (Join-Path $expectedRoot "WebView2/installed-updater-$id.txt"))){throw 'Untrusted profile witness path'}
    Assert-Profile $Profile
}
$report=[ordered]@{format=1;fixture_only=$true;mode=$Mode;result='pending';old_commit=$old.Commit;a_commit=$A.Commit;b_commit=if($B){$B.Commit}else{$null};uac_secure_desktop_exercised=$false;real_separate_admin_token=$false;fixture_observation_grants=0;checks=@();setupTimings=@{};timings=$null}
$primary=$null;$secondary=$null;$helper=$null
function Pass([string]$Message){$report.checks+=@($Message);Write-Host "PASS $Message"}
try{
    if($Mode -cne 'fresh'){
    $report.setupTimings.legacySetupMs=Install-Default $oldSetupPath $oldSetup
    Assert-Registration $root $old.Version -AllUsers
    Assert-Payload $root $old
    Assert-Links $root -AllUsers -Legacy
    if(Test-Path (Join-Path $root '.tsugi-versioned-machine')){throw 'Unexpected future machine marker on old public build'}
    Pass 'actual public1.1.9 Setup no override installed canonical HKLM legacy'
    $primary=Create-Standard 'primary'
    $v=Signal-From $primary 'old-visible'
    $report.setupTimings.legacyVisibleMs=$v.visibleMs
    $null=Assert-ExactProcessOwner ([int]$v.pid) (Join-Path $root 'current/Tsugi.exe') $old.Files['current/Tsugi.exe'] $primary.Sid $hostSession
    Signal-To $primary 'close-old'
    $null=Signal-From $primary 'old-closed'
    $report.setupTimings.machineMigrationSetupMs=Install-Default $aSetupPath $m.a.setup_sha256
    } else {
        $report.setupTimings.machineFreshSetupMs=Install-Default $aSetupPath $m.a.setup_sha256 -FreshAllUsers
        Pass 'fresh explicit All Users Setup installed canonical protected machine scope, no scope ambiguity'
    }
    Assert-Registration $root $A.Version -AllUsers
    Assert-Payload $root $A
    Assert-MachineLayout $root $A $m.a.helper_sha256
    Assert-Links $root -AllUsers -Machine
    $null=Assert-Committed $root $A -Legacy
    if($Mode -ceq 'fresh'){$primary=Create-Standard 'primary'}
    else{Signal-To $primary 'migration-complete'}
    $v=Signal-From $primary 'a-visible'
    $report.setupTimings.machineVisibleMs=$v.visibleMs
    $report.setupTimings.machineStableReadyMs=$v.readyMs
    Write-Host "MACHINE_SETUP_TIMINGS=$($report.setupTimings|ConvertTo-Json -Compress)"
    $oldApp=Assert-ExactProcessOwner ([int]$v.pid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
    if($Mode -ceq 'fresh'){Pass 'fresh machine stable launcher opened actual ordinary-account window and protected root'}
    else{Pass 'actual scope-preserving machine migration reopened ordinary original-user direct current app, stable shortcuts/marker/gate and protected root'}
    if($Mode -cin @('fresh','migration')){Signal-To $primary 'close-a'}
    else{
        if($Mode -ceq 'other-user'){
            $secondary=Create-Standard 'secondary' $oldApp.Id
            $other=Signal-From $secondary 'secondary-visible'
            $otherApp=Assert-ExactProcessOwner ([int]$other.pid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $secondary.Sid $hostSession
            Pass 'second genuine ordinary account has a real simultaneous visible TSUGI window in the hosted desktop session'
        }
        if($Mode -ceq 'success'){
            # Actual privileged repair/uninstall refusal while original
            # standard-user process holds its lifetime gate. Verify no
            # registered or payload mutation, not merely a status code.
            $null=Install-Verified $aSetupPath $m.a.setup_sha256 $root -AllUsers -ExpectFailure
            Assert-Registration $root $A.Version -AllUsers
            Assert-MachineLayout $root $A $m.a.helper_sha256
            $null=Assert-ExactProcessOwner $oldApp.Id (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
            Remove-VerifiedInstall $root -AllUsers -ExpectFailure
            Assert-Registration $root $A.Version -AllUsers
            Assert-Payload $root $A
            $null=Assert-ExactProcessOwner $oldApp.Id (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
            Pass 'actual machine repair and uninstall both refused while exact ordinary application held lifetime gate, without changing installation'
        }
        Signal-To $primary 'begin-fixture'
        $request=Signal-From $primary 'authorization'
        if(-not $request.refused){
            if([int]$request.parentPid -ne $oldApp.Id -or $request.requestNonce -cnotmatch '^[0-9a-f]{32}$'){throw 'Fixture authorization mismatched known old PID/nonce'}
            $broker=Assert-ExactProcessOwner ([int]$request.brokerPid) (Join-Path $root 'TsugiLauncher.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession -AllowHidden
            $null=Assert-ExactProcessOwner $oldApp.Id (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
            Assert-Hash (Join-Path $root 'TsugiMachineUpdater.exe') $m.a.helper_sha256
            # This launch is solely the explicit harness stand-in for approved
            # elevation, in a real distinct admin token. No worker-provided
            # code/path/URL/version is executed by the elevated host.
            $psi=[Diagnostics.ProcessStartInfo]::new()
            $psi.FileName=Join-Path $root 'TsugiMachineUpdater.exe'
            $psi.WorkingDirectory=$root
            $psi.UseShellExecute=$false
            $psi.CreateNoWindow=$true
            $fixtureMode=if($Mode -ceq 'rollback'){'fail-child'}elseif($Mode -ceq 'interrupted'){'pause-after-trial'}else{'normal'}
            foreach($arg in @('--machine-update-fixture',[string]$broker.Id,[string]$oldApp.Id,[string]$request.requestNonce,$bPath,[string]$B.Bytes,$B.Digest,$B.Commit,"v$($B.Version)",$fixtureMode)){$psi.ArgumentList.Add($arg)}
            $helper=[Diagnostics.Process]::Start($psi)
            $null=Assert-ExactProcessOwner $helper.Id $psi.FileName $m.a.helper_sha256 $hostIdentity.User.Value $hostSession -AllowHidden -Elevated
            $report.real_separate_admin_token=$true
            Authorize-FixtureObserver $primary $helper
            Pass 'actual protected helper started by explicit admin test permit while old ordinary app still visible'
        } elseif($Mode -cne 'other-user'){throw 'Unexpected refusal before helper consent'}
        if($Mode -ceq 'other-user'){
            $r=Signal-From $primary 'refused-or-canceled' 660000
            if($r.error -cne 'update-other-session-active'){throw 'Missing exact other-user refusal reason'}
            $null=Assert-ExactProcessOwner ([int]$r.pid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
            $null=Assert-ExactProcessOwner $otherApp.Id (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $secondary.Sid $hostSession
            Pass 'second simultaneous ordinary user prevents promotion/closure; both windows remain'
            Signal-To $secondary 'close-secondary'
            $null=Signal-From $secondary 'secondary-closed'
        } else {
            $r=Signal-From $primary 'prepared' 660000
            $null=Assert-ExactProcessOwner ([int]$r.pid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
            $null=Assert-Committed $root $A -Legacy
            $report.timings=@{prepareMs=$r.prepareMs}
            Pass 'exact B package verified and prepared before old actual ordinary window closed'
            Signal-To $primary 'authorize-close'
            switch($Mode){
              'success' {
                $done=Signal-From $primary 'committed' 120000
                $active=Assert-Committed $root $B
                $null=Assert-ExactProcessOwner ([int]$done.pid) (Join-Path $active 'current/Tsugi.exe') $B.Files['current/Tsugi.exe'] $primary.Sid $hostSession
                Assert-Registration $root $B.Version -AllUsers
                foreach($p in $done.PSObject.Properties){$report.timings[$p.Name]=$p.Value}
                Pass 'actual new renderer visible under original SID, durable staged commit and unchanged machine registration'
              }
              'rollback' {
                $done=Signal-From $primary 'rolled-back' 120000
                $null=Assert-Committed $root $A -Legacy
                $null=Assert-ExactProcessOwner ([int]$done.restoredPid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
                Pass 'actual visible candidate rejected and prior ordinary app/profile restored'
              }
              'interrupted' {
                $paused=Signal-From $primary 'trial-paused' 120000
                $j=Read-Journal $root
                if(-not $j.trial -or $j.active.commit -cne $A.Commit -or $j.trial.target.commit -cne $B.Commit -or $j.trial.target.package_sha256 -cne $B.Digest){throw 'Wrong actual trial before helper interruption'}
                # Interrupt only the exact disposable admin helper that this
                # harness itself started. No app or unrelated process killed.
                $null=Assert-ExactProcessOwner $helper.Id (Join-Path $root 'TsugiMachineUpdater.exe') $m.a.helper_sha256 $hostIdentity.User.Value $hostSession -AllowHidden -Elevated
                $helper.Kill()
                if(-not $helper.WaitForExit(30000)){throw 'Exact interrupted helper did not exit'}
                Signal-To $primary 'helper-interrupted'
                $done=Signal-From $primary 'interrupted-restored' 120000
                $null=Assert-Committed $root $A -Legacy -AllowTrial
                $restored=Assert-ExactProcessOwner ([int]$done.restoredPid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
                Pass 'actual exact protected helper interrupted during durable trial; prior ordinary app restored without wrong promotion'
                Signal-To $primary 'recover-pending'
                $retry=Signal-From $primary 'recovery-authorization'
                if([int]$retry.parentPid -ne $restored.Id -or $retry.requestNonce -cnotmatch '^[0-9a-f]{32}$'){throw 'Invalid elevated recovery request'}
                $newBroker=Assert-ExactProcessOwner ([int]$retry.brokerPid) (Join-Path $root 'TsugiLauncher.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession -AllowHidden
                $retryInfo=[Diagnostics.ProcessStartInfo]::new()
                $retryInfo.FileName=Join-Path $root 'TsugiMachineUpdater.exe'
                $retryInfo.WorkingDirectory=$root
                $retryInfo.UseShellExecute=$false
                $retryInfo.CreateNoWindow=$true
                $retryInfo.RedirectStandardError=$true
                $retryInfo.RedirectStandardOutput=$true
                foreach($arg in @('--machine-update-fixture',[string]$newBroker.Id,[string]$restored.Id,[string]$retry.requestNonce,$bPath,[string]$B.Bytes,$B.Digest,$B.Commit,"v$($B.Version)",'normal')){$retryInfo.ArgumentList.Add($arg)}
                Assert-Hash $retryInfo.FileName $m.a.helper_sha256
                $helper=[Diagnostics.Process]::Start($retryInfo)
                $retryStderr=$helper.StandardError.ReadToEndAsync()
                $retryStdout=$helper.StandardOutput.ReadToEndAsync()
                try {
                    $startup=[Diagnostics.Stopwatch]::StartNew()
                    do {
                        $helper.Refresh()
                        if($helper.HasExited -or $helper.Path){break}
                        Start-Sleep -Milliseconds 20
                    } while($startup.ElapsedMilliseconds -lt 1000)
                    $null=Assert-ExactProcessOwner $helper.Id $retryInfo.FileName $m.a.helper_sha256 $hostIdentity.User.Value $hostSession -AllowHidden -Elevated
                } catch {
                    $helper.Refresh()
                    Write-Host "Recovery helper pid=$($helper.Id) hasExited=$($helper.HasExited)"
                    if($helper.HasExited){Write-Host "Recovery helper exit=$($helper.ExitCode)";if($retryStderr.Wait(1500)){Write-Host "Recovery helper stderr: $($retryStderr.Result)"};if($retryStdout.Wait(1500)){Write-Host "Recovery helper stdout: $($retryStdout.Result)"}}
                    throw
                }
                Authorize-FixtureObserver $primary $helper 'recovery-'
                $clear=Signal-From $primary 'recovery-cleared' 660000
                $null=Assert-Committed $root $A -Legacy
                $null=Assert-ExactProcessOwner ([int]$clear.pid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
                Pass 'next genuinely authenticated elevated preparation cleared abandoned pending trial; cancellation preserved prior visible ordinary app'
              }
              'cancel' {
                $done=Signal-From $primary 'refused-or-canceled' 120000
                $null=Assert-ExactProcessOwner ([int]$done.pid) (Join-Path $root 'current/Tsugi.exe') $A.Files['current/Tsugi.exe'] $primary.Sid $hostSession
                Pass 'prepared update canceled without closing old app or promoting candidate'
              }
            }
        }
        if($helper -and -not $helper.WaitForExit(90000)){throw 'Protected helper did not release transaction after actual outcome'}
        if($Mode -ceq 'success' -and (-not $helper -or $helper.ExitCode -ne 0)){throw 'Successful protected helper did not exit zero'}
        Signal-To $primary 'close-final'
    }
    $complete=Signal-From $primary 'complete'
    if(-not $primary.Process.WaitForExit(45000) -or $primary.Process.ExitCode -ne 0){throw 'Actual ordinary worker failed'}
    if($secondary -and (-not $secondary.Process.WaitForExit(45000) -or $secondary.Process.ExitCode -ne 0)){throw 'Second actual ordinary worker failed'}
    Assert-WorkerProfile $primary $complete.profile
    if($Mode -cnotin @('fresh','migration') -and -not $complete.stableReopened){throw 'Missing actual normal stable launcher relaunch after transaction'}
    Remove-VerifiedInstall $root -AllUsers
    Assert-WorkerProfile $primary $complete.profile
    foreach($name in @('TsugiLauncher.exe','TsugiMachineUpdater.exe','.tsugi-versioned-machine','.tsugi-machine-gate','.tsugi-machine-versions','current/Tsugi.exe')){if(Test-Path -LiteralPath (Join-Path $root $name)){throw "Owned installed file remains: $name"}}
    if(Test-Path -LiteralPath $script:MachineReg){throw 'Machine registration retained after uninstall'}
    Pass 'actual machine uninstall removes owned state and preserves ordinary user profile'
    $report.result='passed'
}catch{$report.result='failed';$report.error=$_.Exception.Message;throw}
finally{
    $report|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $Evidence "machine-$Mode.json") -Encoding utf8
    foreach($role in @('primary','secondary')){
        $dir=Join-Path $lab "$role-evidence"
        if(Test-Path -LiteralPath $dir){foreach($file in Get-ChildItem -LiteralPath $dir -File){
            Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $Evidence "$role-$($file.Name)")
            if($file.Name -ceq 'standard-worker.log'){Get-Content -LiteralPath $file.FullName|Write-Host}
        }}
    }
    # Hosted runner is disposable. Never force kill unknown or visible app
    # processes, and never delete a live user profile/credential.
}
