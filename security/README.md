# Security tooling

| Folder / file | Tool | Purpose |
|---|---|---|
| `semgrep.yml` | Semgrep | Project-specific SAST rules (SQLi, JWT algorithm pinning, hardcoded secrets, admin routes without RBAC, sensitive data in logs, error leaks) |
| `zap/openapi.yaml` | OWASP ZAP | API definition driving the authenticated active API scan |
| `zap/rules.tsv` | OWASP ZAP | DAST gate policy: which alerts are FAIL / WARN / IGNORE |
| `suricata/laundry.rules` | Suricata | Network IDS signatures (injection, traversal, recon, brute force) |
| `../.gitleaks.toml` | Gitleaks | Secret-scanning config + documented allowlist for test-only credentials |
| `../.checkov.yaml` | Checkov | IaC scanning (Dockerfile, GitHub Actions, Ansible) |

Scanner findings must be triaged. A passing scan does not prove the application is secure.
Pipeline details: [docs/03-devsecops-pipeline.md](../docs/03-devsecops-pipeline.md).
