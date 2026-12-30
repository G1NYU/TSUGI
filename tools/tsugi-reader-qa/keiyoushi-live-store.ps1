# Exercise the packaged server on loopback with isolated, disposable data.
# No user credentials, extension repositories, or third-party source requests.
param(
    [Parameter(Mandatory = $true)][string]$Runtime,
    [switch]$UpstreamLayout
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$runtimeRoot = (Resolve-Path -LiteralPath $Runtime).Path
$java = Join-Path $runtimeRoot 'jre/bin/java.exe'
# Preserve the known-working upstream relative layout for both staging paths.
$jar = Join-Path $runtimeRoot 'bin/Suwayomi-Server.jar'
if (-not (Test-Path -LiteralPath $java -PathType Leaf) -or
    -not (Test-Path -LiteralPath $jar -PathType Leaf)) {
    throw 'Reading runtime is not packaged'
}
$archive = [IO.Compression.ZipFile]::OpenRead($jar)
try {
    $graphqlClasses = @($archive.Entries | Where-Object {
        $_.FullName -like 'suwayomi/tachidesk/graphql/*.class'
    }).Count
    Write-Host "Packaged GraphQL classes: $graphqlClasses"
    if ($graphqlClasses -eq 0) { throw 'No GraphQL classes in server JAR' }
} finally { $archive.Dispose() }
$data = Join-Path ([IO.Path]::GetTempPath()) ('tsugi-read-smoke-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $data | Out-Null
$process = $null
$listener = $null
$client = $null
function Write-ReadingStartupDiagnostics {
    # The fixture has no external source or user data. Still log only exception
    # class and code symbol names, never exception messages or full log lines.
    $logText = ((Get-Content -LiteralPath (Join-Path $data 'stdout.txt') -ErrorAction SilentlyContinue) + (Get-Content -LiteralPath (Join-Path $data 'stderr.txt') -ErrorAction SilentlyContinue)) -join "`n"
    foreach ($marker in @('BindException', 'UnsupportedClassVersionError', 'NoClassDefFoundError', 'OutOfMemoryError', 'ConfigException', 'SQLException', 'ExceptionInInitializerError', 'Javalin started')) {
        if ($logText.Contains($marker)) { Write-Host "Reading startup marker: $marker" }
    }
    $types = [regex]::Matches($logText, '(?m)^\s*(?:Caused by:\s*|Exception in thread "[^"]+"\s+)?((?:java|javax|kotlin|org|com|suwayomi|xyz|io|net)\.[A-Za-z0-9_.$]+(?:Exception|Error))(?=[:\s]|$)')
    foreach ($type in ($types | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique -First 12)) {
        Write-Host "Reading startup exception type: $type"
    }
    $frames = [regex]::Matches($logText, '(?m)^\s*at\s+((?:java|javax|kotlin|org|com|suwayomi|xyz|io|net)\.[A-Za-z0-9_.$<>]+)\(')
    foreach ($frame in ($frames | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique -First 20)) {
        Write-Host "Reading startup frame: $frame"
    }
}
try {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    $listener = $null
    $user = 'tsugi-smoke'
    $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    $config = @"
server.ip = "127.0.0.1"
server.port = $port
server.webUIEnabled = false
server.initialOpenInBrowserEnabled = false
server.systemTrayEnabled = false
server.kcefEnabled = false
server.authMode = "basic_auth"
server.authUsername = "$user"
server.authPassword = "$password"
server.extensionRepos = []
server.globalUpdateInterval = 0
"@
    $config | Set-Content -LiteralPath (Join-Path $data 'server.conf') -Encoding utf8
    $args = @(
        ('"-Dsuwayomi.tachidesk.config.server.rootDir=' + $data + '"'),
        '-Dsuwayomi.tachidesk.config.server.ip=127.0.0.1',
        "-Dsuwayomi.tachidesk.config.server.port=$port",
        '-Dsuwayomi.tachidesk.config.server.webUIEnabled=false',
        '-Dsuwayomi.tachidesk.config.server.initialOpenInBrowserEnabled=false',
        '-Dsuwayomi.tachidesk.config.server.systemTrayEnabled=false',
        '-Dsuwayomi.tachidesk.config.server.kcefEnabled=false',
        '-jar', ('"' + $jar + '"')
    )
    $process = Start-Process -FilePath $java -ArgumentList $args -WorkingDirectory $runtimeRoot -PassThru -NoNewWindow `
        -RedirectStandardOutput (Join-Path $data 'stdout.txt') `
        -RedirectStandardError (Join-Path $data 'stderr.txt')
    $url = "http://127.0.0.1:$port/api/graphql"
    # Use a direct, no-proxy HttpClient for this fixed loopback endpoint.
    # Avoid PowerShell web cmdlet auth policy and never follow redirects.
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(5)
    $auth = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${user}:$password"))
    $query = @{ query = 'query TsugiSmoke { aboutServer { version } sources(first: 1) { nodes { id name lang } } }' } | ConvertTo-Json -Compress
    function Invoke-ReadingProbe([ValidateSet('valid', 'missing', 'invalid')][string]$CredentialMode) {
        $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Post, $url)
        try {
            $request.Content = [Net.Http.StringContent]::new($query, [Text.Encoding]::UTF8, 'application/json')
            if ($CredentialMode -eq 'valid') {
                $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Basic', $auth)
            } elseif ($CredentialMode -eq 'invalid') {
                $invalidAuth = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${user}:intentionally-invalid"))
                $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Basic', $invalidAuth)
            }
            $response = $client.SendAsync($request).GetAwaiter().GetResult()
            try {
                $status = [int]$response.StatusCode
                $body = $null
                $content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                $contentType = $response.Content.Headers.ContentType
                if ($status -eq 200 -or ($null -ne $contentType -and $contentType.MediaType -match 'json') -or $content.TrimStart().StartsWith('{')) {
                    $body = $content | ConvertFrom-Json -AsHashtable
                }
                # GraphQL omits errors on success and can omit data on refusal.
                # Dictionary indexing and explicit shape checks keep those valid
                # responses usable even when the caller uses StrictMode Latest.
                $errors = $null
                $responseData = $null
                $version = $null
                $sources = $null
                if ($body -is [Collections.IDictionary]) {
                    $errors = $body['errors']
                    $responseData = $body['data']
                    if ($responseData -is [Collections.IDictionary]) {
                        $sources = $responseData['sources']
                        $about = $responseData['aboutServer']
                        if ($about -is [Collections.IDictionary]) { $version = $about['version'] }
                    }
                }
                return @{
                    Status = $status
                    Errors = $errors
                    Data = $responseData
                    Version = $version
                    Sources = $sources
                    BasicChallenge = @($response.Headers.WwwAuthenticate | Where-Object { $_.Scheme -eq 'Basic' }).Count -gt 0
                }
            } finally { $response.Dispose() }
        } finally { $request.Dispose() }
    }
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    $ready = $false
    $last = 'No HTTP response'
    $lastPrinted = ''
    while ([DateTime]::UtcNow -lt $deadline) {
        $process.Refresh()
        if ($process.HasExited) {
            Write-ReadingStartupDiagnostics
            throw "Reading server exited during startup (exit $($process.ExitCode))"
        }
        try {
            $result = Invoke-ReadingProbe 'valid'
            $last = "HTTP $($result.Status)"
            if ($result.Status -eq 200) {
                if ($result.Errors) {
                    $last += ': GraphQL errors (' + @($result.Errors).Count + ')'
                } elseif ($result.Version -and $null -ne $result.Sources) {
                    $ready = $true
                    break
                } else {
                    $last += ': expected fields missing'
                }
            }
        } catch {
            $last = 'Probe exception: ' + $_.Exception.GetBaseException().GetType().Name
        }
        if ($last -ne $lastPrinted) {
            Write-Host "Reading startup: $last"
            $lastPrinted = $last
        }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) {
        $portBound = @(Get-NetTCPConnection -OwningProcess $process.Id -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq $port }).Count -gt 0
        Write-ReadingStartupDiagnostics
        throw "Authenticated reading GraphQL startup probe failed ($last; loopback port bound: $portBound)"
    }
    # Upstream getTachideskVersion() returns "v2.4.<commit count>".
    if ([string]$result.Version -cne 'v2.4.2373') {
        throw 'Unexpected reading server version'
    }
    Write-Host 'PASS: authenticated GraphQL query and exact upstream version v2.4.2373.'
    $bound = @(Get-NetTCPConnection -OwningProcess $process.Id -State Listen -ErrorAction SilentlyContinue)
    if (-not ($bound | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq $port }) -or
        ($bound | Where-Object { $_.LocalAddress -notin @('127.0.0.1', '::1') })) {
        throw 'Reading server did not bind exclusively to loopback'
    }
    Write-Host 'PASS: loopback-only binding.'
    # Probe both negative cases before evaluating them. Never log response
    # bodies, header values, credentials or other server configuration.
    $negative = @{}
    foreach ($mode in @('missing', 'invalid')) {
        $probe = Invoke-ReadingProbe $mode
        $hasSources = $null -ne $probe.Sources
        $errorCount = if ($probe.Errors) { @($probe.Errors).Count } else { 0 }
        Write-Host "Reading auth ($mode): HTTP $($probe.Status); Basic challenge: $($probe.BasicChallenge); protected data: $hasSources; GraphQL errors: $errorCount"
        $negative[$mode] = $probe
    }
    foreach ($mode in @('missing', 'invalid')) {
        $probe = $negative[$mode]
        if ($null -ne $probe.Sources) {
            throw "Protected source query accepted $mode credentials"
        }
        # The pinned runtime returns 404 plus WWW-Authenticate: Basic for
        # both negative probes (run 45381568224). A bare 404, redirect, or
        # arbitrary error does not prove rejection; require the challenge.
        if ($probe.Status -notin @(401, 404) -or -not $probe.BasicChallenge -or $null -ne $probe.Data) {
            throw "Unexpected reading auth response ($mode): HTTP $($probe.Status); Basic challenge: $($probe.BasicChallenge)"
        }
    }
    # Prove the same endpoint is still available with the correct credential,
    # ruling out a missing route or a server that stopped during the probes.
    $again = Invoke-ReadingProbe 'valid'
    if ($again.Status -ne 200 -or $again.Errors -or
        $again.Version -cne 'v2.4.2373' -or
        $null -eq $again.Sources) {
        throw 'Authenticated reading endpoint failed after negative probes'
    }
    Write-Host 'PASS: bundled Java, pinned Suwayomi version, authenticated GraphQL sources, missing and invalid credentials rejected, loopback-only binding.'
    # Separate isolated QA: public extension metadata only, never install or
    # instantiate a third-party extension, never browse any manga/content.
    $client.Timeout = [TimeSpan]::FromSeconds(120)
    function Invoke-PublicMetadata([string]$Document,[hashtable]$Variables,[string]$Key) {
        $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Post, $url)
        try {
            $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Basic', $auth)
            $request.Content = [Net.Http.StringContent]::new((@{query=$Document;variables=$Variables}|ConvertTo-Json -Compress -Depth 10),[Text.Encoding]::UTF8,'application/json')
            $response=$client.SendAsync($request).GetAwaiter().GetResult()
            try {
                if([int]$response.StatusCode -ne 200){throw 'Public metadata query failed HTTP'}
                $body=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json -AsHashtable
                if($body['errors'] -or -not ($body['data'] -is [Collections.IDictionary]) -or $null -eq $body['data'][$Key]){throw 'Pinned runtime rejected public metadata query'}
                return $body['data'][$Key]
            } finally { $response.Dispose() }
        } finally { $request.Dispose() }
    }
    $index = 'https://github.com/keiyoushi/extensions/raw/repo/index.pb'
    $package = 'eu.kanade.tachiyomi.extension.en.mangakakalot'
    $store = Invoke-PublicMetadata 'mutation TsugiAddStore($input: AddExtensionStoreInput!) { addExtensionStore(input: $input) { extensionStore { name badgeLabel indexUrl signingKey isLegacy } } }' @{input=@{indexUrl=$index}} 'addExtensionStore'
    if($store['extensionStore']['indexUrl'] -notin @($index,'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb','https://raw.githubusercontent.com/keiyoushi/extensions/refs/heads/repo/index.pb','https://github.com/keiyoushi/extensions/raw/refs/heads/repo/index.pb')){throw 'Runtime registered unexpected canonical store identity'}
    $null=Invoke-PublicMetadata 'mutation TsugiRefreshExtensions($input: FetchExtensionsInput!) { fetchExtensions(input: $input) { __typename } }' @{input=@{}} 'fetchExtensions'
    $record=Invoke-PublicMetadata 'query TsugiExtension($pkg: String!) { extension(pkgName: $pkg) { pkgName name storeIndexUrl apkName versionName versionCodeLong isInstalled hasUpdate isObsolete apkUrl jarUrl source { nodes { id } totalCount } } }' @{pkg=$package} 'extension'
    if($record['pkgName'] -cne $package -or $record['isInstalled'] -ne $false -or $record['isObsolete'] -ne $false -or $record['storeIndexUrl'] -cne $store['extensionStore']['indexUrl']){throw 'Unexpected exact uninstalled metadata record'}
    $apk=[string]$record['apkUrl'];$jarUrl=[string]$record['jarUrl']
    if($apk -cnotmatch '^https://github\.com/keiyoushi/extensions/releases/download/[A-Za-z0-9._-]+/tachiyomi-en\.mangakakalot-v[0-9.]+\.apk
} finally {
    if ($client) { $client.Dispose() }
    if ($listener) { $listener.Stop() }
    if ($process) {
        $process.Refresh()
        if (-not $process.HasExited) {
            $process.Kill($true)
            if (-not $process.WaitForExit(10000)) { throw 'Reading server failed to stop' }
        }
        $process.Dispose()
    }
    Remove-Item -LiteralPath $data -Recurse -Force
}
){throw 'Pinned runtime did not expose canonical release APK URL'}
    if($jarUrl -and $jarUrl -cnotmatch '^https://github\.com/keiyoushi/extensions/releases/download/[A-Za-z0-9._-]+/tachiyomi-en\.mangakakalot-v[0-9.]+\.jar
} finally {
    if ($client) { $client.Dispose() }
    if ($listener) { $listener.Stop() }
    if ($process) {
        $process.Refresh()
        if (-not $process.HasExited) {
            $process.Kill($true)
            if (-not $process.WaitForExit(10000)) { throw 'Reading server failed to stop' }
        }
        $process.Dispose()
    }
    Remove-Item -LiteralPath $data -Recurse -Force
}
){throw 'Pinned runtime did not expose canonical release JAR URL'}
    Write-Host "PASS pinned JVM actual registered Keiyoushi index identity: $($record['storeIndexUrl']); version=$($record['versionName']) code=$($record['versionCodeLong']); package=$package; canonical public APK URL=$apk; canonical public JAR URL=$jarUrl; signer metadata=$($store['extensionStore']['signingKey']); no extension installed."

} finally {
    if ($client) { $client.Dispose() }
    if ($listener) { $listener.Stop() }
    if ($process) {
        $process.Refresh()
        if (-not $process.HasExited) {
            $process.Kill($true)
            if (-not $process.WaitForExit(10000)) { throw 'Reading server failed to stop' }
        }
        $process.Dispose()
    }
    Remove-Item -LiteralPath $data -Recurse -Force
}
