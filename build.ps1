[CmdletBinding()]
param([string]$NodeArchive, [switch]$IncludeDocker)

$ErrorActionPreference = 'Stop'
$nodeVersion = '22.23.5'
$nodeFile = "node-v$nodeVersion-win-x64.zip"
$nodeHash = '4A191082E9706866830379D577D2CC8A50C776FCD9436A8D061B063ED0D9A0E3'
$nodeUrl = "https://nodejs.org/dist/v$nodeVersion/$nodeFile"

function Confirm-NodeArchive([string]$Path) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -cne $nodeHash) {
        throw "Node.js archive SHA-256 does not match the pinned release. Supply the official $nodeFile from $nodeUrl."
    }
}

if ($NodeArchive) {
    $NodeArchive = (Resolve-Path -LiteralPath $NodeArchive).ProviderPath
    Confirm-NodeArchive $NodeArchive
} else {
    $cache = Join-Path $PSScriptRoot 'upstream/portable-runtime'
    New-Item -ItemType Directory -Force -Path $cache | Out-Null
    $NodeArchive = Join-Path $cache $nodeFile
    if (!(Test-Path -LiteralPath $NodeArchive -PathType Leaf)) {
        $download = Join-Path $cache ([guid]::NewGuid().ToString() + '.tmp')
        try {
            Write-Host "Downloading Node.js $nodeVersion for Windows x64"
            Invoke-WebRequest -Uri $nodeUrl -OutFile $download -UseBasicParsing -TimeoutSec 120
            Confirm-NodeArchive $download
            Move-Item -LiteralPath $download -Destination $NodeArchive -Force
        } finally {
            if (Test-Path -LiteralPath $download -PathType Leaf) { Remove-Item -LiteralPath $download }
        }
    } else {
        Confirm-NodeArchive $NodeArchive
    }
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$dist = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$packageName = if ($IncludeDocker) { 'TaigAYA-win-x64-with-docker.zip' } else { 'TaigAYA-win-x64.zip' }
$output = Join-Path $dist $packageName
$temporary = Join-Path $dist ([guid]::NewGuid().ToString() + '.tmp')
$dockerArchive = $temporary + '.tar'
$compression = [IO.Compression.CompressionLevel]::Optimal
$files = @(
    'package.json', 'server.js', 'project-work.js', 'profile-data.js', 'user-roles.js',
    'analytics.js', 'analytics-export.js',
    'public/index.html', 'public/dashboard.js', 'public/dashboard.css', 'public/profile.js',
    'public/profile.css', 'public/analytics.js', 'public/analytics.css',
    'public/avatars/software.png', 'public/avatars/avionics.png', 'public/avatars/takshaon.png',
    'vendor/sheetjs-0.20.3.cjs', 'vendor/SHEETJS-LICENSE.txt'
)
$launcherFiles = @('Start-TaigAYA.cmd', 'taigaya.env', 'READ-ME.txt')

try {
    if ($IncludeDocker) {
        $dockerRoot = Join-Path $PSScriptRoot 'upstream/taiga-docker'
        $dockerBundle = & (Join-Path $PSScriptRoot 'packaging/Export-TaigaDocker.ps1') -Checkout $dockerRoot -Archive $dockerArchive
    }
    $source = [IO.Compression.ZipFile]::OpenRead($NodeArchive)
    try {
        $zip = [IO.Compression.ZipFile]::Open($temporary, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($name in $files) {
                [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip, (Join-Path $PSScriptRoot $name), "TaigAYA/$name", $compression
                ) | Out-Null
            }
            foreach ($name in $launcherFiles) {
                [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip, (Join-Path $PSScriptRoot "packaging/$name"), "TaigAYA/$name", $compression
                ) | Out-Null
            }
            if ($IncludeDocker) {
                $dockerFiles = @{
                    'Start-Taiga.cmd' = Join-Path $PSScriptRoot 'packaging/Start-Taiga.cmd'
                    'docker/taiga-local.cjs' = Join-Path $PSScriptRoot 'packaging/taiga-local.cjs'
                    'docker/docker-compose.yml' = Join-Path $dockerRoot 'docker-compose.yml'
                    'docker/compose.taigaya.yml' = Join-Path $PSScriptRoot 'packaging/compose.taigaya.yml'
                    'docker/taiga-ldap.env' = Join-Path $PSScriptRoot 'packaging/taiga-ldap.env'
                    'docker/taiga-gateway/taiga.conf' = Join-Path $dockerRoot 'taiga-gateway/taiga.conf'
                    'docker/TAIGA-DOCKER-LICENSE.txt' = Join-Path $dockerRoot 'LICENSE'
                }
                foreach ($name in $dockerFiles.Keys) {
                    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                        $zip, $dockerFiles[$name], "TaigAYA/$name", $compression
                    ) | Out-Null
                }
                foreach ($name in $dockerBundle.Keys) {
                    $entry = $zip.CreateEntry("TaigAYA/docker/$name", $compression)
                    $writer = [IO.StreamWriter]::new($entry.Open())
                    try { $writer.Write($dockerBundle[$name]) } finally { $writer.Dispose() }
                }
                [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip, $dockerArchive, 'TaigAYA/docker/images.tar', [IO.Compression.CompressionLevel]::NoCompression
                ) | Out-Null
            }
            foreach ($name in @('node.exe', 'LICENSE')) {
                $entry = $source.GetEntry("node-v$nodeVersion-win-x64/$name")
                if (!$entry) { throw "The Node.js archive is missing $name." }
                $inputStream = $entry.Open()
                try {
                    $outputStream = $zip.CreateEntry("TaigAYA/runtime/$name", $compression).Open()
                    try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
                } finally {
                    $inputStream.Dispose()
                }
            }
        } finally {
            $zip.Dispose()
        }
    } finally {
        $source.Dispose()
    }
    Move-Item -LiteralPath $temporary -Destination $output -Force
} finally {
    if (Test-Path -LiteralPath $temporary -PathType Leaf) { Remove-Item -LiteralPath $temporary }
    if (Test-Path -LiteralPath $dockerArchive -PathType Leaf) { Remove-Item -LiteralPath $dockerArchive }
}

Write-Host "Built $output"
Write-Host ('SHA-256 ' + (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash)
