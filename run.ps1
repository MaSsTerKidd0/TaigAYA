[CmdletBinding()]
param(
    [uri]$ApiUrl,
    [ValidateRange(1, 65535)]
    [int]$Port,
    [AllowEmptyString()]
    [string]$TeamLeadIds,
    [AllowEmptyString()]
    [string]$AdminIds,
    # Starting password for Add user. Defaults to $env:TAIGAYA_DEFAULT_PASSWORD.
    [string]$DefaultPassword,
    [switch]$StartTaiga
)

$ErrorActionPreference = 'Stop'
$localApi = 'http://localhost:9000/api/v1/'
$node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) { throw 'Install Node.js 22 or newer to run TaigAYA.' }
$nodeVersion = & $node.Source --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
    throw 'TaigAYA requires Node.js 22 or newer.'
}

if (-not $PSBoundParameters.ContainsKey('ApiUrl')) {
    $ApiUrl = if ($env:TAIGA_API_URL) { $env:TAIGA_API_URL } else { $localApi }
}
if (-not $ApiUrl.IsAbsoluteUri -or $ApiUrl.Scheme -notin @('http', 'https') -or
    $ApiUrl.UserInfo -or $ApiUrl.Query -or $ApiUrl.Fragment) {
    throw 'Use an HTTP(S) Taiga API base URL such as http://localhost:9000/api/v1/.'
}
$apiBase = $ApiUrl.AbsoluteUri.TrimEnd('/') + '/'
$isLocalStack = $apiBase -cin @($localApi, 'http://127.0.0.1:9000/api/v1/')

if (-not $PSBoundParameters.ContainsKey('Port')) {
    $configuredPort = 9100
    if ($env:TAIGAYA_PORT -and (-not [int]::TryParse($env:TAIGAYA_PORT, [ref]$configuredPort) -or
        $configuredPort -lt 1 -or $configuredPort -gt 65535)) {
        throw 'TAIGAYA_PORT must be an integer between 1 and 65535.'
    }
    $Port = $configuredPort
}
# Keep environment-supplied IDs with the API they were configured for.
$configuredApi = if ($env:TAIGA_API_URL) { $env:TAIGA_API_URL } else { $localApi }
$useConfiguredIds = -not $PSBoundParameters.ContainsKey('ApiUrl') -or $apiBase -ceq ($configuredApi.TrimEnd('/') + '/')
function Get-RoleIds($variable, $localFile) {
    $ids = if ($useConfiguredIds) { [Environment]::GetEnvironmentVariable($variable) }
    $path = Join-Path $PSScriptRoot ('upstream/' + $localFile)
    if (-not $ids -and $isLocalStack -and (Test-Path -LiteralPath $path -PathType Leaf)) {
        $ids = (Get-Content -LiteralPath $path -Raw).Trim()
    }
    return $ids
}
if (-not $PSBoundParameters.ContainsKey('TeamLeadIds')) {
    $TeamLeadIds = Get-RoleIds 'TAIGAYA_TEAM_LEAD_IDS' 'taigaya-team-lead-ids.txt'
}
if (-not $PSBoundParameters.ContainsKey('AdminIds')) {
    $AdminIds = Get-RoleIds 'TAIGAYA_ADMIN_IDS' 'taigaya-admin-ids.txt'
}

if ($StartTaiga) {
    if (-not $isLocalStack) { throw '-StartTaiga requires the local Taiga API on port 9000.' }
    $docker = Get-Command docker -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $docker) { throw 'Docker Desktop is required for -StartTaiga.' }
    $compose = Join-Path $PSScriptRoot 'upstream/taiga-docker/docker-compose.yml'
    $override = Join-Path $PSScriptRoot 'upstream/taigaya-dev.compose.yml'
    $envFile = Join-Path $PSScriptRoot 'upstream/taigaya-dev.env'
    foreach ($file in @($compose, $override, $envFile)) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "Missing local Taiga configuration: $file"
        }
    }
    $taigayaOverride = Join-Path $PSScriptRoot 'packaging/compose.taigaya.yml'
    $composeArgs = @('compose', '--project-name', 'taigaya-dev', '--env-file', $envFile,
        '-f', $compose, '-f', $override, '-f', $taigayaOverride, 'up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '120')
    & $docker.Source @composeArgs
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the local Taiga stack. Check Docker Desktop and the local images.' }

    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        try {
            $null = Invoke-WebRequest -Uri ($apiBase + 'projects') -UseBasicParsing -TimeoutSec 3
            break
        } catch {
            if ([DateTime]::UtcNow -ge $deadline) { throw 'The local Taiga API did not become ready.' }
            Start-Sleep -Seconds 2
        }
    } while ($true)
}

$settings = @{
    TAIGA_API_URL = $apiBase
    TAIGAYA_PORT = [string]$Port
    TAIGAYA_TEAM_LEAD_IDS = $TeamLeadIds
    TAIGAYA_ADMIN_IDS = $AdminIds
    TAIGAYA_DEFAULT_PASSWORD = if ($PSBoundParameters.ContainsKey('DefaultPassword')) { $DefaultPassword } else { $env:TAIGAYA_DEFAULT_PASSWORD }
}
$previous = @{}
foreach ($name in $settings.Keys) { $previous[$name] = Get-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
try {
    foreach ($name in $settings.Keys) { Set-Item -LiteralPath "Env:$name" -Value ([string]$settings[$name]) }
    & $node.Source --disable-warning=ExperimentalWarning (Join-Path $PSScriptRoot 'server.js')
    $exitCode = $LASTEXITCODE
} finally {
    foreach ($name in $settings.Keys) {
        if ($previous[$name]) { Set-Item -LiteralPath "Env:$name" -Value $previous[$name].Value }
        else { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
    }
}
exit $exitCode
