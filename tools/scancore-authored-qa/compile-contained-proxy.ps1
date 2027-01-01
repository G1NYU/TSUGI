# SOURCE ONLY: fail-closed hosted toolchain pin; no production build/install.
param(
 [Parameter(Mandatory)][string]$SourceDirectory,
 [Parameter(Mandatory)][string]$OutputDirectory,
 [switch]$InspectToolchainOnly,
 [string]$ExpectedClSha256,
 [string]$ExpectedLinkSha256,
 [string]$ExpectedToolset,
 [string]$ExpectedSdkVersion,
 [string]$ExpectedSdkFilesJson
)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Hosted disposable build only'}
# The caller must initialize the exact x64 MSVC developer environment.
$cl=(Get-Command cl.exe -ErrorAction Stop).Source
$link=(Get-Command link.exe -ErrorAction Stop).Source
$toolset=$env:VCToolsVersion.TrimEnd('\')
$sdk=$env:WindowsSDKVersion.TrimEnd('\')
$vc=[IO.Path]::GetFullPath($env:VCToolsInstallDir)
$sdkDir=[IO.Path]::GetFullPath($env:WindowsSdkDir)
if($toolset -cnotmatch '^14\.[0-9]{2}\.[0-9]{5}$' -or $sdk -cnotmatch '^10\.0\.[0-9]{5}\.0$' -or $cl -ine (Join-Path $vc 'bin/Hostx64/x64/cl.exe') -or $link -ine (Join-Path $vc 'bin/Hostx64/x64/link.exe')){throw 'Exact x64 MSVC/SDK toolchain required'}
$sdkFiles=@('Include/um/Windows.h','Include/um/NetFw.h','Include/um/UserEnv.h','Lib/um/x64/Userenv.Lib','Lib/um/x64/Advapi32.Lib','Lib/um/x64/Bcrypt.Lib','Lib/um/x64/Ws2_32.Lib')
$sdkActual=@(foreach($relative in $sdkFiles){
  $parts=$relative.Split('/',2);$path=Join-Path $sdkDir "$($parts[0])/$sdk/$($parts[1])"
  $file=Get-Item -LiteralPath $path -Force
  if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 256MB){throw 'Exact SDK headers and libraries required'}
  @{relative=$relative;sha256=(Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant()}
})
$clHash=(Get-FileHash -LiteralPath $cl).Hash.ToLowerInvariant()
$linkHash=(Get-FileHash -LiteralPath $link).Hash.ToLowerInvariant()
if($InspectToolchainOnly){
  # Low-cost inspection only, no source compilation or executable launch.
  @{toolset=$toolset;sdkVersion=$sdk;clSha256=$clHash;linkSha256=$linkHash;files=$sdkActual}|ConvertTo-Json -Depth 4 -Compress
  return
}
if($ExpectedClSha256 -cnotmatch '^[a-f0-9]{64}$' -or $ExpectedLinkSha256 -cnotmatch '^[a-f0-9]{64}$' -or $clHash -cne $ExpectedClSha256 -or $linkHash -cne $ExpectedLinkSha256 -or $toolset -cne $ExpectedToolset -or $sdk -cne $ExpectedSdkVersion){throw 'Exact independently reviewed compiler and SDK pins required'}
if(!$ExpectedSdkFilesJson -or $ExpectedSdkFilesJson.Length -gt 4096){throw 'Exact reviewed SDK file digests required'}
$sdkExpected=@($ExpectedSdkFilesJson|ConvertFrom-Json -AsHashtable -Depth 3)
if($sdkExpected.Count -ne $sdkFiles.Count){throw 'Exact SDK digest cohort required'}
foreach($row in $sdkActual){
  $matches=@($sdkExpected|Where-Object {$_ -is [System.Collections.IDictionary] -and $_.Count -eq 2 -and $_.Contains('relative') -and $_.Contains('sha256') -and $_.relative -is [string] -and $_.relative -ceq $row.relative -and $_.sha256 -is [string] -and $_.sha256 -ceq $row.sha256})
  if($matches.Count -ne 1){throw 'Exact reviewed SDK file digest mismatch'}
}
if(Test-Path -LiteralPath $OutputDirectory){throw 'Fresh isolated output required'}
New-Item -ItemType Directory -Path $OutputDirectory|Out-Null
$cpp=Join-Path $SourceDirectory 'scancore-contained-proxy.cpp'
$header=Join-Path $SourceDirectory 'ordinary_controller.scancore-qa.hpp'
if(!(Test-Path -LiteralPath $cpp -PathType Leaf) -or !(Test-Path -LiteralPath $header -PathType Leaf)){throw 'Exact reviewed QA source required'}
$out=Join-Path $OutputDirectory 'scancore-contained.exe';$obj=Join-Path $OutputDirectory 'scancore-contained.obj'
$arguments=@('/nologo','/std:c++20','/EHsc','/MT','/O2','/W4','/DUNICODE','/D_UNICODE',"/Fo:$obj","/Fe:$out",$cpp,'/link','/MACHINE:X64','/SUBSYSTEM:CONSOLE','Userenv.lib','Advapi32.lib','Bcrypt.lib','Ws2_32.lib')
& $cl @arguments
if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $out -PathType Leaf) -or (Get-Item -LiteralPath $out).Length -lt 4096 -or (Get-Item -LiteralPath $out).Length -gt 16MB){throw 'Exact hosted contained QA helper compile failed'}
@{schema=1;toolset=$toolset;sdkVersion=$sdk;clSha256=$clHash;linkSha256=$linkHash;sdkFiles=$sdkActual;proxySha256=(Get-FileHash -LiteralPath $out).Hash.ToLowerInvariant();cppSha256=(Get-FileHash -LiteralPath $cpp).Hash.ToLowerInvariant();headerSha256=(Get-FileHash -LiteralPath $header).Hash.ToLowerInvariant()}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $OutputDirectory 'proxy-build-receipt.json') -Encoding utf8
