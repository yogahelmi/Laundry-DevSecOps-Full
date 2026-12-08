# 03 — Pipeline DevSecOps, Quality Gate & Efisiensi

## 1. Alur pipeline

```mermaid
flowchart LR
  dev[Developer push / PR] --> ci
  subgraph ci[CI - Test and Security · paralel]
    t[backend-tests<br/>unit+integration+security tests<br/>npm audit]
    f[frontend-build<br/>npm audit + retire.js]
    dc[OWASP Dependency-Check<br/>CVSS ≥ 7 fail]
    s[Semgrep SAST<br/>OWASP Top 10 + custom]
    g[Gitleaks<br/>full history]
    k[Checkov IaC<br/>Dockerfile, GHA, Ansible]
    tf[Trivy fs<br/>vuln+secret+misconfig]
    cs[Trivy image + SBOM<br/>backend, frontend]
  end
  ci --> gate{security-gate<br/>required check}
  dev --> dast[DAST - ZAP<br/>baseline + API active auth]
  gate -- main & PASSED --> cd[publish = cd.yml<br/>scan ulang, push SHA+latest<br/>SBOM + provenance]
  gate -- BLOCKED --> act[Komentar PR + Telegram<br/>merge diblokir, publish dilewati]
  cd --> ghcr[(GHCR)]
  ghcr --> deploy[Ansible deploy<br/>health gate + auto-rollback]
  rb[Rollback workflow] --> ghcr
```

## 2. Tool per tahap & aturan fail-fast

| Tahap | Tool | Gate (pipeline berhenti jika…) | File |
|---|---|---|---|
| Test | `node --test` + supertest + MariaDB service | ada test gagal (25 test: validasi input, RBAC, IDOR, akun nonaktif, rate limit, metrics) | `backend/tests/` |
| SAST | Semgrep `p/owasp-top-ten`, `p/nodejs`, `p/javascript`, `p/expressjs`, `p/github-actions` + 6 rule custom | ada temuan severity **ERROR** | `security/semgrep.yml` |
| SCA | npm audit (backend & frontend), retire.js, OWASP Dependency-Check | **High/Critical** / CVSS ≥ 7 | `ci.yml` |
| Secrets | Gitleaks (seluruh history) + Trivy secret | ada secret yang tidak di-allowlist | `.gitleaks.toml` |
| IaC | Checkov (Dockerfile, GitHub Actions, Ansible), Trivy misconfig | ada check gagal / misconfig High | `.checkov.yaml` |
| Container | Trivy image (vuln+secret), SBOM CycloneDX | **High/Critical** yang sudah ada fix-nya | `ci.yml`, `cd.yml` |
| DAST | ZAP baseline (frontend) + ZAP API scan aktif terautentikasi (OpenAPI) | alert dengan level **FAIL** di `rules.tsv` (SQLi, XSS, RCE, path traversal, header keamanan hilang) | `security/zap/` |
| Gate | `security-gate` | salah satu job di atas gagal → **BLOCKED**: komentar verdict di PR, notifikasi Telegram, status check merah (merge diblokir), job `publish` tidak jalan | `ci.yml` |

### Mengaktifkan blokir merge (wajib untuk bukti "fail-fast")
GitHub → *Settings → Branches → Add branch protection rule* untuk `main`:
- ✅ Require a pull request before merging
- ✅ Require status checks to pass → pilih **`Security quality gate`** dan **`Deploy staging stack and run ZAP baseline + API scan`**
- ✅ Require branches to be up to date

### Secret repository opsional
| Secret | Fungsi |
|---|---|
| `NVD_API_KEY` | Mengaktifkan OWASP Dependency-Check (gratis di nvd.nist.gov). Tanpa ini job menampilkan notice dan dilewati; npm audit + retire.js tetap menjadi gate. |

## 3. Efisiensi & kecepatan pipeline

| Teknik | Implementasi |
|---|---|
| Paralelisme | 8 job CI berjalan bersamaan; hanya `security-gate` yang menunggu |
| Matrix | Scan image backend & frontend paralel (`strategy.matrix`) |
| Caching | npm cache (`setup-node`), layer Docker `type=gha` dibagi CI↔CD, DB Trivy (bawaan action), DB Dependency-Check (`actions/cache`) |
| Cancel run lama | `concurrency.cancel-in-progress: true` di CI dan DAST |
| Skip run tidak perlu | `paths-ignore: docs/**, **/*.md` pada push |
| Batas waktu | `timeout-minutes` di setiap job agar job macet tidak menghabiskan menit runner |
| Dua tahap Semgrep | Laporan SARIF penuh + gate khusus ERROR, keduanya memakai cache rule |
| Batas durasi DAST | ZAP API scan: `maxScanDurationInMins=12`, `maxRuleDurationInMins=2`, JVM `-Xmx1g`; tanpa batas, active scan sempat berjalan >30 menit dan menghabiskan memori Docker |

