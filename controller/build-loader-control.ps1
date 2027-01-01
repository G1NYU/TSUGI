# Hosted diagnostic control only. No SDK/header fallback or production build.
param(
 [Parameter(Mandatory)][string]$Source,
 [Parameter(Mandatory)][string]$OutputDirectory,
 [Parameter(Mandatory)][string]$RustProbe
)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Hosted disposable build only'}
$vc=Join-Path $env:ProgramFiles 'Microsoft Visual Studio/18/Enterprise/VC/Tools/MSVC/14.44.35207/bin/Hostx64/x64'
$cl=Join-Path $vc 'cl.exe';$link=Join-Path $vc 'link.exe'
$clSha='e87e78b3ef6580b75aebda843f8a22e874612d9f766344046551399f898eb226'
$linkSha='49a5df25c3182a22684375b1d62a025016deffccea247894fe5ca2c85610c6a6'
$sdkLib=Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/Lib/10.0.26100.0/um/x64/Kernel32.Lib'
foreach($p in @($cl,$link,$sdkLib,$Source,$RustProbe)){
 $i=Get-Item -LiteralPath $p -Force
 if($i.PSIsContainer -or ($i.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $i.Length -lt 1 -or $i.Length -gt 64MB){throw 'Exact plain bounded tool/build input required'}
}
if((Get-FileHash -LiteralPath $cl).Hash.ToLowerInvariant() -cne $clSha -or (Get-FileHash -LiteralPath $link).Hash.ToLowerInvariant() -cne $linkSha){throw 'Exact reviewed Redo MSVC compiler/linker unavailable'}
if(Test-Path -LiteralPath $OutputDirectory){throw 'Fresh control build output required'}
New-Item -ItemType Directory -Path $OutputDirectory|Out-Null
$obj=Join-Path $OutputDirectory 'loader-control.obj';$exe=Join-Path $OutputDirectory 'loader-control.exe'
# Only explicit tool paths, no inherited compiler option injection or library search.
$saved=@{}
foreach($name in @('PATH','CL','_CL_','LINK','_LINK_','LIB','LIBPATH','INCLUDE')){
 $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
 [Environment]::SetEnvironmentVariable($name,$null,'Process')
}
try{
 $env:PATH="$vc;$(Join-Path $env:SystemRoot 'System32');$env:SystemRoot"
 & $cl '/nologo' '/c' '/O2' '/W4' '/WX' '/Zl' '/GS' "/Fo:$obj" $Source|Out-Host
 if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $obj -PathType Leaf)){throw 'Exact no-CRT control compile failed'}
 & $link '/nologo' '/NODEFAULTLIB' '/ENTRY:qa_entry' '/MACHINE:X64' '/SUBSYSTEM:CONSOLE' '/DYNAMICBASE' '/HIGHENTROPYVA' '/NXCOMPAT' '/CETCOMPAT' "/OUT:$exe" $obj $sdkLib|Out-Host
 if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Exact no-CRT control link failed'}
 function Get-ImageImports([string]$Path) {
   $data=[IO.File]::ReadAllBytes($Path)
   if($data.Length -lt 512 -or $data.Length -gt 64MB -or [BitConverter]::ToUInt16($data,0) -ne 0x5a4d){throw 'Invalid bounded PE image'}
   $pe=[BitConverter]::ToInt32($data,0x3c)
   if($pe -lt 64 -or $pe -gt $data.Length-160 -or [BitConverter]::ToUInt32($data,$pe) -ne 0x4550 -or [BitConverter]::ToUInt16($data,$pe+4) -ne 0x8664 -or [BitConverter]::ToUInt16($data,$pe+24) -ne 0x20b){throw 'Expected x64 PE32+ executable'}
   $flags=[BitConverter]::ToUInt16($data,$pe+24+70)
   $out=@(& $link '/dump' '/imports' $Path 2>&1)
   if($LASTEXITCODE -ne 0 -or $out.Count -gt 16384){throw 'Bounded pinned linker import inspection failed'}
   $dlls=@(foreach($row in $out){if([string]$row -match '^\s+([A-Za-z0-9._-]+\.dll)\s*$'){$Matches[1].ToLowerInvariant()}})
   $functions=@(foreach($row in $out){if([string]$row -cmatch '^\s+[0-9A-Fa-f]+\s+([A-Za-z_][A-Za-z0-9_@?]*)\s*$'){$Matches[1]}})
   if($dlls.Count -lt 1 -or $dlls.Count -gt 128){throw 'Unexpected bounded import module list'}
   [pscustomobject]@{sha256=(Get-FileHash -LiteralPath $Path).Hash.ToLowerInvariant();bytes=$data.Length;dlls=@($dlls|Sort-Object -Unique);moduleEntries=$dlls.Count;functions=$functions;ordinalImports=@($out -match '\bOrdinal\s+[0-9]+').Count;delayImports=@($out -match 'delay load imports').Count;dynamicBase=(($flags -band 0x40) -ne 0);highEntropyVa=(($flags -band 0x20) -ne 0);nxCompat=(($flags -band 0x100) -ne 0)}
 }
 $control=Get-ImageImports $exe
 $probe=Get-ImageImports $RustProbe
 $wanted=@('ExitProcess','GetStdHandle','WriteFile')
 if($control.moduleEntries -ne 1 -or $control.dlls.Count -ne 1 -or $control.dlls[0] -cne 'kernel32.dll' -or $control.functions.Count -ne 3 -or @(Compare-Object @($control.functions|Sort-Object) $wanted -CaseSensitive).Count -ne 0 -or $control.ordinalImports -ne 0 -or $control.delayImports -ne 0 -or !$control.dynamicBase -or !$control.highEntropyVa -or !$control.nxCompat){throw 'Exact kernel32-only control import/mitigation gate failed'}
 Write-Host "Loader control static imports: kernel32.dll/GetStdHandle/WriteFile/ExitProcess; no delay imports; DEP/ASLR exact"
 Write-Host "Rust probe static import modules: $($probe.dlls -join ',')"
 # The SDK library is a newly observed installed fixed-version import artifact;
 # record its actual hash and validate the resulting PE import table exactly.
 [pscustomobject]@{schema=1;fixture_only=$true;toolset='14.44.35207';sdk='10.0.26100.0';cl_sha256=$clSha;link_sha256=$linkSha;kernel32_import_library_sha256=(Get-FileHash -LiteralPath $sdkLib).Hash.ToLowerInvariant();source_sha256=(Get-FileHash -LiteralPath $Source).Hash.ToLowerInvariant();control=$control;rust_probe=@{sha256=$probe.sha256;bytes=$probe.bytes;dlls=$probe.dlls;delay_imports=$probe.delayImports;ordinal_imports=$probe.ordinalImports}}
}finally{
 foreach($name in $saved.Keys){[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
}
