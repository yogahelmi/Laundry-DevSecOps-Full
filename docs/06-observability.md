# 06 — Observability: Logging Terpusat, Monitoring & Alerting

## 1. Komponen
| Komponen | Fungsi | Akses |
|---|---|---|
| Backend `lib/logger.js` | Log JSON terstruktur + **audit trail** (`category=audit`) | stdout |
| Nginx `json_access` | Access log JSON dengan `request_id` | stdout |
| Promtail | Mengambil log semua container (Docker SD) + `eve.json` Suricata | – |
| Loki | Penyimpanan log terpusat, retensi 14 hari | via Grafana |
| Backend `lib/metrics.js` | Metrik Prometheus di `/metrics` (hanya network internal) | – |
| Prometheus | Scrape 15 s, evaluasi 7 alert rule | http://127.0.0.1:9090 |
| Alertmanager | Routing: `category=security` → receiver keamanan segera, repeat 30 m | http://127.0.0.1:9093 |
| Grafana | Dashboard *Cloud Laundry - Security Overview* (provisioned, 12 panel termasuk alert Suricata) | http://127.0.0.1:3001 |

Jalankan: `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d` (isi `GRAFANA_ADMIN_PASSWORD` di `.env`).

## 2. Event audit
| Event | Kapan | Field penting |
|---|---|---|
| `auth.login.success` / `auth.login.failure` | Login | `ip`, `user_id`/`email_hash`, `reason` |
| `auth.register.success` | Registrasi | `user_id` |
| `auth.token.rejected` | JWT invalid / akun nonaktif | `reason` |
| `authz.denied` | 403 RBAC | `user_id`, `role`, `required_roles`, `path` |
| `security.rate_limited` | 429 | `limiter` |
| `admin.user.created`, `admin.user.status_changed` | Aksi admin | `target_user_id` |
| `customer.deleted`, `order.status_changed` | Perubahan data | `customer_id` / `order_id`, status lama→baru |

Semua event memuat `request_id` (sama dengan header `X-Request-Id` dan log Nginx) untuk korelasi end-to-end. Password/token tidak pernah dicatat; email di-HMAC.

Contoh baris log:
```json
{"ts":"2026-12-01T04:58:51.924Z","level":"info","service":"laundry-api","event":"auth.login.failure","category":"audit","request_id":"e0f8ff22…","ip":"172.21.0.1","method":"POST","path":"/api/auth/login","reason":"unknown_user","email_hash":"197668bc0988021c"}
```

## 3. Metrik
| Metrik | Arti |
|---|---|
| `http_requests_total{method,route,status}` | Throughput & error rate (label route = template, cardinality terbatas) |
| `http_request_duration_seconds` | Histogram latensi |
| `auth_login_attempts_total{result}` | Login sukses/gagal |
| `auth_token_failures_total{reason}` | 401 per alasan |
| `authz_denied_total{role}` | 403 per role |
| `rate_limited_total{limiter}` | 429 per limiter |

Counter berlabel diinisialisasi ke 0 saat startup. Tanpa ini, lonjakan pertama tidak memicu `increase()`. Bug ini ditemukan saat pengujian: alert brute-force awalnya tidak menyala.

## 4. Alert rule (`monitoring/prometheus/alert-rules.yml`)
| Alert | Kondisi | Severity |
|---|---|---|
| `BackendDown` | `up == 0` selama 1 m | critical |
| `HighServerErrorRate` | 5xx > 5% selama 5 m | warning |
| `HighLatencyP95` | p95 > 1 s selama 10 m | warning |
| `BruteForceLoginSuspected` | ≥ 8 login gagal / 5 m | critical |
| `RateLimiterTriggered` | ada 429 dalam 5 m | warning |
| `AuthorizationDeniedSpike` | > 20 × 403 / 5 m | warning |
| `InvalidTokenSpike` | > 20 JWT invalid / 5 m | warning |

Setiap alert punya anotasi `runbook` yang menunjuk ke [05-incident-response.md](05-incident-response.md).

## 5. Bukti verifikasi (lokal, 2026-12-01)
```text
targets:      laundry-backend up, prometheus up
brute force:  401 x10, 429 x5
rules:        BruteForceLoginSuspected firing, RateLimiterTriggered firing
alertmanager: BruteForceLoginSuspected critical active / RateLimiterTriggered warning active
receiver:     POST /alerts/security (2x)
loki:         event security.rate_limited & auth.login.failure dapat di-query
grafana:      "Cloud Laundry - Security Overview" 11 panel
```

## 6. Notifikasi nyata
Alertmanager mengirim setiap alert ke `alert-receiver` (`monitoring/alert-receiver/server.js`), yang mencatatnya sebagai log JSON (ikut masuk Loki) dan meneruskannya ke **bot Telegram** bila `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID` diisi di `.env` (lihat `docs/05-incident-response.md` §5.1). Token hanya ada di `.env`, tidak di repo.

**Alert dari Suricata.** Event IDS tidak hanya tersimpan di Loki: *Loki ruler* (`monitoring/loki/rules/suricata.yml`) mengevaluasi LogQL tiap 30 detik dan mengirim alert ke Alertmanager — `SuricataIDSAlert` (satu alert per signature yang terdeteksi dalam 2 menit) dan `SuricataAttackBurst` (≥ 20 alert dalam 5 menit, critical). Keduanya berlabel `category="security"` sehingga dirutekan ke receiver keamanan dan Telegram.

## 7. Query Loki berguna
```logql
{compose_service="backend", category="audit"} | json | event="auth.login.failure"
sum by (ip) (count_over_time({compose_service="backend"} | json | event="authz.denied" [15m]))
{job="suricata", event_type="alert"} | json | line_format "{{.src_ip}} {{.alert_signature}}"
{compose_service="backend"} | json | request_id="<id dari header X-Request-Id>"
```
