# OWASP ZAP (DAST)

Two scans run in `.github/workflows/dast.yml` against a disposable staging stack:

1. **Baseline (passive)**: `zap-baseline.py` against the frontend through Nginx.
2. **API scan (active, authenticated)**: `zap-api-scan.py` imports `openapi.yaml` and
   attacks every endpoint with a short-lived JWT of a disposable admin
   (`ZAP_AUTH_HEADER_VALUE`), so protected routes are exercised as well.

`rules.tsv` is the gate policy. `-I` ignores WARN-level alerts only; any alert
marked `FAIL` (SQLi, XSS, command injection, path traversal, missing
security headers, ...) fails the job. Do not downgrade a rule just to get a
green run. Document the reason in the PR when an alert is accepted.

Run locally (after `docker compose up -d`):
```bash
docker compose -f docker-compose.yml -f docker-compose.dast.yml run --rm zap
export ZAP_AUTH_HEADER_VALUE="Bearer <token from POST /api/auth/login>"
docker compose -f docker-compose.yml -f docker-compose.dast.yml run --rm zap-api
# Reports: artifacts/zap-report.html, artifacts/zap-api-report.html
# If ghcr.io is unreachable: ZAP_IMAGE=zaproxy/zap-stable
```
