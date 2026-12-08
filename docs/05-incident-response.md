# 05 — SOP Respon Insiden & Rollback

## 1. Peran

| Peran | Tanggung jawab |
|---|---|
| **Incident Commander (IC)** | Memimpin, menetapkan severity, memutuskan rollback/isolasi, komunikasi |
| **Responder teknis** | Investigasi log/metrics, menjalankan playbook |
| **Scribe** | Mencatat timeline di tiket insiden (`INC-YYYYMMDD-NN`) |

## 2. Klasifikasi severity

| Sev | Contoh | Target respon | Target pemulihan |
|---|---|---|---|
| **SEV-1** | Layanan mati, kebocoran data, akun admin diambil alih | 15 menit | 1 jam |
| **SEV-2** | Brute force aktif, error 5xx > 5%, probing IDOR/privilege | 30 menit | 4 jam |
| **SEV-3** | Latensi tinggi, alert tunggal rate-limit | 1 hari kerja | 3 hari |

## 3. Siklus (NIST SP 800-61)

```mermaid
flowchart LR
  P[1. Persiapan] --> D[2. Deteksi & Analisis]
  D --> C[3. Containment]
  C --> E[4. Eradikasi]
  E --> R[5. Recovery]
  R --> L[6. Post-incident review]
  L --> P
```

1. **Persiapan** — monitoring stack berjalan, alert dirutekan, playbook teruji (lihat §6 drill).
2. **Deteksi** — sumber: alert Prometheus/Alertmanager, alert Suricata (Loki ruler → Alertmanager), notifikasi bot Telegram, laporan pengguna, kegagalan health gate deploy.
3. **Analisis** — buka Grafana *Cloud Laundry - Security Overview*; korelasikan dengan `request_id`/`ip` di Loki.
4. **Containment** — pilih runbook di §4.
5. **Eradikasi** — perbaiki akar masalah lewat PR (pipeline penuh harus hijau, tanpa bypass gate).
6. **Recovery** — deploy rilis perbaikan dengan `ansible/deploy.yml` (health gate + auto-rollback).
7. **Review** — isi template §7 maksimal 5 hari kerja setelah insiden; tambahkan rule/test baru agar insiden serupa tertangkap otomatis.

## 4. Runbook

### RB-01 Backend down
Alert: `BackendDown` (critical).
1. `docker compose ps` dan `docker compose logs --tail 200 backend` — cari `server.startup_failed`.
2. Jika terjadi setelah deploy → **rollback** (§5).
3. Jika DB tidak sehat: `docker compose logs db`; pastikan volume `mariadb_data` utuh sebelum restart.
4. Verifikasi `curl http://localhost/api/health` → `{"status":"ok"}`.

### RB-02 Error rate / latensi tinggi
Alert: `HighServerErrorRate`, `HighLatencyP95`.
1. Loki: `{compose_service="backend"} | json | level="error"` → kelompokkan per `context`.
2. Jika berkorelasi dengan rilis baru → rollback.
3. Jika karena beban → cek panel request rate, pertimbangkan menurunkan `limit_req`.

### RB-03 Brute force / credential stuffing
Alert: `BruteForceLoginSuspected`, `RateLimiterTriggered`, Suricata sid 1000030.
1. Loki: `{compose_service="backend", category="audit"} | json | event="auth.login.failure"` → identifikasi `ip` dan `email_hash`.
2. Rate limiter sudah memblokir otomatis (429). Jika serangan terdistribusi, blokir IP/range di firewall host atau Nginx (`deny <ip>;`).
3. Jika ada `auth.login.success` dari IP penyerang → anggap **akun bocor**: nonaktifkan akun (`PATCH /api/admin/users/:id/active {"is_active": false}`) → lanjut RB-05.
4. Kumpulkan bukti: `ansible-playbook -i ansible/inventory.ini ansible/contain-incident.yml -e action=collect_evidence`.

### RB-04 Authorization probing (IDOR / privilege escalation)
Alert: `AuthorizationDeniedSpike`, Suricata sid 1000040.
1. Loki: `... | json | event="authz.denied"` → `user_id`, `path`, `ip`.
2. Nonaktifkan akun pelaku bila akun valid digunakan untuk probing.
3. Pastikan tidak ada respons 200 ke resource milik orang lain (cek `http.request` dengan `user_id` yang sama).

### RB-05 Token / secret compromise
Alert: `InvalidTokenSpike`, atau ditemukan secret di repo (Gitleaks).
1. **Rotasi `JWT_SECRET`** (semua sesi dicabut):
   `ansible-playbook -i ansible/inventory.ini ansible/contain-incident.yml -e action=rotate_jwt`
2. Rotasi kredensial lain yang bocor (DB, GHCR token, Grafana).
3. Jika secret ter-commit: hapus dari history (`git filter-repo`), force-push sesuai prosedur, dan anggap secret tetap bocor (wajib dirotasi).
4. Bila kompromi berat → isolasi: `... contain-incident.yml -e action=isolate` (mematikan edge, DB dan log tetap ada untuk forensik).

