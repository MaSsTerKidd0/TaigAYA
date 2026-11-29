[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Checkout,
    [Parameter(Mandatory)][string]$Archive,
    # Folder with the Dockerfile for TaigAYA's taiga-back (LDAP sign-in and account fixes).
    [string]$BackContext = (Join-Path $PSScriptRoot 'taiga-back')
)

$ErrorActionPreference = 'Stop'
$docker = (Get-Command docker -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$compose = Join-Path $Checkout 'docker-compose.yml'
if (!(Test-Path -LiteralPath $compose -PathType Leaf)) { throw 'The taiga-docker checkout is required to bundle images.' }

$config = & $docker compose --env-file (Join-Path $Checkout '.env') -f $compose config --no-interpolate --format json
if ($LASTEXITCODE) { throw 'Could not read the Taiga Compose service images.' }

$services = ($config | Out-String | ConvertFrom-Json).services.PSObject.Properties
$archiveTags = [ordered]@{}
$sourceTags = @{}
$overrides = @('services:')
foreach ($service in $services) {
    $source = $service.Value.image
    if (!$source) { throw "The $($service.Name) service requires a prebuilt image." }
    if ($service.Name -eq 'taiga-back') {
        # Needs network access for pip. The result ships in images.tar.
        Write-Host "Building TaigAYA taiga-back (LDAP sign-in) from $source"
        & $docker build --build-arg "TAIGA_BACK_IMAGE=$source" --tag 'taigaya/taiga-back:latest' $BackContext
        if ($LASTEXITCODE) { throw 'Could not build the TaigAYA taiga-back image. Check network access for pip.' }
        $source = 'taigaya/taiga-back:latest'
    }
    if (!$sourceTags.ContainsKey($source)) {
        $details = & $docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}} {{json .RootFS.Layers}}' $source
        if ($LASTEXITCODE -or $details -notmatch '^(sha256:([a-f0-9]{12})[a-f0-9]{52}) (linux/amd64 \[.+\])$') {
            throw "Load the Linux x64 image $source into Docker before building the offline ZIP."
        }
        $id = $Matches[1]
        $shortId = $Matches[2]
        # Single-platform exports can change the image index ID while preserving the filesystem layers.
        $fingerprint = $Matches[3]
        $imageName = ($source -split '/')[-1] -replace '[:@].*$', ''
        $tag = "taigaya-offline/${imageName}:${shortId}"
        & $docker image tag $id $tag
        if ($LASTEXITCODE) { throw "Could not tag $source for the offline bundle." }
        $sourceTags[$source] = $tag
        $archiveTags[$tag] = $fingerprint
    }
    $overrides += "  $($service.Name):", "    image: $($sourceTags[$source])", '    pull_policy: never'
    if ($service.Name -eq 'taiga-gateway') {
        $overrides += '    ports: !override', '      - "127.0.0.1:${TAIGA_LOCAL_PORT}:80"'
    }
}

Write-Host "Saving $($archiveTags.Count) Taiga images for Linux x64"
& $docker image save --platform linux/amd64 --output $Archive @($archiveTags.Keys)
if ($LASTEXITCODE) { throw 'Docker failed to export the Taiga images.' }

return @{
    'compose.offline.yml' = ($overrides -join "`n") + "`n"
    'images.json' = ($archiveTags | ConvertTo-Json) + "`n"
}
