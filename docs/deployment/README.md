# Deployment preparation

Production deployment is intentionally not configured during repository initialization.

Before deployment:

1. Confirm current Cloudflare Workers, D1, and (if used) R2 free-tier limits and pricing from official documentation; record the date checked.
2. Create separate development and production resources.
3. Configure resource bindings only after the actual D1 database and R2 bucket identifiers are known.
4. Store secrets in Cloudflare-managed secret settings. Never commit `.dev.vars`, `.env`, tokens, or credentials.
5. Configure GitHub Actions to run checks before deployment.
6. Enable HTTPS, health monitoring, structured logs, and spending safeguards.
7. Test backup and restore procedures and document evidence.

The local API currently has a `/health` endpoint. Its database status is `not_configured` until a D1 binding is added in a later approved phase.

## Health and operations

- Use `/health/live` for Worker liveness and `/health/ready` for D1 readiness. `/health` remains a JSON readiness alias.
- Request logs are structured JSON and include request ID, method, path, status, and duration. Never log credentials or participant payloads.
- Apply database migrations in numerical order, including `0005_performance_indexes.sql`, after reviewing and backing up the target database.
- Follow [the performance, monitoring, backup, and recovery runbook](../operations/performance-monitoring-recovery.md) before enabling real users.