### Cara mengukur (bukti rubrik "Pipeline Efficiency")
1. GitHub → *Actions → CI - Test and Security → pilih run* → tangkap layar tampilan graph (job paralel + durasi).
2. Bandingkan run pertama (cache dingin) vs run kedua (cache hangat), lalu isi tabel:

| Run | Commit | Total durasi | Job terlama | Catatan |
|---|---|---|---|---|
| Sebelum optimasi (job serial lama) | `0b30651` | … | … | |
| Sesudah, cache dingin | … | … | … | |
| Sesudah, cache hangat | … | … | … | |

## 4. Temuan nyata dari gate & tindak lanjutnya (sebelum → sesudah)

| Tool | Temuan | Tindakan |
|---|---|---|
| Semgrep (custom) | `laundry-sql-injection-template-literal` ×2 di `GET /api/orders` (interpolasi konstanta) | Refactor ke konstanta query statis; nilai pengguna tetap via `?` |
| Semgrep (custom) | `jwt.verify` tanpa `algorithms` | Pin `HS256` di sign & verify |
| Semgrep `p/github-actions` | `workflow-run-target-code-checkout` di CD: fork PR bernama `main` bisa memicu publish | CD mensyaratkan `event == push` + repo sendiri |
| Semgrep `p/github-actions` | Action memakai tag mutable | Dicatat sebagai risiko sisa; rencana pin ke commit SHA |
| Checkov | `CKV_DOCKER_2` di kedua Dockerfile | Tambah `HEALTHCHECK` |
| Checkov | `CKV2_ANSIBLE_3` blok tanpa error handling | Tambah `rescue` |
| ZAP API (aktif) | **40014 XSS Persistent (JSON)** ×4 di `name/phone`, **6 Path Traversal** (`phone=customers`, confidence Low) → job **FAIL** | Validasi allow-list nama & nomor HP di semua endpoint + 2 unit test; scan ulang |
| Uji manual | Login user tak dikenal ~2 ms vs ~250 ms (timing user enumeration) | bcrypt selalu dijalankan dengan dummy hash |
| Uji operasional | Nginx 502 setelah backend di-redeploy (IP lama di-cache) | `resolver 127.0.0.11` + upstream variabel |
| Uji alerting | Alert brute force tidak menyala pada serangan pertama | Inisialisasi counter berlabel ke 0 |

Hasil ZAP API scan aktif terautentikasi (lokal, 2026-12-01):

| | FAIL | WARN | PASS | Exit |
|---|---|---|---|---|
| Sebelum validasi input | 2 (40014 ×4, 6 ×1) | 1 | 118 | 1 → job gagal |
| Sesudah validasi input | **0** | 1 (`100001 Unexpected Content-Type`, informatif) | **120** | 0 |

Baseline frontend: FAIL 0, WARN 3 (COEP, cacheable content, modern web app: informatif), PASS 65.
Laporan sebelum perbaikan disimpan di `artifacts/before-fix/` saat dijalankan lokal.

## 5. Pinning & keamanan pipeline itu sendiri
- Action pihak ketiga di-pin ke tag versi (mis. `@v4`, `trivy-action@v0.36.0`). Risiko sisa: tag bisa dibajak; rencana berikutnya pin ke commit SHA.
- `permissions: contents: read` default; izin tulis hanya per job yang butuh (`packages: write` di CD, `security-events: write` di Semgrep).
- CD (`cd.yml`) adalah *reusable workflow* tanpa trigger sendiri: hanya dipanggil job `publish` di `ci.yml` setelah `security-gate` hijau di `main` repo ini (bukan fork/PR), dan `persist-credentials: false`. Tidak ada jalur untuk mem-publish image tanpa melewati gate.
- Input workflow rollback dilewatkan via `env`, bukan diinterpolasi langsung ke shell (mencegah script injection).

## Cara kerja quality gate (aksi, bukan sekadar log)

`security-gate` (`.github/workflows/ci.yml`) menjalankan empat langkah:

1. **Kumpulkan laporan** — mengunduh artifact `semgrep-report` dan `trivy-*` dari job scanner.
2. **Evaluasi kebijakan** — semua job wajib `success`; menghitung temuan pemblokir (Semgrep `ERROR`, Trivy High/Critical yang punya fix + secret) dan menetapkan keputusan `PASSED` / `BLOCKED`.
3. **Aksi** — menulis/memperbarui satu komentar verdict di pull request, dan saat `BLOCKED` mengirim notifikasi ke bot Telegram (secret `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).
4. **Enforce** — `BLOCKED` membuat required status check gagal → PR tidak bisa di-merge, dan job `publish` (yang `needs: security-gate`) dilewati sehingga tidak ada image yang di-push.

Semgrep: satu kali scan menghasilkan SARIF + JSON (tanpa `|| true`); langkah *Gate* membaca JSON dan menggagalkan job bila ada temuan severity `ERROR`. Urutannya: **Semgrep ERROR → job merah → gate BLOCKED → publish tidak jalan**.
