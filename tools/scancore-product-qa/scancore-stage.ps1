$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$qa=Join-Path $env:GITHUB_WORKSPACE 'tools/scancore-pepper-live-qa'
$archive=Join-Path $env:RUNNER_TEMP 'scancore-runtime21.zip';$compiler=Join-Path $env:RUNNER_TEMP 'scancore-kotlin-2.4.21.zip'
$producer=Join-Path $env:RUNNER_TEMP 'scancore-pepper-source-producer';$work=Join-Path $env:RUNNER_TEMP 'scancore-pepper-source-work';$stage=Join-Path $env:RUNNER_TEMP 'scancore-pepper-stage';$compiled=Join-Path $env:RUNNER_TEMP 'scancore-pepper-compiled.zip'
Invoke-WebRequest -Uri 'https://github.com/medium-gh/scancore/releases/download/extensions-runtime-21/SCANCORE-extensions-runtime-21-windows-x64.zip' -OutFile $archive
if((Get-Item -LiteralPath $archive).Length -ne 119765557 -or (Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant() -cne '674bd17fe9ec0b47826bb7a947b47d17e344bf382998770dd18a19160afed45f'){throw 'Official runtime pin mismatch'}
Invoke-WebRequest -Uri 'https://github.com/JetBrains/kotlin/releases/download/v2.4.21/kotlin-compiler-2.4.21.zip' -OutFile $compiler
if((Get-Item -LiteralPath $compiler).Length -ne 89733618 -or (Get-FileHash -LiteralPath $compiler).Hash.ToLowerInvariant() -cne '7cc140e76daf416a0424a5557f99afd7ca89ebd463ea1101261e3e01c33e75cd'){throw 'Exact Kotlin compiler mismatch'}
$zip=Join-Path $qa 'pepper-source-producer.zip'
if((Get-Item -LiteralPath $zip).Length -ne 130504 -or (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -cne 'e5771fcb042814b60c5909840de94f815aac24455193ec00bd9232a82091e1ea'){throw 'Exact reviewed source-only checkpoint mismatch'}
Expand-Archive -LiteralPath $zip -DestinationPath $producer
if((Get-FileHash -LiteralPath (Join-Path $producer 'pepper-source.zip')).Hash.ToLowerInvariant() -cne 'f59a9f27c678b415c6069a997edf6bfbe5db3d8ed2da60d966911377624cdffc' -or (Get-FileHash -LiteralPath (Join-Path $producer 'pepper-compile-source-modules.py')).Hash.ToLowerInvariant() -cne '38fd1841e90512c92a8344a02ec0a8763842310e777800101d408ae8783a61e7' -or (Get-FileHash -LiteralPath (Join-Path $producer 'pepper-build_stage.py')).Hash.ToLowerInvariant() -cne 'd7ff9aa92d8ad0d1d4957acd0fd618706bcd06cc6df69e9bd835679c7ab51f71'){throw 'Exact source/strict producer member mismatch'}
python (Join-Path $producer 'pepper-compile-source-modules.py') $archive $compiler (Join-Path $producer 'pepper-source.zip') (Join-Path $env:JAVA_HOME 'bin/java.exe') $work $compiled
if($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $compiled).Length -ne 453832 -or (Get-FileHash -LiteralPath $compiled).Hash.ToLowerInvariant() -cne 'fbdcda166249a4fbcd3fdb3854460f912a07e5ba2171c63fc3196c9047273bba'){throw 'Strict exact source compile mismatch'}
New-Item -ItemType Directory -Path $stage|Out-Null
$runtime=Join-Path $stage 'reader-scancore-runtime'
python (Join-Path $producer 'pepper-build_stage.py') $archive $compiled (Join-Path $producer 'pepper-source.zip') $runtime
if($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath (Join-Path $runtime 'runtime-manifest.json')).Hash.ToLowerInvariant() -cne '3c6622b028db43029da936639a1c7d76d1532ea88e0c227b66b04d5b53d0cef5'){throw 'Exact derived runtime manifest mismatch'}
Move-Item -LiteralPath (Join-Path $runtime 'runtime-manifest.json') -Destination (Join-Path $runtime 'manifest.json')
Write-Host 'SCANCORERUNTIME_STAGE_PIN_OK'
