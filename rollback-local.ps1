# Roll back the local deployment to a known-good GHCR release.
#   .\rollback-local.ps1                 # -> 'previous'
#   .\rollback-local.ps1 -Tag <40-char commit sha>
# Windows equivalent of ansible/rollback.yml. See docs/05-incident-response.md.
# Start, success and failure are reported to the incident Telegram chat when
# TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set in .env.
param(
    [string]$Tag = "previous"
)
$ErrorActionPreference = "Stop"

if ($Tag -ne "previous" -and $Tag -ne "latest" -and $Tag -notmatch '^[0-9a-f]{40}$') {
    throw "Tag harus 'previous', 'latest', atau commit SHA 40 karakter."
}
if (-not (Test-Path ".env")) { throw ".env tidak ditemukan." }

# --- Incident notification (Telegram bot) ---
function Get-DotEnvValue([string]$Name) {
    $line = Get-Content ".env" | Where-Object { $_ -match "^\s*$Name\s*=" } | Select-Object -First 1
    if (-not $line) { return "" }
    return ($line -replace "^\s*$Name\s*=", "").Trim().Trim('"').Trim("'")
}
$telegramToken = Get-DotEnvValue "TELEGRAM_BOT_TOKEN"
$telegramChat = Get-DotEnvValue "TELEGRAM_CHAT_ID"

function Send-IncidentNotification([string]$Text) {
    if (-not $telegramToken -or -not $telegramChat) {
        Write-Host "[rollback] Telegram belum dikonfigurasi di .env - notifikasi dilewati."
        return
    }
    try {
        $body = @{ chat_id = $telegramChat; text = $Text } | ConvertTo-Json -Compress
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
        Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$telegramToken/sendMessage" `
            -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 10 | Out-Null
        Write-Host "[rollback] Notifikasi Telegram terkirim."
    } catch {
        # Never print the exception URL: it contains the bot token.
        Write-Warning "[rollback] Notifikasi Telegram gagal dikirim (rollback tetap dilanjutkan)."
    }
}

function Stop-Rollback([string]$Reason) {
    Send-IncidentNotification "[INSIDEN] ROLLBACK GAGAL`nTarget: $Tag`nSebab: $Reason`nEskalasi sesuai runbook RB-01."
    throw $Reason
}

$compose = @("-f", "docker-compose.yml", "-f", "docker-compose.ghcr.yml")
$env:IMAGE_TAG = $Tag

Send-IncidentNotification "[INSIDEN] ROLLBACK MANUAL DIMULAI`nTarget: $Tag`nHost: $env:COMPUTERNAME`nRunbook: docs/05-incident-response.md (RB-01)"

Write-Host "[rollback] Image yang berjalan sebelum rollback:"
docker compose @compose images

Write-Host "[rollback] Pull image tag '$Tag'..."
docker compose @compose pull backend frontend
if ($LASTEXITCODE -ne 0) { Stop-Rollback "Pull gagal. Pastikan tag '$Tag' ada di GHCR." }

Write-Host "[rollback] Restart service..."
docker compose @compose up -d --no-build
if ($LASTEXITCODE -ne 0) { Stop-Rollback "docker compose up gagal." }

Write-Host "[rollback] Health check..."
$healthy = $false
for ($i = 1; $i -le 20; $i++) {
    try {
        $r = Invoke-RestMethod -Uri "http://127.0.0.1/api/health" -TimeoutSec 5
        if ($r.status -eq "ok") { $healthy = $true; break }
    } catch { }
    Start-Sleep -Seconds 5
}
if (-not $healthy) { Stop-Rollback "Health check gagal setelah rollback." }

Write-Host "[rollback] Berhasil. Aplikasi sehat pada tag '$Tag'."
Send-IncidentNotification "[PULIH] ROLLBACK BERHASIL`nAplikasi sehat pada tag $Tag."
docker compose @compose images
