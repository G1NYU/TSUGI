# Disposable standard worker only. No provider traffic or production activation.
param([Parameter(Mandatory)][string]$InputFile)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$script:qaStage='input';$script:qaChildExit=$null;$diagnosticRoot=$null
function Save-FailureDiagnostic([int]$Line) {
 if(!$diagnosticRoot){return}
 try {
  $dir=Get-Item -LiteralPath (Join-Path $diagnosticRoot 'worker-evidence') -Force
  if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe failure directory'}
  $json=@{schema=1;stage=$script:qaStage;scriptLine=$Line;childExit=$script:qaChildExit}|ConvertTo-Json -Compress
  $bytes=[Text.UTF8Encoding]::new($false).GetBytes($json)
  $stream=[IO.File]::Open((Join-Path $dir.FullName 'failure-diagnostic.json'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$stream.Write($bytes,0,$bytes.Length)} finally {$stream.Dispose()}
 }catch {}
}
try {
if(!$IsWindows){throw 'Windows hosted fixture only'}
$spec=Get-Content -LiteralPath $InputFile -Raw|ConvertFrom-Json
$root=[IO.Path]::GetFullPath([string]$spec.root)
if((Split-Path -Leaf $root) -cnotmatch '^TSUGI-SCANCORE-QA-[a-f0-9]{32}$' -or ([IO.Path]::GetDirectoryName($root) -ine [IO.Path]::GetPathRoot($root)) -or ([IO.Path]::GetPathRoot($root).TrimEnd([IO.Path]::DirectorySeparatorChar) -ine $env:SystemDrive)){throw 'Exact disposable root'}
if([IO.Path]::GetFullPath($InputFile) -ine (Join-Path $root 'worker-input.json')){throw 'Exact disposable input path'}
$diagnosticRoot=$root
$script:qaStage='hosted-guard'
if($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Hosted fixture only'}
$script:qaStage='token'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if($identity.User.Value -cne $spec.sid -or $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or [Diagnostics.Process]::GetCurrentProcess().SessionId -ne $spec.parentSession){throw 'Exact genuine standard worker'}
$script:qaStage='proxy-hash';$script:qaChildExit=$null
$proxy=Join-Path $root 'scancore-contained.exe'
if((Get-FileHash -LiteralPath $proxy).Hash.ToLowerInvariant() -cne $spec.proxySha){throw 'Exact compiled proxy'}
$script:qaStage='environment';$script:qaChildExit=$null
$env:TSUGI_SCANCORE_PROXY_SHA256=$spec.proxySha
$env:PYTHON=Join-Path $root 'input/tools/python/python.exe'
$env:CHROME_BINARY=Join-Path $root 'input/tools/chrome/chrome.exe'
$node=Join-Path $root 'input/tools/node/node.exe'
$script=Join-Path $root 'input/fixture/renderer-proof-windows.mjs'
$web=Join-Path $root 'input/web'
$evidence=Join-Path $root 'worker-evidence'
$env:TEMP=Join-Path $root 'worker-temp';$env:TMP=$env:TEMP
# Do not inherit host credentials, browser configuration or Node launch hooks.
foreach($n in @('NODE_OPTIONS','NODE_PATH','PYTHONHOME','PYTHONPATH','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','GH_TOKEN','GITHUB_TOKEN','PLAYWRIGHT_NODEJS_PATH','JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS')){[Environment]::SetEnvironmentVariable($n,$null,'Process')}
$env:PATH=(Split-Path -Parent $node)+';'+(Split-Path -Parent $env:PYTHON)+';'+(Join-Path $env:SystemRoot 'System32')
$script:qaStage='create-profile';$script:qaChildExit=$null
& $proxy create-profile
$script:qaChildExit=[int]$LASTEXITCODE
if($LASTEXITCODE -ne 0){throw 'Fresh exact AppContainer profile required'}
$script:qaStage='control-setup';$script:qaChildExit=$null
$empty=Join-Path $evidence 'empty-input';[IO.File]::WriteAllBytes($empty,[byte[]]::new(0))
$script:qaStage='control';$script:qaChildExit=$null
$control=Start-Process -FilePath $proxy -ArgumentList 'control' -RedirectStandardInput $empty -RedirectStandardOutput (Join-Path $evidence 'control.stdout') -RedirectStandardError (Join-Path $evidence 'control.stderr') -PassThru -Wait
$script:qaChildExit=[int]$control.ExitCode
if($control.ExitCode -ne 0){
 $log=Get-Item -LiteralPath (Join-Path $evidence 'control.stderr')
 if($control.ExitCode -ne 124 -or $log.Length -gt 65536 -or @((Get-Content -LiteralPath $log.FullName)|Where-Object {$_ -ceq 'SCANCORE_QA_CONTROL_UNCLASSIFIED_NO_CONNECTION_REAPED'}).Count -ne 1){throw 'Independent control failed; reading unsafe'}
}
$controlPass=$control.ExitCode -eq 0
# Separate contained process. If raw timeout was unclassified but file,
# same-listener and reap witnesses passed, preserve reading evidence as
# diagnostic only; final acceptance still fails.
$script:qaStage='renderer';$script:qaChildExit=$null
& $node $script $root $web 'testext.jar' (Join-Path $evidence 'browser')
$script:qaChildExit=[int]$LASTEXITCODE
if($LASTEXITCODE -ne 0){throw 'Actual authored renderer failed'}
$script:qaStage='remove-profile';$script:qaChildExit=$null
& $proxy remove-profile
$script:qaChildExit=[int]$LASTEXITCODE
if($LASTEXITCODE -ne 0){throw 'Exact AppContainer removal failed'}
if(!$controlPass){$script:qaStage='control-unclassified-after-renderer';$script:qaChildExit=124;Save-FailureDiagnostic 0;exit 124}
exit 0
} catch {
 $line=[Math]::Max(0,[Math]::Min(10000,[int]$_.InvocationInfo.ScriptLineNumber))
 Save-FailureDiagnostic $line
 throw 'Standard authored worker failed; bounded evidence retained'
}
