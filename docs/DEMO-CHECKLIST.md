# Checklist Demo ke Dosen

Urutan: **A. Persiapan malam ini** → **B. Alur demo per rubrik** → **C. Pertanyaan yang mungkin muncul**.

## A. Persiapan (malam ini, wajib)

- [x] **Commit & push** semua perubahan ke `security-hardening` (`.env` tidak ikut).
- [x] **Pull Request** #3 `security-hardening → main`: CI + DAST hijau.
- [ ] (Opsional) Tambah secret `NVD_API_KEY` (gratis di nvd.nist.gov) → *Settings → Secrets → Actions*. Tanpa ini Dependency-Check dilewati.
- [x] **Branch protection** `main`: required status checks `Security quality gate` + `Deploy staging stack and run ZAP baseline + API scan`. Perubahan ke `main` sekarang harus lewat PR.
- [x] PR #3 di-merge → workflow **CD** sukses → image `latest`, `previous`, dan tag SHA ada di GHCR (tab *Packages*).
- [ ] Tambah ke `.env`: `GRAFANA_ADMIN_USER=admin` dan `GRAFANA_ADMIN_PASSWORD=<password kuat>` (kalau tidak, stack monitoring gagal start).
- [ ] Nyalakan **Docker Desktop**, lalu uji coba sekali stack lengkap:
  ```powershell
  docker compose -f docker-compose.yml -f docker-compose.monitoring.yml -f docker-compose.ids.yml up -d --build
  ```
- [ ] Buka `docs/threat-dragon/cloud-laundry.json` di **OWASP Threat Dragon** (3 diagram: DFD Level 0, 1, 2 + ancaman T-01 s.d. T-13), rapikan posisi bila perlu, lalu export gambar untuk laporan.
- [ ] Siapkan bukti **sebelum vs sesudah** (rubrik minta ini): run CI lama (commit `6f51328`/`0b30651`) vs run baru, `artifacts/before-fix/zap-api-report.html` vs `artifacts/zap-api-report.html`.

## B. Alur demo per rubrik

| No | Aspek (bobot) | Tool | Status | Yang ditunjukkan saat demo |
|---|---|---|---|---|
| 1.1 | Application design (5%) | Mermaid (arsitektur, ERD, sequence) | ✅ | `docs/01-application-design.md` |
| 1.2 | Threat modeling (10%) | STRIDE + **OWASP Threat Dragon** | ✅ | `docs/02-threat-model.md` (18 ancaman + mitigasi) + `docs/threat-dragon/cloud-laundry.json` dibuka di Threat Dragon |
| 2.1 | SAST (10%) | **Semgrep** (OWASP Top 10, nodejs, express, github-actions + 6 rule custom) | ✅ | Job `SAST - Semgrep`, artifact `semgrep-report`, tab *Security → Code scanning*, `security/semgrep.yml` |
| 2.2 | SCA (8%) | **npm audit**, **retire.js**, **OWASP Dependency-Check**, SBOM | ✅ (Dependency-Check butuh `NVD_API_KEY`) | Job `backend-tests`, `frontend-build`, `dependency-check` + laporan HTML |
| 2.3 | Secrets (7%) | **Gitleaks** (full history) + Trivy secret | ✅ | `.gitleaks.toml` (allowlist terdokumentasi), `.env` di `.gitignore`. Demo: commit secret palsu di branch uji → job merah |
| 3.1 | Container scanning (5%) | **Trivy** image + SBOM CycloneDX | ✅ | Job `Container scan - backend/frontend`, artifact `sbom-*`; base `node:22-alpine` & `nginx-unprivileged`, non-root |
| 3.2 | IaC security (5%) | **Checkov** + Trivy misconfig | ✅ | Job `IaC security - Checkov`, artifact `checkov-sarif`; cerita `CKV_DOCKER_2` → tambah HEALTHCHECK |
| 3.3 | Network & cloud (10%) | Docker network segmentation, Nginx rate limit, **Suricata** IDS | ✅ | Lihat demo terminal di bawah |
| 4.1 | Quality gate & fail-fast (10%) | GitHub Actions `security-gate` + branch protection | ✅ (setelah push) | Summary job `Security quality gate`, PR terblokir saat merah |
| 4.2 | DAST (10%) | **OWASP ZAP** baseline + API scan aktif terautentikasi | ✅ | Workflow `DAST - OWASP ZAP`, artifact `owasp-zap-*`, before-fix: XSS 40014 → 0 FAIL |
| 4.3 | Pipeline efficiency (5%) | Job paralel, matrix, cache npm/gha/Trivy, cancel-in-progress, timeout | ✅ | Graph run CI + isi tabel durasi di `docs/03-devsecops-pipeline.md` §3 |
| 5.1 | Logging & SIEM (10%) | Log JSON + audit trail, **Loki + Promtail + Grafana** | ✅ | Grafana Explore query audit / `{job="suricata"}` |
| 5.2 | Monitoring & alerting (10%) | **Prometheus**, **Alertmanager**, **Grafana** dashboard | ✅ | Alert `BruteForceLoginSuspected` firing di Prometheus `/alerts` |
| 5.3 | Incident response & rollback (5%) | **Ansible** (deploy auto-rollback, rollback, containment), workflow Rollback | ✅ | `docs/05-incident-response.md`, `ansible/`, `.\rollback-local.ps1` |
| 6.x | Dokumentasi (15%) | — | ✅ | folder `docs/`, `docs/RUBRIK-BUKTI.md` |

