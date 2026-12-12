# Performance, monitoring, backup, and recovery runbook

**Status:** Operational procedures prepared; live Cloudflare checks and recovery drills are pending. The Wrangler configuration contains a D1 binding for `eventpilot-db`, but repository configuration alone does not prove that remote migrations have been applied or that the deployed Worker can reach the database.

## 1. Health endpoints

- `GET /health/live` reports whether the Worker process can serve requests. It does not prove database availability.
- `GET /health/ready` checks the configured D1 binding with `SELECT 1`. It returns HTTP 200 only when D1 is reachable and HTTP 503 when D1 is missing or unavailable.
- `GET /health` is a readiness alias.

Use `/health/live` for process liveness and `/health/ready` for dependency readiness. Do not use a liveness check to conclude that the application can serve database-backed requests.

## 2. Structured logs and request correlation

The API emits one JSON request log containing:
- `requestId`
- HTTP method and URL path (query strings are excluded)
- response status
- duration in milliseconds
- timestamp

Unhandled errors emit a JSON error event with request ID and error name. Avoid logging authorization headers, cookies, passwords, registration references, email addresses, or request bodies. Use the response `X-Request-ID` to correlate a user report with Worker logs.

A caller-provided `X-Request-ID` is echoed for correlation; do not treat it as an authenticated identity or security token.

## 3. Performance controls

- Organization event listings accept `limit` and `offset`; the default page size is 25 and the maximum is 100.
- Responses include total count and `hasMore`.
- Invoice history is capped at 100 records.
- Migration `0005_performance_indexes.sql` adds composite indexes for organization event filtering, registration counts, usage metrics, and invitation expiry.
- Use query plans and D1 query insights before adding further indexes. Indexes increase write cost and storage, so add them only for observed access patterns.

Example:
```http
GET /api/v1/organizations/ORG_ID/events?limit=25&offset=0
```

## 4. Manual D1 backup (Wrangler)

Before any production migration or destructive maintenance:
1. Confirm the intended Cloudflare account and database name/ID.
2. Export a full schema-and-data SQL backup.
3. Store it in an access-controlled location outside the Git repository.
4. Record the export time, database name, operator, and file checksum.
5. Never attach a real-data backup to an issue or public repository.

Example command:
```bash
npx wrangler d1 export eventpilot-db --remote --output=./secure-backups/eventpilot-YYYYMMDD-HHmm.sql
```

Run exports during a low-traffic window: Cloudflare notes that an export blocks other requests to the database while it runs. Do not commit the resulting SQL file. The export includes sensitive data if the database contains any.

## 5. Restore options

**Preferred for point-in-time recovery:** D1 Time Travel, after confirming the current account's plan and retention window.

Inspect available bookmarks:
```bash
npx wrangler d1 time-travel info eventpilot-db
```

A point-in-time restore overwrites the database and cancels in-flight queries. It is destructive. Get explicit approval, record the current bookmark, and validate the target timestamp before running:
```bash
npx wrangler d1 time-travel restore eventpilot-db --timestamp=<RFC3339_TIMESTAMP>
```

**SQL export restore:** Import a backup into a separate empty test database first:
```bash
npx wrangler d1 execute <TEST_DATABASE_NAME> --remote --file=./secure-backups/eventpilot-backup.sql
```

Do not restore a full export over a live database without a reviewed recovery plan. Confirm schema, row counts, key relationships, and application health on the test database before considering production recovery.

## 6. Recovery drill checklist

The following drill is required before production use and must be performed on disposable D1 databases:
- [ ] Create a test database and apply all migrations in order.
- [ ] Insert generated demo organization, event, and registration records.
- [ ] Export the database and calculate a checksum.
- [ ] Import the export into a second empty test database.
- [ ] Compare table counts and selected generated records.
- [ ] Point a test Worker at the restored database.
- [ ] Verify `/health/ready`, sign-in, organization access, event listing, and public registration lookup.
- [ ] Record duration, discrepancies, operator, and date.
- [ ] Delete disposable resources only after evidence is saved.

No restore drill has been run yet. This checklist is a procedure, not proof of successful recovery.

## 7. Monitoring and operational response

- Monitor `/health/live` and `/health/ready` separately using an external uptime monitor.
- Alert on repeated readiness failures, HTTP 5xx spikes, elevated request duration, and rate-limit surges.
- Review Cloudflare Worker logs and D1 metrics/insights during incidents.
- Keep a record of deployment commit, migration version, incident start/end, and recovery action.
- Set Cloudflare usage notifications or spending safeguards where available; re-check current free-tier limits before deployment.
- Keep generated demo data only until privacy, access, retention, and recovery controls are accepted.

## 8. Current limitations

- Wrangler has a D1 binding configured for `eventpilot-db`; remote connectivity has not yet been verified from a deployed Worker.
- Migrations 0001–0005 have not been confirmed as applied to the remote database.
- No external uptime monitor or alert destination has been configured.
- No live load test, production latency baseline, backup export, or restore drill has been performed.
- There is no automated off-site backup schedule yet. A scheduled export to R2 or another protected destination can be designed after storage and retention requirements are approved.
