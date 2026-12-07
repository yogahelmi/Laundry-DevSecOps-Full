# Roll back the local deployment to a known-good GHCR release.
#   .\rollback-local.ps1                 # -> 'previous'
#   .\rollback-local.ps1 -Tag <40-char commit sha>
# Windows equivalent of ansible/rollback.yml. See docs/05-incident-response.md.
param(
    [string]$Tag = "previous"
)
$ErrorActionPreference = "Stop"

if ($Tag -ne "previous" -and $Tag -ne "latest" -and $Tag -notmatch '^[0-9a-f]{40}$') {
    throw "Tag harus 'previous', 'latest', atau commit SHA 40 karakter."
}
if (-not (Test-Path ".env")) { throw ".env tidak ditemukan." }

$compose = @("-f", "docker-compose.yml", "-f", "docker-compose.ghcr.yml")
$env:IMAGE_TAG = $Tag

Write-Host "[rollback] Image yang berjalan sebelum rollback:"
docker compose @compose images

Write-Host "[rollback] Pull image tag '$Tag'..."
docker compose @compose pull backend frontend
if ($LASTEXITCODE -ne 0) { throw "Pull gagal. Pastikan tag '$Tag' ada di GHCR." }

Write-Host "[rollback] Restart service..."
docker compose @compose up -d --no-build
if ($LASTEXITCODE -ne 0) { throw "docker compose up gagal." }

Write-Host "[rollback] Health check..."
$healthy = $false
for ($i = 1; $i -le 20; $i++) {
    try {
        $r = Invoke-RestMethod -Uri "http://127.0.0.1/api/health" -TimeoutSec 5
        if ($r.status -eq "ok") { $healthy = $true; break }
    } catch { }
    Start-Sleep -Seconds 5
}
if (-not $healthy) { throw "Health check gagal setelah rollback. Eskalasi sesuai runbook RB-01." }

Write-Host "[rollback] Berhasil. Aplikasi sehat pada tag '$Tag'."
docker compose @compose images