### Demo terminal (siapkan di satu jendela PowerShell)

```powershell
# 3.3 Segmentasi: frontend TIDAK bisa menjangkau database
docker compose exec frontend sh -c "nc -z -w2 db 3306; echo exit=$?"

# 3.3 /metrics tidak terekspos ke publik
curl.exe -s -o NUL -w "%{http_code}`n" http://localhost/metrics       # harapan: 404

# 3.3 Rate limit: serangan cepat -> 401 x6 lalu 429 (diblokir Nginx)
1..14 | % { curl.exe -s -o NUL -w "%{http_code} " -H "Content-Type: application/json" -d '{\"email\":\"x@x.com\",\"password\":\"salahsalah\"}' http://localhost/api/auth/login }

# 5.2 Alert: serangan LAMBAT (jeda 7 detik) supaya lolos rate limit Nginx dan tercatat backend.
# Setelah total 8 login gagal dalam 5 menit -> alert BruteForceLoginSuspected + RateLimiterTriggered firing (~30 detik kemudian)
1..8 | % { curl.exe -s -o NUL -w "%{http_code} " -H "Content-Type: application/json" -d '{\"email\":\"x@x.com\",\"password\":\"salahsalah\"}' http://localhost/api/auth/login; Start-Sleep 7 }

# 3.3 Suricata: payload SQLi/XSS/traversal
curl.exe -s "http://localhost/api/services?q=1%20UNION%20SELECT%201" -o NUL
curl.exe -s "http://localhost/.env" -o NUL
```

Lalu buka:
- Prometheus alerts: http://127.0.0.1:9090/alerts
- Alertmanager: http://127.0.0.1:9093
- Grafana: http://127.0.0.1:3300 (port diatur lewat GRAFANA_PORT di .env; bawaan 3001 dicadangkan Windows di laptop ini) → dashboard *Security Overview*, Explore: `{compose_service="backend", category="audit"} | json` dan `{job="suricata"}`

### Demo rollback (5.3)
- **Utama (sudah diuji), WSL/Linux:** `ansible-playbook -i ansible/inventory.ini ansible/deploy.yml -e image_tag=<tag-rusak> -e pull_images=false -e owner=<owner-ghcr>` → rilis gagal start, playbook otomatis kembali ke rilis sehat dan berakhir merah dengan pesan "AUTOMATICALLY ROLLED BACK"
- Windows: `.\rollback-local.ps1` → menarik image `:previous` dari GHCR (tag ini sudah ada sejak CD pertama setelah merge PR #3) dan menjalankan health check. `:previous` berisi rilis lama tanpa fitur terbaru, jadi setelah demo pulihkan stack dengan `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml -f docker-compose.ids.yml up -d --build`
- GitHub: *Actions → Rollback - Restore Previous Image → Run workflow* (otomatis memindahkan `latest` ke `:previous` di registry; setelah demo jalankan workflow **CI - Test and Security** di `main` (*Run workflow*) untuk mem-publish ulang `latest` lewat gate; hasil rollback dikirim ke Telegram; tanpa input supaya lulus Checkov CKV_GHA_7)

## C. Pertanyaan yang mungkin muncul
- **Kenapa ZAP API scan pakai JWT?** Supaya endpoint terproteksi ikut diserang (authenticated active scan), bukan cuma halaman publik.
- **Kenapa ada allowlist Gitleaks?** Hanya kredensial sekali pakai untuk CI/DAST, dibatasi per file/regex, terdokumentasi.
- **Apa yang terjadi kalau ada CVE High / temuan Semgrep ERROR?** Job terkait merah → `Security quality gate` **BLOCKED** → komentar verdict di PR + notifikasi Telegram → PR tidak bisa di-merge, dan job `publish` (CD) dilewati sehingga tidak ada image yang di-push.
- **Alert Suricata muncul di mana?** Loki ruler (`monitoring/loki/rules/suricata.yml`) → Alertmanager http://127.0.0.1:9093 (`SuricataIDSAlert`) → Telegram. Muncul ±1 menit setelah serangan uji.
- **Notifikasi insiden?** Bot Telegram: alert Prometheus/Suricata, gate BLOCKED, publish, rollback (workflow, Ansible, PowerShell), containment. Butuh `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` di `.env` dan di GitHub secrets.
- **Risiko sisa?** Action GitHub di-pin ke tag (belum SHA); scanner tidak menjamin aplikasi 100% aman.
