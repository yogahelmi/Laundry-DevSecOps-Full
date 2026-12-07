# Laundry DevSecOps (Full Local)

Cloud Laundry management app with a local Docker Compose runtime and GitHub Actions CI / Continuous Delivery.

## Architecture

- Frontend: Vue 3 + Vite single-page app served by unprivileged Nginx (rate limiting, CSP, security headers).
- Backend: Node.js + Express REST API.
- Database: MariaDB with persistent Docker volume.
- CI: tests, Semgrep SAST, npm audit / retire.js / OWASP Dependency-Check (SCA), Gitleaks, Checkov (IaC), Trivy filesystem + image scan with SBOM, aggregated security quality gate.
- DAST: OWASP ZAP baseline + authenticated active API scan.
- Operations: Prometheus/Alertmanager/Grafana, Loki/Promtail, Suricata IDS, Ansible deploy with automated rollback.
- CD: build and publish backend/frontend images to GitHub Container Registry (GHCR). Pull and deploy the published images on the local Windows host using `deploy-local.ps1`.

> GitHub-hosted runners cannot deploy to `localhost` on your Windows computer. Therefore this repository implements Continuous Delivery to GHCR and a controlled local deployment step. For fully automatic deployment to the same PC, configure a GitHub self-hosted runner on that PC and harden it appropriately.

## DevSecOps documentation

| Topic | Document |
|---|---|
| Architecture & Secure SDLC | [docs/01-application-design.md](docs/01-application-design.md) |
| Threat model (STRIDE) | [docs/02-threat-model.md](docs/02-threat-model.md) |
| Pipeline, quality gates, efficiency | [docs/03-devsecops-pipeline.md](docs/03-devsecops-pipeline.md) |
| Infrastructure, container & network security | [docs/04-infrastructure-security.md](docs/04-infrastructure-security.md) |
| Incident response SOP & rollback | [docs/05-incident-response.md](docs/05-incident-response.md) |
| Logging, monitoring, alerting | [docs/06-observability.md](docs/06-observability.md) |
| Rubric → evidence mapping | [docs/RUBRIK-BUKTI.md](docs/RUBRIK-BUKTI.md) |

### Optional stacks
```powershell
# Centralized logging + metrics + alerting (Grafana http://127.0.0.1:3001)
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d
# + Suricata IDS
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml -f docker-compose.ids.yml up -d
```

## Requirements

- Windows 10/11
- Docker Desktop with Linux containers enabled
- Git
- GitHub repository
- GitHub Actions enabled

## Run locally

1. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Change `DB_PASSWORD` and `DB_ROOT_PASSWORD` in `.env`.
3. Start the application:
   ```powershell
   docker compose up --build -d
   ```
4. Open <http://localhost>.
5. API health: <http://localhost/api/health>.
6. View logs:
   ```powershell
   docker compose logs -f
   ```
7. Stop:
   ```powershell
   docker compose down
   ```
   Database data remains in the `mariadb_data` volume. To delete data too, use `docker compose down -v`.

## API

Full specification: [security/zap/openapi.yaml](security/zap/openapi.yaml). Role matrix: [RBAC-IMPLEMENTATION.md](RBAC-IMPLEMENTATION.md).

## GitHub Actions setup

1. Push this repository to GitHub.
2. In repository Settings → Actions → General, allow GitHub Actions.
3. Ensure the workflow permissions allow `Read and write` for packages if you want GHCR publishing.
4. Push to `main`:
   - `ci.yml` runs tests and security checks.
   - `cd.yml` builds images and publishes them to `ghcr.io/<owner>/<repo>-backend` and `ghcr.io/<owner>/<repo>-frontend`.
5. For a public package, make the GHCR packages public. For private packages, authenticate Docker locally with a GitHub token that has `read:packages`.

## Local deployment from GHCR

Edit `.env` and set:
```env
GHCR_OWNER=your-github-username-or-org
IMAGE_TAG=latest
```

For public GHCR packages:
```powershell
.\deploy-local.ps1
```

The deployment script uses `docker-compose.ghcr.yml` to select published GHCR images instead of building local images.

For private packages, first authenticate:
```powershell
$env:GHCR_TOKEN = "YOUR_TOKEN_WITH_READ_PACKAGES"
$env:GHCR_USER = "YOUR_GITHUB_USERNAME"
.\login-ghcr.ps1
.\deploy-local.ps1
```

Do not commit `.env`, tokens, or credentials.

## Security notes

- Change all example passwords before use.
- Do not expose MariaDB port to the public internet.
- CORS is restricted by configuration; the browser accesses `/api` through the same Nginx origin.
- API errors do not return database exception details.
- The SQL schema is idempotent for table creation and seed insertion.
- `npm audit` is a security gate; review and deliberately resolve reported vulnerabilities rather than blindly applying breaking upgrades.
- Semgrep / Gitleaks / Trivy findings must be triaged. A scan passing does not prove the application is secure.

## Current scope / limitations

- This is a development/demo setup, not a hardened production deployment.
- Tests cover validation, RBAC, IDOR isolation, disabled accounts, rate limiting and metrics (MariaDB integration tests).
- CD runs only after the CI workflow succeeds, then publishes container artifacts to GHCR. Local deployment is an explicit PowerShell action because a hosted GitHub runner cannot access the developer's localhost.
