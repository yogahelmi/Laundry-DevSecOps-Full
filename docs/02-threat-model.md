# 02 — Threat Model (STRIDE)

Metode: **STRIDE per elemen DFD**, risiko = Likelihood × Impact (1–3 → Low 1–2, Medium 3–4, High 6–9).
Model **OWASP Threat Dragon** ada di [`docs/threat-dragon/cloud-laundry.json`](threat-dragon/cloud-laundry.json) (buka lewat Threat Dragon Desktop/Web → *Open an existing threat model*). Isinya tiga diagram STRIDE — DFD Level 0, Level 1, dan Level 2 (dekomposisi proses 4.0 Manajemen Order) — dengan ancaman T-01 s.d. T-13 versi laporan yang ditempelkan ke elemen terkait. Diagram di bawah adalah tampilan tingkat deployment dari sistem yang sama.

## 1. Data Flow Diagram & trust boundary

```mermaid
flowchart LR
  subgraph TB0[Trust boundary: Internet / user tidak dipercaya]
    U([Pengguna: admin / staff / customer / attacker])
  end
  subgraph TB1[Trust boundary: Edge - network laundry]
    N[P1 Nginx reverse proxy]
    S[[Suricata IDS]]
  end
  subgraph TB2[Trust boundary: Aplikasi]
    A[P2 Express API]
  end
  subgraph TB3[Trust boundary: Data - network internal]
    D[(DS1 MariaDB)]
  end
  subgraph TB4[Trust boundary: Supply chain / CI]
    G[GitHub Actions] --> R[(GHCR registry)]
    NPM[(npm registry)] --> G
  end
  U -- "F1 HTTP request (kredensial, JWT, data order)" --> N
  N -- "F2 proxy /api" --> A
  A -- "F3 SQL" --> D
  A -- "F4 log JSON" --> L[(DS2 Loki)]
  R -- "F5 image pull" --> A
```

## 2. Aset yang dilindungi

| Aset | Klasifikasi | Alasan |
|---|---|---|
| Kredensial pengguna (password hash) | Rahasia | Pengambilalihan akun |
| JWT & `JWT_SECRET` | Rahasia | Pemalsuan identitas/role |
| Data pelanggan (nama, telepon, email) | Pribadi | Privasi, regulasi UU PDP |
| Data pesanan & pembayaran | Internal | Integritas bisnis |
| Image container & pipeline | Integritas | Supply-chain attack |

## 3. Analisis STRIDE

