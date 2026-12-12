# Security policy

## Scope

This repository is an academic SaaS project and is not yet approved for production use.

## Reporting

Do not publish credentials, personal data, or exploitable vulnerability details in public issues. Report suspected security problems privately to the repository owner.

## Development requirements

- Never commit secrets or real personal data.
- Validate all untrusted input on the server.
- Use parameterized SQL statements.
- Enforce session, role, membership, tenant, and plan checks server-side.
- Rate-limit authentication and public endpoints.
- Keep dependencies maintained and review security advisories.
- Avoid exposing internal error details to clients.

## Implemented controls

- Authentication and organization APIs require a Better Auth session.
- Organization-owned records are queried using both the organization identifier and the authenticated user's membership.
- SQL values are passed through D1 prepared-statement bindings.
- Public registration checks event capacity and the organization's monthly registration entitlement in the same conditional SQL INSERT, avoiding a separate count-then-insert race.
- Authentication requests are limited to 10 per IP and route per minute.
- Public event endpoints are limited to 60 requests per IP per minute; registration submissions are additionally limited to 5 per IP per event per 10 minutes.
- Rate-limit keys are SHA-256 hashes derived with the application secret; raw IP addresses are not written to the rate-limit table.
- CORS uses a configured application origin and credentialed requests; production authentication must have APP_ORIGIN configured.
- Responses use Hono secure headers and generic client-facing internal error messages.

## Deployment prerequisites and known gaps

- Apply database migration `0004_security_rate_limits.sql` before enabling the rate-limit middleware in a deployed environment.
- Apply all database migrations in order and validate the Better Auth schema against the installed Better Auth version before accepting users.
- Configure a real email provider and enable email verification before production. Email verification is currently disabled for the academic development flow.
- The current rate limiter depends on D1 and Cloudflare's `cf-connecting-ip` header. It is not a substitute for Cloudflare WAF or account-level abuse controls.
- Storage and API-call entitlements are not yet metered or enforced.
- Account deletion, export completeness, data-retention automation, and a formal backup/restore test remain to be completed.
- Do not use real participant or payment data. Simulated billing is not a payment processor.
- Do not consider the application production-ready until the remaining items above and the deployment security checklist have been verified.
