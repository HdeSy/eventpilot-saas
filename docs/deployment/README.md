# Deployment preparation and release

EventPilot is configured for a **single Cloudflare Worker** that serves the React/Vite frontend as static assets and routes API/health requests to the Hono Worker. The deployment workflow is gated and does not run until the repository variable `CLOUDFLARE_DEPLOY_ENABLED` is set to `true`.

## Current deployment status

- GitHub CI is the required verification gate. The deploy workflow listens for a successful CI run on `main` and deploys the exact commit tested by that run.
- The frontend build output is `apps/web/dist`; Wrangler serves it with SPA fallback so routes such as `/events/example` return the app shell.
- `/api/*` and `/health*` are routed to the Worker.
- D1 binding remains intentionally commented until the real Cloudflare database is created and its ID is known.
- Remote migrations are a separate manual workflow. They are never automatically applied during application deployment.
- No Cloudflare resource, secret, migration, or production deployment is claimed as completed by this repository change.

## One-time Cloudflare setup

1. Sign in to the intended Cloudflare account and create a D1 database named `eventpilot-db`.
2. Copy the actual database ID from the Cloudflare dashboard.
3. Edit `apps/api/wrangler.toml`: uncomment the `[[d1_databases]]` block, replace `REPLACE_WITH_REAL_DATABASE_ID`, and retain the migrations directory `../../database/migrations`.
4. In Worker settings, configure these non-secret variables using the final Worker origin:
   - `APP_ORIGIN`: exact public origin, e.g. `https://eventpilot-api.<your-subdomain>.workers.dev`
   - `AUTH_BASE_URL`: same origin as above
5. Set the secret `BETTER_AUTH_SECRET` in Cloudflare Worker secrets. Generate a unique cryptographically random value of at least 32 characters. Do not put it in GitHub files, commits, chat, or `.env.example`.
6. Create a Cloudflare API token restricted to the account and the permissions required to deploy Workers and manage D1. Store it as the GitHub Actions secret `CLOUDFLARE_API_TOKEN`.
7. Add GitHub Actions repository variable `CLOUDFLARE_ACCOUNT_ID` with the Cloudflare account ID.
8. Keep `CLOUDFLARE_DEPLOY_ENABLED` unset/false until the database binding, Worker variables, and secret are configured and reviewed.

## Apply database migrations (manual approval)

After creating the D1 database and reviewing the target:

1. Open **Actions → Apply EventPilot D1 migrations → Run workflow**.
2. Type exactly `APPLY` in the confirmation field.
3. Review the migration-list output in the run before relying on the app.
4. The workflow applies pending migrations in numerical order to the configured remote database.

Cloudflare records applied D1 migrations and creates a backup when migrations are applied. Applying a migration is a database change; verify the target account and database before running it. See [Cloudflare D1 migration commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/) and [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/).

## Enable automatic deployment

Only after the steps above and the D1 migration review are complete:

1. In GitHub repository **Settings → Secrets and variables → Actions**, add the Cloudflare secret and variables listed above.
2. Set repository variable `CLOUDFLARE_DEPLOY_ENABLED` to `true`.
3. Push to `main`. The normal CI workflow must pass first; then the deploy workflow publishes that exact tested commit.
4. Confirm the Worker deployment in Cloudflare and check:
   - `/health/live` returns HTTP 200.
   - `/health/ready` returns HTTP 200 and reports the D1 connection.
   - `/api/v1/plans` returns the plan catalog.
   - The root URL serves the EventPilot app.
   - Authentication, organization isolation, event creation, and public registration work against the remote D1 database.

## Important release caveats

- The current frontend still has unfinished navigation areas and the public participant registration page is not implemented. A public API exists, but the copied `/events/:slug` frontend link must not be advertised as fully usable until that page is implemented and tested.
- Better Auth's generated D1 schema must be validated against migration `0001` before production use, as documented in the authentication/tenancy guide.
- Email verification and password-reset delivery are not configured.
- Storage and API-call metering are not fully enforced yet.
- Prompt 8 operational tasks (external uptime alerts, load testing, backup/export and restore drill) remain outstanding.
- Do not use real participant personal data for the academic demo. Use generated demo records only.

## CI/CD behavior

The deploy workflow is intentionally gated by `CLOUDFLARE_DEPLOY_ENABLED=true`. It uses the exact SHA from the successful CI workflow run, installs dependencies, builds the web and API workspaces, then runs Wrangler deployment. The D1 migration workflow is independent and manual.
