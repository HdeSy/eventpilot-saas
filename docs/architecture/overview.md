# EventPilot architecture overview

## Application shape

EventPilot uses a React + TypeScript single-page application and a Hono API deployed on Cloudflare Workers. The API is the only application layer permitted to access Cloudflare D1. Cloudflare R2 may be introduced for private file storage after its access model and free-tier limits are verified.

## Multi-tenancy

The approved tenancy model is organization-based multi-tenancy in a shared D1 database. Each organization has multiple members and one current subscription. Organization-owned records carry an `organization_id`.

The server must derive the user's organization access from the authenticated session and membership records. It must never trust a tenant identifier supplied by the browser as proof of authorization. Every read, write, export, and background operation must apply tenant scope. Tenant isolation will be tested directly in the security phase.

## Main domains

- Identity, organizations, membership, invitations, and roles
- Events, public registration, teams, and participants
- Attendance sessions and check-in
- Competitions, criteria, judges, assignments, entries, and scores
- Results, certificates, reports, and exports
- Plans, subscriptions, entitlements, usage, and simulated billing
- Platform administration, audit events, and operational health

## Security boundaries

- Browser to API over HTTPS.
- API validates input and enforces authentication, roles, organization membership, and plan entitlements.
- API uses parameterized database operations.
- Public registration and lookup endpoints require abuse controls and rate limits.
- QR check-in uses opaque, unguessable tokens; only token hashes should be stored.
- Private files must not be exposed through public object URLs.
- Secrets belong in platform-managed secret storage, never in Git.

## Privacy

Use generated data for demonstrations. Apply data minimization, purpose limitation, access controls, retention/deletion rules, and a clear privacy notice consistent with RA 10173 before any real-world deployment.

## Status

This document records the approved starting direction. Detailed ERD, schema, API contracts, security controls, and deployment topology are deliverables in later phases.
