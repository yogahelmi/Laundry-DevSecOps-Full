# Pemetaan Rubrik Penilaian → Bukti

Setiap baris rubrik dipetakan ke konfigurasi di repo dan bukti yang perlu ditangkap (screenshot **sebelum** & **sesudah**). Kolom "Sebelum" merujuk kondisi pada commit `6f51328`.

| No | Aspek | Bobot | Implementasi (file) | Sebelum | Sesudah / bukti yang ditangkap |
|---|---|---|---|---|---|
| 1.1 | Application design | 5% | [01-application-design.md](01-application-design.md) | Hanya README singkat | Diagram arsitektur, ERD, sequence, tabel SDLC |
| 1.2 | Threat modeling | 10% | [02-threat-model.md](02-threat-model.md) | Tidak ada | 18 ancaman STRIDE + mitigasi + risiko sisa. **Tangkap:** DFD di OWASP Threat Dragon |
| 2.1 | SAST | 10% | `security/semgrep.yml`, job `semgrep` | Semgrep `p/javascript` saja, rule custom tidak dipakai (dan terlalu luas) | OWASP Top 10 + nodejs + expressjs + github-actions + 6 rule custom, gate ERROR, SARIF. **Tangkap:** temuan awal (2 SQL-interpolasi, `workflow-run-target-code-checkout`) → run hijau setelah perbaikan |
| 2.2 | SCA | 8% | job `backend-tests`, `frontend-build`, `dependency-check` | npm audit backend saja | npm audit backend+frontend, retire.js, OWASP Dependency-Check (CVSS≥7), SBOM. **Tangkap:** laporan HTML Dependency-Check |
| 2.3 | Secrets | 7% | `.gitleaks.toml`, job `gitleaks`, Trivy secret | Gitleaks tanpa config | Allowlist terdokumentasi untuk kredensial test, `.env` di-ignore, rotasi via Ansible. **Tangkap:** commit uji berisi secret palsu → job merah |
| 3.1 | Container image scanning | 5% | job `container-scan`, `cd.yml` | Trivy image hanya di CD (setelah merge) | Trivy image di setiap PR + sebelum push, SBOM CycloneDX, provenance; base image minimal, non-root |
| 3.2 | IaC security | 5% | `.checkov.yaml`, job `checkov`, Trivy misconfig | Trivy misconfig saja | Checkov (Dockerfile, GHA, Ansible). **Tangkap:** `CKV_DOCKER_2` gagal → lulus setelah HEALTHCHECK |
| 3.3 | Network & cloud security | 10% | `docker-compose.yml`, `frontend/nginx.conf`, `docker-compose.ids.yml`, `security/suricata/` | 1 network datar, tanpa rate limit/IDS | Segmentasi 3 network (DB internal), cap_drop/read-only, rate limit edge+API, Suricata 11 rule. **Tangkap:** `nc` ke db gagal, 429, alert Suricata |
| 4.1 | Quality gates & fail-fast | 10% | job `security-gate`, `rules.tsv`, branch protection | Job terpisah tanpa gate agregat | Gate tunggal + ringkasan, threshold High/Critical di semua scanner. **Tangkap:** PR diblokir oleh status check merah |
| 4.2 | DAST | 10% | `dast.yml`, `docker-compose.dast.yml`, `security/zap/` | ZAP baseline pasif saja, warning tidak menggagalkan | Baseline + **API scan aktif terautentikasi** dari OpenAPI, alert berisiko tinggi = FAIL. **Tangkap:** ringkasan job + laporan HTML |
| 4.3 | Pipeline efficiency | 5% | [03-devsecops-pipeline.md §3](03-devsecops-pipeline.md) | Serial-ish, tanpa cache layer | 8 job paralel, matrix, cache gha/npm/Trivy, cancel-in-progress, timeout. **Tangkap:** graph run + tabel durasi |
| 5.1 | Centralized logging & SIEM | 10% | `backend/lib/logger.js`, `monitoring/loki`, `monitoring/promtail` | `console.log` teks bebas | Log JSON + audit trail + request_id, Loki/Promtail, log Suricata. **Tangkap:** Grafana Explore query audit |
| 5.2 | Real-time monitoring & alerting | 10% | `backend/lib/metrics.js`, `monitoring/prometheus`, `monitoring/alertmanager`, dashboard Grafana | Tidak ada | 7 alert rule, routing keamanan, dashboard 12 panel. **Tangkap:** alert `BruteForceLoginSuspected` firing + webhook diterima |
| 5.3 | Incident response & rollback | 5% | [05-incident-response.md](05-incident-response.md), `ansible/`, `rollback.yml`, `rollback-local.ps1` | Tidak ada | SOP NIST, 5 runbook, auto-rollback Ansible, workflow rollback registry, containment (rotasi JWT, isolasi, evidence) |
| 6.x | Dokumentasi | 15% | folder `docs/`, README | — | Dokumen ini + dokumen 01–06 |

## Checklist screenshot untuk laporan/presentasi
- [ ] GitHub Actions: graph CI (semua job paralel, `Security quality gate` hijau)
- [ ] Run CI merah sebelum perbaikan (Semgrep/Checkov) dan hijau sesudahnya
- [ ] Branch protection dengan required check
- [ ] Artifact: `semgrep-report`, `checkov-sarif`, `sbom-*`, `dependency-check-report`, `owasp-zap-*`
- [ ] Laporan ZAP HTML (baseline & API)
- [ ] Grafana: dashboard Security Overview saat drill brute force
- [ ] Prometheus `/alerts` (firing) & Alertmanager
- [ ] Grafana Explore: `{job="suricata"}` dan event audit
- [ ] Terminal: `nc` ke db gagal dari frontend, `curl /metrics` → 404, deret 401→429
- [ ] Output `ansible-playbook deploy.yml` saat drill rilis rusak (auto-rollback)
- [ ] Workflow *Rollback - Restore Previous Image* summary
- [ ] OWASP Threat Dragon: DFD + ancaman
