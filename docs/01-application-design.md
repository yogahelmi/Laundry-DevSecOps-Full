# 01 — Desain Aplikasi & SDLC

## 1. Ringkasan sistem

**Cloud Laundry** adalah aplikasi manajemen laundry berbasis web dengan tiga peran:

| Peran | Hak akses utama |
|---|---|
| `admin` | Semua data pesanan, pelanggan, manajemen akun (buat/aktif/nonaktif) |
| `staff` | Operasional: cari/buat pelanggan, buat pesanan, ubah status & pembayaran |
| `customer` | Read-only: hanya pesanan miliknya sendiri dan riwayat statusnya |

## 2. Arsitektur

```mermaid
flowchart LR
  user([Browser pengguna]) -- HTTP :80 --> fe
  subgraph host[Docker host]
    subgraph net_laundry[network: laundry]
      fe[frontend<br/>Nginx unprivileged + Vue 3 SPA<br/>rate limit, CSP, security headers]
      be[backend<br/>Node.js 22 + Express<br/>JWT, RBAC, rate limit, audit log, /metrics]
      ids[[Suricata IDS<br/>sidecar netns frontend]]
    end
    subgraph net_data[network: data — internal, tanpa akses host/internet]
      db[(MariaDB 11.4<br/>volume mariadb_data)]
    end
    subgraph net_mon[network: monitoring]
      prom[Prometheus] --> am[Alertmanager] --> rcv[Receiver / Telegram]
      promtail[Promtail] --> loki[Loki]
      graf[Grafana :3001 localhost]
    end
  end
  fe -- /api/* proxy --> be
  be -- SQL parameterised --> db
  prom -. "scrape /metrics" .-> be
  promtail -. "stdout container" .-> loki
  graf --> prom & loki
  ids -. "eve.json" .-> promtail
```

| Komponen | Teknologi | Catatan keamanan |
|---|---|---|
| Frontend | Vue 3 + Vite, Nginx `nginx-unprivileged` (UID 101, port 8080) | read-only rootfs, `cap_drop: ALL`, CSP ketat, rate limit `/api/auth/` 10 r/m |
| Backend | Node.js 22, Express 4 | non-root (`node`), read-only rootfs, bcrypt (12), JWT HS256 + issuer/audience, RBAC per endpoint, rate limit login/register, log audit JSON |
| Database | MariaDB 11.4 | hanya di network `internal`, tidak ada port host, kredensial dari `.env` |
| CI/CD | GitHub Actions + GHCR | lihat [03-devsecops-pipeline.md](03-devsecops-pipeline.md) |
| Observability | Prometheus, Alertmanager, Grafana, Loki, Promtail | lihat [06-observability.md](06-observability.md) |

## 3. Model data

```mermaid
erDiagram
  users ||--o| customers : "customer_id (opsional)"
  customers ||--o{ orders : "customer_id"
  services ||--o{ orders : "service_id"
  orders ||--o{ order_status_history : "order_id"
  users ||--o{ order_status_history : "changed_by"
  users {
    bigint id PK
    varchar email UK
    varchar password_hash
    enum role
    bool is_active
  }
  customers {
    bigint id PK
    varchar name
    varchar phone
    varchar email
  }
  orders {
    varchar id PK
    bigint customer_id FK
    int service_id FK
    decimal weight
    varchar order_status
    varchar payment_status
  }
  order_status_history {
    bigint id PK
    varchar order_id FK
    varchar old_status
    varchar new_status
    bigint changed_by FK
  }
```

## 4. Alur utama

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Nginx
  participant A as API
  participant D as MariaDB
  B->>N: POST /api/auth/login
  N->>N: limit_req auth_zone (10 r/m/IP)
  N->>A: proxy + X-Request-Id
  A->>A: express-rate-limit (10/15 menit/IP)
  A->>D: SELECT user WHERE email = ?
  A->>A: bcrypt.compare (selalu dijalankan, anti timing enumeration)
  A-->>B: 200 JWT (HS256, exp 1h) / 401 generik
  Note over A: audit auth.login.success / failure (email di-hash)
  B->>N: GET /api/orders (Bearer JWT)
  N->>A: proxy
  A->>A: verify JWT (algorithms HS256, iss, aud)
  A->>D: cek is_active & role terkini
  A->>D: query sesuai role (customer = hanya miliknya)
  A-->>B: data
```

## 5. Penerapan SDLC (Secure SDLC)

| Fase | Aktivitas | Artefak di repo |
|---|---|---|
| Requirement | Kebutuhan RBAC 3 peran, isolasi data customer, audit trail | [RBAC-IMPLEMENTATION.md](../RBAC-IMPLEMENTATION.md) |
| Design | Arsitektur, segmentasi jaringan, threat modeling STRIDE | dokumen ini, [02-threat-model.md](02-threat-model.md) |
| Implementation | Secure coding: parameterised SQL, validasi input, bcrypt, JWT pinned algorithm, rate limit | `backend/index.js`, `backend/lib/` |
| Verification | Unit + integration + security-control test; SAST, SCA, secret, IaC, container scan; DAST | `backend/tests/`, `.github/workflows/ci.yml`, `dast.yml` |
| Release | Image di-scan sebelum push, SBOM + provenance, tag SHA immutable | `.github/workflows/cd.yml` |
| Operations | Monitoring, alerting, IDS, log terpusat | `monitoring/`, `docker-compose.monitoring.yml`, `docker-compose.ids.yml` |
| Response | SOP insiden, rollback otomatis/manual, containment | [05-incident-response.md](05-incident-response.md), `ansible/`, `rollback.yml` |

## 6. Keputusan desain penting

1. **Single origin lewat Nginx**: browser hanya bicara ke `:80`; CORS tidak perlu dibuka lebar dan backend tidak di-publish ke host.
2. **Role dicek ulang dari DB setiap request**: akun yang dinonaktifkan langsung kehilangan akses walau token lama belum kedaluwarsa.
3. **`/metrics` tidak lewat `/api/`**: Nginx tidak mem-proxy-nya (dan mengembalikan 404), jadi hanya Prometheus di network internal yang bisa membaca.
4. **Nginx me-resolve ulang `backend` via DNS Docker** (`resolver 127.0.0.11`): tanpa ini, redeploy/rollback backend menyebabkan 502 karena Nginx menyimpan IP lama.
