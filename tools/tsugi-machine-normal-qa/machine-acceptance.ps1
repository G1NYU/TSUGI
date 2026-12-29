# Windows machine updater acceptance. Actual elevated host + ordinary visible
# workers, not an automation of UAC's secure desktop. Private diagnostic A/B
# is never a release package. Requires exact input pins from reviewed producer.
param([Parameter(Mandatory)][string]$InputManifest,[Parameter(Mandatory)][ValidateSet('fresh','migration')][string]$Mode,[Parameter(Mandatory)][string]$Evidence)
. (Join-Path $PSScriptRoot 'machine-common.ps1')
if($env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Disposable hosted Windows CI only'}
$hostIdentity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($hostIdentity)
if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Hosted administrative parent required'}
$hostSession=[Diagnostics.Process]::GetCurrentProcess().SessionId
Assert-FreshAccount
$m=Get-Content -LiteralPath $InputManifest -Raw|ConvertFrom-Json
if($m.format -ne 1 -or $m.fixture_only -ne $false){throw 'Only exact reviewed normal production candidate'}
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
    $cfg=@{format=1;fixture_only=$false;root=$lab;role=$Role;installRoot=$root;nonce=$id;mode=$Mode;workerSid=$sid;parentSession=$hostSession;primaryPid=$PrimaryPid;old=$fixture.old;a=$fixture.a;b=$fixture.b}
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
$report=[ordered]@{format=1;fixture_only=$false;mode=$Mode;result='pending';old_commit=$old.Commit;a_commit=$A.Commit;b_commit=if($B){$B.Commit}else{$null};uac_secure_desktop_exercised=$false;real_separate_admin_token=$false;fixture_observation_grants=0;checks=@();setupTimings=@{};timings=$null}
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
    foreach($exe in @('current/Tsugi.exe','TsugiLauncher.exe','TsugiMachineUpdater.exe')){
        $proc=Start-Process -FilePath (Join-Path $root $exe) -ArgumentList '--check-machine-fixture-disabled' -PassThru -Wait
        if($proc.ExitCode -ne 0){throw "Installed normal diagnostic-disabled probe failed: $exe"}
        $proc=Start-Process -FilePath (Join-Path $root $exe) -ArgumentList '--check-machine-launcher-protocol 1' -PassThru -Wait
        if($proc.ExitCode -ne 0){throw "Installed normal machine protocol probe failed: $exe"}
    }
    Pass 'exact installed app, stable launcher and privileged helper affirm diagnostic admission disabled and protocol 1'
    Signal-To $primary 'close-a'
    $complete=Signal-From $primary 'complete'
    if(-not $primary.Process.WaitForExit(45000) -or $primary.Process.ExitCode -ne 0){throw 'Actual ordinary worker failed'}
    if($secondary -and (-not $secondary.Process.WaitForExit(45000) -or $secondary.Process.ExitCode -ne 0)){throw 'Second actual ordinary worker failed'}
    Assert-WorkerProfile $primary $complete.profile
    if(-not $complete.stableReopened){throw 'Missing actual normal stable launcher relaunch after transaction'}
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