## 5. Rollback

| Metode | Kapan | Perintah |
|---|---|---|
| **Otomatis** saat deploy | Health gate gagal setelah rilis | `ansible-playbook -i ansible/inventory.ini ansible/deploy.yml -e image_tag=<sha>` → block/rescue mengembalikan image yang sebelumnya berjalan, verifikasi health, lalu menandai play gagal |
| Registry | Rilis buruk sudah jadi `latest` | GitHub Actions → **Rollback - Restore Previous Image** → *Run workflow* (selalu ke `:previous`, tanpa input — Checkov CKV_GHA_7). Rollback ke SHA tertentu: Ansible / PowerShell di bawah. Catat ID insiden di log insiden |
| Host (Linux/WSL) | Setelah rollback registry | `ansible-playbook -i ansible/inventory.ini ansible/rollback.yml [-e image_tag=<sha>]` |
| Host (Windows) | Sama | `.\rollback-local.ps1 [-Tag <sha>]` |

CD selalu menandai rilis sebelumnya sebagai `:previous` sebelum memperbarui `:latest`, dan setiap rilis punya tag SHA yang immutable.

### 5.1 Notifikasi insiden (bot Telegram)

Rollback tidak berjalan diam-diam: setiap tahap respon insiden mengirim pesan ke chat Telegram tim.

| Kejadian | Pengirim | Pesan |
|---|---|---|
| Alert Prometheus (`BruteForceLoginSuspected`, `BackendDown`, …) dan Suricata (`SuricataIDSAlert`, `SuricataAttackBurst`) | Alertmanager → `alert-receiver` (`monitoring/alert-receiver/server.js`) | 🚨 FIRING / ✅ RESOLVED + ringkasan + runbook |
| Deploy gagal health gate | `ansible/deploy.yml` (rescue) | 🚨 insiden dibuka, lalu ⏪ rollback otomatis berhasil |
| Deploy berhasil | `ansible/deploy.yml` | ✅ rilis sehat |
| Rollback manual | `ansible/rollback.yml`, `rollback-local.ps1` | mulai, berhasil, atau gagal (dengan sebab) |
| Rollback registry | workflow **Rollback - Restore Previous Image** | berhasil / gagal |
| Containment | `ansible/contain-incident.yml` | bukti dikumpulkan / JWT dirotasi / aplikasi diisolasi |
| Security gate BLOCKED, image dipublikasikan / gagal | `ci.yml`, `cd.yml` | ⛔ / ✅ / 🚨 |

Konfigurasi: buat bot lewat **@BotFather** (`/newbot`), kirim satu pesan ke bot, ambil `chat.id` dari `https://api.telegram.org/bot<TOKEN>/getUpdates`, lalu isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID` di `.env` (host: Alertmanager receiver, Ansible, PowerShell) dan sebagai **GitHub Actions secrets** (pipeline). Token tidak pernah di-commit; bila kosong, notifikasi dilewati dan proses pemulihan tetap berjalan. Kegagalan mengirim pesan tidak pernah menggagalkan rollback.

## 6. Drill (latihan) — wajib sebelum demo
| Drill | Cara memicu | Hasil yang diharapkan |
|---|---|---|
| Brute force | 15× login salah | 429 setelah ~6 percobaan, alert `BruteForceLoginSuspected` firing, receiver `/alerts/security` menerima webhook |
| Serangan web | `curl "http://localhost/api/services?q=1' OR 1=1"`, UA `sqlmap` | Alert Suricata 1000002/1000020 di Grafana, `SuricataIDSAlert` firing di Alertmanager, pesan Telegram |
| Rilis rusak | deploy image yang langsung exit | `deploy.yml` auto-rollback, aplikasi kembali sehat |

### Hasil drill rilis rusak (lokal, 2026-12-01)
Image backend `:bad` sengaja dibuat langsung `exit 1`:
```text
DEPLOY good -> "Release good is healthy."      ok=6 failed=0
DEPLOY bad  -> Start release bad: "dependency failed to start: container backend is unhealthy"
            -> rescue: Re-tag known-good images as :rollback -> Restart -> Verify rollback health OK
            -> "Release bad failed its health gate and was AUTOMATICALLY ROLLED BACK to the previous images."
               ok=6 changed=2 failed=1 rescued=1
setelah:    GET /api/health -> {"status":"ok"}; container berjalan dengan image :rollback
```

## 7. Template post-incident review
```markdown
# INC-YYYYMMDD-NN — <judul>
- Severity / durasi / dampak (pengguna, data):
- Timeline (UTC): deteksi → containment → recovery
- Akar masalah:
- Apa yang berjalan baik / buruk:
- Action items (pemilik, tenggat): rule Semgrep/ZAP/Suricata baru? test regresi? alert baru?
```
