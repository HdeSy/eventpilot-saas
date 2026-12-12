# Authentication and organization tenancy

## Authentication

EventPilot uses Better Auth with native Cloudflare D1 support. The Hono Worker mounts the Better Auth handler at `/api/auth/*`. Email/password authentication is enabled with a 12-character minimum password length. Sessions are persisted by Better Auth and delivered using session cookies.

The Worker requires a configured D1 binding and `BETTER_AUTH_SECRET` (at least 32 characters in this project). Set the secret through Cloudflare secret management or Wrangler secret command; never place its real value in this repository. Configure the exact public Worker origin in `APP_ORIGIN` and `AUTH_BASE_URL`. The committed `.env.example` contains a placeholder only.

## Organization roles

- `owner`: organization ownership and full administration.
- `admin`: organization administration and invitations.
- `event_manager`: event operations.
- `judge`: assigned competition scoring only (competition routes remain future work).
- `member`: basic organization membership.

Platform Admin is a separate platform-level role and must not be inferred from organization membership. It will be implemented in the platform administration phase.

## Tenant isolation

Every organization-owned business record must carry an `organization_id`. API handlers must derive the current user from a validated Better Auth session and verify membership for the requested organization before reading or changing tenant data. A client-supplied organization ID is only a selector; it is never proof of access.

Use parameterized D1 statements and tenant-scoped queries. Add composite tenant-aware foreign keys and uniqueness constraints to business tables as those tables are introduced. Never return records belonging to another organization.

## Invitations

Organization owners and admins can create seven-day invitations. The invitation token is cryptographically random; only its SHA-256 hash is stored. The token is returned once by the API for manual sharing until a transactional email provider is approved. Acceptance requires an authenticated account whose email matches the invitation.

## D1 schema validation

The initial migration has been reconciled against Better Auth's documented core model fields and SQLite/D1 timestamp representation:

- Better Auth core date fields (`createdAt`, `updatedAt`, `expiresAt`, and token expiry fields) use INTEGER Unix timestamps in SQLite/D1.
- The `user`, `session`, `account`, and `verification` table names and required core fields are included.
- EventPilot-owned tables use snake_case TEXT ISO timestamps; these are separate from Better Auth's camelCase core tables.
- D1 enforces foreign keys by default. Migrations do not attempt to toggle `PRAGMA foreign_keys`; D1's transaction model does not permit changing that setting inside a query or migration.

The generated schema should still be checked against the exact installed Better Auth package version before first production use. The official Better Auth database guide documents `npx auth generate` and runtime schema validation. A local generation/check step is not a substitute for an end-to-end authentication test against the deployed Worker and D1 database.

## Current limitations / next work

- Email verification and password-reset email delivery are not configured; a real email provider must be selected before production.
- Remote D1 migrations have not yet been applied.
- Automated build/typecheck and unit tests do not prove remote D1 runtime compatibility.
- Add automated tests for cross-tenant access, membership changes, invitation reuse/expiry, and role permissions.
- Platform Admin, account recovery, invitation email delivery, and organization lifecycle are later tasks.
