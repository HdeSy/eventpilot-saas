# Deployment preparation and release

EventPilot is configured for a **single Cloudflare Worker** that serves the React/Vite frontend as static assets and routes API/health requests to the Hono Worker. The deployment workflow is gated and does not run until the repository variable `CLOUDFLARE_DEPLOY_ENABLED` is set to `true`.

## Current deployment status

- GitHub CI is the required verification gate. The deploy workflow listens for a successful CI run on `main` and deploys the exact commit tested by that run.
- The frontend build output is `apps/web/dist`; Wrangler serves it with SPA fallback.
- `/api/*` and `/health*` are routed to the Worker.
- Intended Worker name: `eventpilot-api`.
- Confirmed account `workers.dev` subdomain: `eventpilot-saas.workers.dev`.
- Intended application origin: `https://eventpilot-api.eventpilot-saas.workers.dev`. This URL is not live until the Worker is deployed and verified.
- The D1 binding for `eventpilot-db` is configured in `apps/api/wrangler.toml` with the database ID supplied during setup.
- Remote migrations are a separate manual workflow. They are never automatically applied during application deployment.
- The repository configuration does not prove that secrets are configured, migrations have been applied, or the Worker is deployed.

## Required Cloudflare settings

Before deployment, verify the following in the intended Cloudflare account.

### Worker variables (non-secret)

The checked-in Wrangler configuration now declares these values:

- `APP_ENV=production`
- `APP_ORIGIN=https://eventpilot-api.eventpilot-saas.workers.dev`
- `AUTH_BASE_URL=https://eventpilot-api.eventpilot-saas.workers.dev`

The origin must match the actual Worker HTTPS origin exactly, without a trailing path. If a custom domain is selected later, update both values and the Wrangler configuration to that exact HTTPS origin.

### Worker secret

Set `BETTER_AUTH_SECRET` using Cloudflare's Worker secret management. It must be a unique cryptographically random value of at least 32 characters. Never put the value in Git, GitHub variables, source files, chat, or `.env.example`.

One way to generate a suitable value locally is:

```bash
openssl rand -base64 48
```

Copy the generated value directly into the Cloudflare secret field. Do not commit it or paste it into a public issue.

### GitHub Actions settings

In repository **Settings → Secrets and variables → Actions**:

- Secret `CLOUDFLARE_API_TOKEN`: the existing restricted Cloudflare API token.
- Variable `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID.
- Variable `CLOUDFLARE_DEPLOY_ENABLED`: keep unset or `false` until deployment is separately approved.

Use a least-privilege Cloudflare API token with only the account permissions required for Worker deployment and D1 migration operations. Do not disclose the token.

## Safe test-environment procedure

Do not use the configured production database as a test database.

1. Create a separate disposable D1 database in the intended Cloudflare account, for example `eventpilot-test`.
2. Record its own database ID and use a separate, temporary Wrangler configuration or an isolated test branch. Do not replace the production database ID in the main branch just to test.
3. Apply migrations to the disposable database only, after checking the target name and ID.
4. Verify the migration list, readiness endpoint, authentication, organization isolation, event creation, and public registration using generated demo data.
5. Export and restore the disposable database into a second empty test database to rehearse recovery.
6. Delete disposable resources only after test evidence has been recorded and the correct resources have been identified.

The current migration workflow targets the database configured in the checked-in Wrangler file. It must not be run as a test against the production binding. A separate test workflow/configuration should be added before automating test-database migrations.

## Apply production database migrations (manual approval)

This is a production database change and is intentionally separate from application deployment.

Before running it:
1. Confirm that the configured D1 database name and ID match the intended target in Cloudflare.
2. Confirm that a recoverable backup/export or approved recovery plan exists.
3. Review the SQL files in `database/migrations` and the current migration status.
4. Ensure the GitHub `production` environment has appropriate reviewer protection configured.
5. Open **Actions → Apply EventPilot D1 migrations → Run workflow**.
6. Type exactly `APPLY` in the confirmation field.
7. Inspect the migration-list output and confirm the target before proceeding.

The workflow applies pending migrations to the configured remote database. Do not run it merely to test the workflow. See [Cloudflare D1 migration commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/) and [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/).

## Enable automatic deployment

Only after configuration review, successful test-environment validation, production migration approval, and functional acceptance:

1. Confirm the Cloudflare secret and GitHub Actions settings listed above.
2. Confirm production environment protection and the rollback/recovery procedure.
3. Obtain explicit approval to enable deployment.
4. Set repository variable `CLOUDFLARE_DEPLOY_ENABLED` to `true`.
5. Push to `main`. CI must pass first; then the deploy workflow publishes that exact tested commit.
6. Verify the deployed Worker and check:
   - `/health/live` returns HTTP 200.
   - `/health/ready` returns HTTP 200 only after D1 is connected and migrations are applied.
   - `/api/v1/plans` returns the plan catalog.
   - The root URL serves the EventPilot app.
   - Authentication, organization isolation, event creation, and public registration work with generated demo records.

## Important release caveats

- The current frontend still has unfinished navigation areas and the public participant registration page is not implemented. A public API exists, but the copied `/events/:slug` frontend link must not be advertised as fully usable until that page is implemented and tested.
- Email verification and password-reset delivery are not configured.
- Storage and API-call metering are not fully enforced yet.
- External uptime alerts, load testing, backup/export and restore drills remain outstanding.
- Use generated demo data only. Do not use real participant personal data for the academic demo.

## CI/CD behavior

The deploy workflow is gated by `CLOUDFLARE_DEPLOY_ENABLED=true`. It checks out the exact SHA from the successful CI workflow run, installs dependencies with `npm ci`, builds the web and API workspaces, then runs Wrangler deployment. The D1 migration workflow is independent, manual, and targets the configured D1 database.
