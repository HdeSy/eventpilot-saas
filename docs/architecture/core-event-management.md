# Prompt 4 — Core event management

## Included
- Organization-scoped event CRUD with membership checks and manager-role authorization.
- Event types for seminars, conferences, academic events, sports, competitions, training, government, cultural, organizational, and other events.
- Draft/published/cancelled/completed lifecycle; date validation; optional capacity and registration window.
- Public event details and registration by event slug. Participants do not need an account.
- Registration captures name, email, contact number, affiliation, category, and optional team name.
- A high-entropy registration reference is returned once; only its SHA-256 hash is stored. A public lookup endpoint requires both event slug and reference.
- Unique email per event and capacity checks.

## API
Authenticated:
- GET/POST `/api/v1/organizations/:organizationId/events`
- GET/PATCH/DELETE `/api/v1/organizations/:organizationId/events/:eventId`

Public:
- GET `/api/v1/public/events/:slug`
- POST `/api/v1/public/events/:slug/register`
- GET `/api/v1/public/events/:slug/registration/:reference`

## Security and limitations
- All event SQL is parameterized and every organization operation verifies membership in that exact organization.
- Only owner, admin, and event_manager roles may create/update/delete events; any member may view their organization's events.
- Public routes expose only published events whose registration window is open. Registration lookup does not expose records by sequential ID.
- D1 enforces globally unique event slugs because public event URLs resolve by slug without an organization prefix; participant email registrations are unique per event.
- Capacity checks are a basic pre-insert guard; high-concurrency oversubscription protection and rate limiting are part of Prompt 7.
- Email notifications, QR attendance, team rosters, judging/scoring, certificates, and UI are later phases.
- This is not deploy-ready until D1 is configured, migrations are applied, and integration/security tests run.