| ID | Elemen | STRIDE | Ancaman | L | I | Risiko | Mitigasi (status) | Bukti |
|---|---|---|---|---|---|---|---|---|
| T01 | F1/P2 login | **S**poofing | Brute force / credential stuffing ke `/api/auth/login` | 3 | 3 | High | Rate limit Nginx 10 r/m + Express 10/15 mnt, bcrypt cost 12, alert `BruteForceLoginSuspected`, Suricata sid 1000030 ✅ | `frontend/nginx.conf`, `backend/index.js`, test `security-controls.test.js` |
| T02 | P2 login | **I**nfo disclosure | User enumeration lewat pesan/timing berbeda | 2 | 2 | Medium | Pesan 401 generik; bcrypt dijalankan dengan dummy hash bila user tidak ada ✅ | `DUMMY_PASSWORD_HASH` di `backend/index.js` |
| T03 | P2 JWT | **S**poofing / **E**oP | Pemalsuan token (alg `none`/confusion, secret lemah) | 2 | 3 | High | `algorithms: ['HS256']`, issuer+audience, secret ≥32 char wajib saat startup, rule Semgrep `laundry-jwt-verify-without-algorithms` ✅ | `security/semgrep.yml` |
| T04 | P2 RBAC | **E**levation of privilege | Customer/staff memanggil endpoint admin | 3 | 3 | High | `authorizeRoles()` per route, role dibaca ulang dari DB, rule Semgrep `laundry-admin-route-without-rbac`, alert `AuthorizationDeniedSpike` ✅ | `integration.test.js` (Customer/Staff tidak bisa lihat akun admin) |
| T05 | P2 orders | **I**nfo disclosure | IDOR: customer membaca pesanan customer lain | 3 | 3 | High | Query difilter `u.id = ?`; history dicek kepemilikan ✅ | test "Customer tidak dapat mengakses riwayat pesanan Customer lain" |
| T06 | F3 SQL | **T**ampering | SQL injection | 2 | 3 | High | Semua query parameterised, rule Semgrep `laundry-sql-injection-*`, ZAP active scan rule 40018/40019 = FAIL, Suricata sid 1000001-3 ✅ | `security/zap/rules.tsv` |
| T07 | P1 SPA | **T**ampering | XSS / clickjacking | 2 | 2 | Medium | Validasi allow-list nama & nomor HP (temuan ZAP 40014), Vue auto-escaping, CSP `script-src 'self'`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`; ZAP 10020/10038/40012 = FAIL ✅ | `frontend/nginx.conf` |
| T08 | P2 | **R**epudiation | Aksi admin/staff tidak bisa ditelusuri | 2 | 2 | Medium | Log audit JSON (`category=audit`) dengan user_id, IP, request_id; `order_status_history`; retensi Loki 14 hari ✅ | `backend/lib/logger.js` |
| T09 | P2 log | **I**nfo disclosure | Password/token bocor ke log | 1 | 3 | Medium | Email di-HMAC, tidak ada password/token di log, rule Semgrep `laundry-sensitive-data-in-logs` ✅ | `security/semgrep.yml` |
| T10 | P2 | **D**enial of service | Flood API / body besar | 2 | 2 | Medium | `limit_req` api_zone 20 r/s, `limit_conn` 30, body 20–32 KB, mem/pids limit container ✅ | `docker-compose.yml` |
| T11 | DS1 | **I**nfo disclosure | DB terekspos ke host/LAN/frontend | 1 | 3 | Medium | Network `data` `internal: true`, tanpa port publish; diverifikasi frontend tidak bisa resolve `db` ✅ | `docker-compose.yml` |
| T12 | P1/P2 | **E**oP | Container escape / privilege escalation | 1 | 3 | Medium | Non-root, `cap_drop: ALL`, `no-new-privileges`, read-only rootfs, Checkov ✅ | `.checkov.yaml` |
| T13 | Repo | **I**nfo disclosure | Secret ter-commit | 2 | 3 | High | Gitleaks (full history) + Trivy secret scanner, `.env` di-ignore ✅ | `.gitleaks.toml` |
| T14 | Supply chain | **T**ampering | Dependency rentan / berbahaya | 2 | 3 | High | npm audit, retire.js, OWASP Dependency-Check (CVSS ≥7 gagal), Trivy image, SBOM CycloneDX ✅ | `ci.yml` |
| T15 | CI/CD | **E**oP | Fork PR memicu workflow privileged (`workflow_run`) dan mem-publish image | 2 | 3 | High | CD mensyaratkan `event == push` dan `head_repository == repository`; action di-pin ke SHA; `persist-credentials: false` ✅ | `.github/workflows/cd.yml` |
| T16 | Operasi | **D**oS | Rilis rusak membuat layanan mati | 2 | 3 | High | Health gate + auto-rollback Ansible, workflow Rollback, tag `previous` ✅ | `ansible/deploy.yml` |
| T17 | Transport | **I**nfo disclosure | Sniffing (HTTP tanpa TLS) | 2 | 3 | High | ⚠️ **Risiko diterima untuk lab lokal.** Produksi: TLS termination (Let's Encrypt) + HSTS | — |
| T18 | Guest customer | **S**poofing | Klaim akun guest tanpa verifikasi | 2 | 2 | Medium | ⚠️ Fitur klaim belum dibuat (sengaja); rekomendasi OTP | `RBAC-IMPLEMENTATION.md` |

## 4. Risiko sisa & rencana

| Risiko | Rencana |
|---|---|
| T17 tanpa TLS | Tambah reverse proxy TLS (Caddy/Traefik) atau Nginx + certbot saat deploy publik |
| Rate limit berbasis IP | Untuk produksi di balik NAT, tambahkan lockout per akun + CAPTCHA setelah N gagal |
| JWT tidak bisa dicabut individual | Masa berlaku 1 jam; containment = rotasi `JWT_SECRET` (`ansible/contain-incident.yml -e action=rotate_jwt`) atau nonaktifkan akun |
| Promtail memakai Docker socket (read-only) | Batasi ke host monitoring; alternatif: driver log Loki |
