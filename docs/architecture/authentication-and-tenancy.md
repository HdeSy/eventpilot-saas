# Authentication and organization tenancy

## Authentication

EventPilot uses Better Auth with native Cloudflare D1 support. The Hono Worker mounts the Better Auth handler at `/api/auth/*`. Email/password authentication is enabled with a 12-character minimum password length. Sessions are persisted by Better Auth and delivered using session cookies.

The Worker requires a configured D1 binding and `BETTER_AUTH_SECRET` (at least 32 characters in this project). Set the secret through Cloudflare secret management or Wrangler secret command; never place its real value in this repository. Configure the exact frontend origin in `APP_ORIGIN` and the public API origin in `AUTH_BASE_URL` when deployed. The committed `.env.example` contains a placeholder only.

## Organization roles

- `owner`: organization ownership and full administration.
- `admin`: organization administration and invitations.
- `event_manager`: event operations (permissions are expanded in the event phase).
- `judge`: assigned competition scoring only (enforced in competition routes later).
- `member`: basic organization membership.

Platform Admin is a separate platform-level role and must not be inferred from organization membership. It will be implemented in the platform administration phase.

## Tenant isolation

Every organization-owned business record must carry an `organization_id`. API handlers must derive the current user from a validated Better Auth session and verify membership for the requested organization before reading or changing tenant data. A client-supplied organization ID is only a selector; it is never proof of access.

Use parameterized D1 statements and tenant-scoped queries. Add composite tenant-aware foreign keys and uniqueness constraints to business tables as those tables are introduced. Never return records belonging to another organization.

## Invitations

Organization owners and admins can create seven-day invitations. The invitation token is cryptographically random; only its SHA-256 hash is stored. The token is returned once by the API for manual sharing until a transactional email provider is approved. Acceptance requires an authenticated account whose email matches the invitation.

## Database setup and schema verification

The migration file is a starting D1 schema for the Better Auth core models and EventPilot tenancy tables. Before applying it to a real D1 database, install dependencies and generate/verify the auth schema against the exact installed Better Auth version using its CLI:

```bash
npm install
cd apps/api
npx auth@latest generate
```

Compare the generated SQLite schema with `database/migrations/0001_auth_and_tenancy.sql` and reconcile any version-specific differences before applying migrations. Better Auth validates its database schema at runtime and reports schema mismatches; do not treat authentication as ready until this check passes.

## Current limitations / next work

- Email verification and password-reset email delivery are not configured; a real email provider must be selected before production.
- D1 must be created and bound in Cloudflare; the migration has not been applied to any database.
- Automated build/typecheck and auth runtime checks are still pending.
- Add automated tests for cross-tenant access, membership changes, invitation reuse/expiry, and role permissions.
- Platform Admin, account recovery, invitation email delivery, and organization lifecycle are later tasks.
