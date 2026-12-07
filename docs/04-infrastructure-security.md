# 04 — Keamanan Infrastruktur, Container & Jaringan

## 1. Segmentasi jaringan (least privilege)

| Network | Anggota | Akses keluar | Port ke host |
|---|---|---|---|
| `laundry` | frontend, backend, (Prometheus) | ya | hanya frontend `80→8080` |
| `data` (`internal: true`) | backend, db | **tidak ada** (tanpa gateway) | tidak ada |
| `monitoring` | Prometheus, Alertmanager, Grafana, Loki, Promtail | ya | UI hanya `127.0.0.1` (3001, 9090, 9093) |

Hasil verifikasi (lokal, 2026-12-01):
```text
$ docker exec frontend sh -c 'nc -z -w2 db 3306'
nc: bad address 'db'        <- frontend tidak dapat menjangkau database
$ curl http://localhost/metrics
404                          <- endpoint internal tidak terekspos di edge
```

## 2. Hardening container

| Kontrol | backend | frontend | db |
|---|---|---|---|
| User non-root | `node` | UID 101 | mariadb |
| `read_only` rootfs + tmpfs `/tmp` | ✅ | ✅ | – (butuh tulis data) |
| `cap_drop: ALL` | ✅ | ✅ | – (entrypoint butuh CHOWN/SETUID) |
| `no-new-privileges` | ✅ | ✅ | ✅ |
| Batas memori / PID | 256m / 100 | 128m / 100 | 512m / 200 |
| `HEALTHCHECK` di image | ✅ | ✅ | via compose |
| Base image minimal | node:22-alpine, npm dihapus | nginx-unprivileged alpine, `apk upgrade` | resmi |
| Rotasi log | json-file 10 MB × 3 | sama | sama |

## 3. Firewall/edge di Nginx
- `limit_req` `/api/auth/` 10 req/menit/IP (burst 5) → 429
- `limit_req` `/api/` 20 req/detik/IP, `limit_conn` 30 koneksi/IP
- `client_max_body_size 32k`, timeout header/body 10 s
- Header: CSP ketat, `X-Frame-Options DENY`, `nosniff`, `Referrer-Policy no-referrer`, `Permissions-Policy`, COOP/CORP
- `X-Forwarded-For` ditimpa dengan `$remote_addr` (klien tidak bisa memalsukan IP untuk mengelabui rate limiter), Express `trust proxy 1`
- `resolver 127.0.0.11`: backend di-resolve ulang setiap 10 detik (redeploy/rollback tanpa 502)

Hasil uji brute-force:
```text
14x POST /api/auth/login (password salah) -> 401 401 401 401 401 401 429 429 429 429 429 429 429 429
```

## 4. IDS — Suricata
`docker-compose.ids.yml` menjalankan Suricata 7 sebagai sidecar di network namespace frontend, dengan rule custom `security/suricata/laundry.rules`:

| SID | Deteksi |
|---|---|
| 1000001–1000005 | SQLi (UNION, tautologi) & XSS di URI/body |
| 1000010–1000012 | Path traversal, probe `.env/.git`, probe `/metrics` |
| 1000020 | User-agent scanner (sqlmap, nikto, nmap, nuclei…) |
| 1000030 | ≥10 POST login/menit dari satu IP (brute force) |
| 1000040 | Akses API admin |

Hasil uji (alert EVE, 2026-12-01):
```text
2 1000001 LAUNDRY SQLi UNION SELECT in URI
2 1000002 LAUNDRY SQLi tautology in URI
1 1000004 LAUNDRY XSS script tag in URI
1 1000010 LAUNDRY path traversal in raw URI
1 1000011 LAUNDRY sensitive file probe (.env/.git)
1 1000012 LAUNDRY internal metrics probe from edge
1 1000020 LAUNDRY scanner user-agent (sqlmap/nikto/nmap/nuclei)
1 1000040 LAUNDRY admin API access attempt
```
Alert dikirim Promtail ke Loki (`{job="suricata", event_type="alert"}`) dan tampil di Grafana.

## 5. IaC scanning
- **Checkov**: Dockerfile, GitHub Actions, playbook Ansible (`.checkov.yaml`). Temuan awal: `CKV_DOCKER_2` (HEALTHCHECK tidak ada) di kedua Dockerfile → diperbaiki.
- **Trivy misconfig**: scan filesystem (Dockerfile, dll.).
- **Semgrep `p/github-actions`**: menemukan `workflow-run-target-code-checkout` di CD → diperbaiki (lihat threat T15).

## 6. Menjalankan
```powershell
# aplikasi saja
docker compose up -d --build
# + monitoring
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d
# + IDS
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml -f docker-compose.ids.yml up -d
```
