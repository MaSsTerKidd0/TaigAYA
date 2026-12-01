<#
.SYNOPSIS
Creates or resets the Taiga "admin" account with a simple password, for a
Taiga stack running in Docker on this PC (development).

.EXAMPLE
./tools/Set-TaigaAdmin.ps1
./tools/Set-TaigaAdmin.ps1 -Project taigaya-offline -Password admin

Prints the admin's numeric Taiga ID. Put it in TAIGAYA_ADMIN_IDS.
The bundled ZIP does the same with: Start-Taiga.cmd admin [password]
#>
[CmdletBinding()]
param(
    [string]$Project = 'taigaya-offline',
    [string]$Password = 'admin'
)

$ErrorActionPreference = 'Stop'
$container = docker ps --filter "label=com.docker.compose.project=$Project" `
    --filter 'label=com.docker.compose.service=taiga-back' --format '{{.Names}}' | Select-Object -First 1
if (-not $container) { throw "No running taiga-back container in Docker project '$Project'. Start Taiga first." }

# Keep in sync with packaging/taiga-local.cjs. Single quotes only, so Windows passes it intact.
$script = "import os; from django.contrib.auth import get_user_model; U = get_user_model(); " +
    "u = U.objects.filter(username='admin').first() or U(username='admin', email='admin@taigaya.local', full_name='Admin'); " +
    "u.is_active = True; u.is_superuser = True; setattr(u, 'verified_email', True); " +
    "u.set_password(os.environ['TAIGAYA_ADMIN_PASSWORD']); u.save(); print(u.id)"

$env:TAIGAYA_ADMIN_PASSWORD = $Password
try {
    $id = docker exec -e TAIGAYA_ADMIN_PASSWORD $container python manage.py shell -c $script
    if ($LASTEXITCODE -ne 0) { throw 'Taiga could not save the admin account.' }
} finally {
    Remove-Item Env:TAIGAYA_ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
Write-Host "Admin account ready. Username: admin  Password: $Password  Taiga ID: $($id | Select-Object -Last 1)"
Write-Host 'Set TAIGAYA_ADMIN_IDS to that ID (run.ps1 -AdminIds or taigaya.env).'
