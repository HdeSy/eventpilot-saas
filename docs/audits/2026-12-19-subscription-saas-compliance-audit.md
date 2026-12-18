# EventPilot Subscription, Billing, and SaaS Compliance Audit

**Audit date:** 2026-12-19  
**Repository:** https://github.com/HdeSy/eventpilot-saas  
**Audited branch:** `main`  
**Audited commit:** `3d9d22825b39d848e58dfd62514856ae89b24bbc` (PR #13 merge)  
**Audit branch:** `audit/subscription-saas-compliance`  
**Scope:** Read-only source, migration, architecture-document, and existing-test review. No application code, schema, Cloudflare setting, secret, or deployment was changed.

## 1. Executive assessment

EventPilot has a meaningful subscription foundation: organization creation inserts a distinct 14-day Trial subscription; the latest plan migration corrects Standard and Premium prices; subscription middleware locks organization-scoped APIs after expiry; public event and registration endpoints also check subscription status; and simulated checkout updates the existing organization subscription while adding an invoice record.

However, this is **not yet complete SaaS entitlement enforcement**. Several plan limits and feature flags are stored and returned by the API but are not enforced in the corresponding backend modules. Usage reporting has placeholder values for storage and API calls. Checkout has no idempotency protection. Some role behavior and architecture documentation need reconciliation. The automated tests cover core helper behavior and selected access paths, but do not yet verify the complete lifecycle or billing transaction behavior.

**Overall status: Partially implemented — core subscription lifecycle exists, but plan entitlements and lifecycle assurance need additional work before the subscription system should be considered complete.**

## 2. Files reviewed

### API and middleware
- `apps/api/src/lib/billing.ts`
- `apps/api/src/lib/billing.test.ts`
- `apps/api/src/middleware/subscription.ts`
- `apps/api/src/middleware/subscription.test.ts`
- `apps/api/src/middleware/session.ts`
- `apps/api/src/routes/billing.ts`
- `apps/api/src/routes/organizations.ts`
- `apps/api/src/routes/events.ts`
- `apps/api/src/routes/competitions.ts`
- `apps/api/src/routes/scoring.ts`
- `apps/api/src/index.ts`

### Database and architecture
- `database/migrations/0001_auth_and_tenancy.sql`
- `database/migrations/0003_subscriptions_billing_usage.sql`
- `database/migrations/0007_trial_and_plan_entitlements.sql`
- `database/migrations/README.md`
- `docs/architecture/subscriptions-and-billing.md`
- `docs/architecture/authentication-and-tenancy.md`

### Frontend and tests
- `apps/web/src/App.tsx`
- `apps/api/src/routes/events.security.test.ts`
- `apps/api/src/routes/public-events.test.ts`
- `apps/api/src/routes/competitions.test.ts`

## 3. Approved rules: implementation findings

| Approved rule | Finding | Status |
|---|---|---|
| New organization receives a 14-day limited Trial | `organizations.ts` calculates 14 days and inserts `plan_trial` with status `trialing` in the same D1 batch as organization and owner creation. | Implemented in source |
| Trial is not Premium | Migration 0007 creates a separate `trial` plan with its own limits; legacy trialing Standard rows with valid trial dates are reassigned to Trial. | Implemented in migration |
| Standard ₱100 monthly / ₱999 annual | Migration 0007 rewrites Standard seed values to these prices. | Correct in final migration state |
| Premium ₱300 monthly / ₱2,999 annual | Migration 0007 rewrites Premium seed values to these prices. | Correct in final migration state |
| Simulated billing only | Checkout returns `paymentMode: simulation`, labels invoices `simulated_paid`, and states that no real payment was processed. | Implemented |
| Expiration locks protected data and features | Organization middleware checks subscription access; public event, registration, and reference lookup routes also check it. | Core access lock implemented |
| Preserve existing D1 data | Expiration updates the subscription row and changes its plan reference/status; the inspected expiry path does not delete events, registrations, competitions, scorecards, or invoices. | Supported by inspected code; not DB-tested |
| Renewal restores access | Checkout updates the existing subscription row to `active`, clears trial/expiry-related fields, and sets a new period. | Implemented in source; route-level tests missing |
| Expiration billing access belongs to owner | Expired organization middleware exception is owner-only. However, active subscription mutation routes also allow admins. | Partially aligned; clarify policy |
| Organization data is tenant-isolated | Membership checks and organization predicates are present in the inspected event, competition, scoring, and billing queries. | Implemented in inspected paths; broader tests needed |

## 4. Existing implementation details

### 4.1 Subscription schema and migration history

- Migration 0003 initially seeds legacy Standard prices at ₱499 / ₱4,990 and Premium at ₱1,299 / ₱12,990.
- Migration 0007 rebuilds the plan table and explicitly changes those values to Standard ₱100 / ₱999 and Premium ₱300 / ₱2,999.
- Migration 0007 adds the separate `plan_trial` row and entitlement columns, while copying existing subscription and invoice rows into replacement tables.
- `organization_subscriptions.organization_id` is UNIQUE, enforcing one subscription row per organization.
- Invoice rows retain organization and subscription foreign keys; usage counters are organization-scoped.

**Important deployment verification:** The source migration chain contains the corrected prices, but this read-only audit did not query Cloudflare D1 migration history. The actual TEST/production database state and whether migration 0007 has been applied remain unverified.

### 4.2 Trial creation and expiration

In `apps/api/src/routes/organizations.ts`, organization creation:
1. Creates the organization.
2. Adds the creator as owner.
3. Inserts one subscription using `plan_trial`, status `trialing`, and timestamps exactly 14 days apart.

These statements are sent through one D1 `batch`. The unique organization subscription constraint prevents a second subscription row for the same organization.

In `apps/api/src/lib/billing.ts`, `effectiveSubscription()`:
- Changes an expired trial to status `expired` and changes its plan reference to `plan_free`.
- Changes an expired active paid subscription to status `expired`, clears grace, and records cancellation/update timestamps.
- Does not delete organization event or participant data.

`subscriptionAllowsAccess()` grants access only to a valid, unexpired `trialing` or `active` subscription. Other statuses and missing subscriptions are denied.

### 4.3 API access enforcement

`apps/api/src/index.ts` mounts `requireActiveSubscription` for organization-scoped API paths. The middleware checks the requesting user's membership in the requested organization before evaluating that organization's subscription.

When access is inactive:
- The owner may reach the subscription, invoice, checkout, cancel, and reactivate paths.
- Other organization members, including admins, are denied by middleware.
- Organization event, participant, competition, and scoring APIs mounted under the organization path are protected by the middleware.

The public event routes do not use the organization-path middleware, but `apps/api/src/routes/events.ts` separately checks the owning organization's subscription before returning a public event, accepting registration, or returning a registration-reference lookup.

### 4.4 Billing and renewal

`apps/api/src/routes/billing.ts`:
- Reads plan prices from `subscription_plans`, rather than defining the price in the checkout request.
- Supports monthly and annual cycles.
- Uses `periodEnd()` to calculate calendar month/year periods and handles month-end dates.
- Updates the existing organization subscription and inserts a simulated invoice in one D1 batch.
- Supports cancellation at period end and reactivation before expiry.

The frontend `apps/web/src/App.tsx` fetches plan data from `GET /api/v1/plans`, displays the selected monthly or annual price, and sends the selected plan/cycle to the simulated checkout endpoint. The frontend does not appear to hardcode the approved prices.

### 4.5 Organization isolation

The inspected code uses organization membership checks and tenant predicates:
- Event queries filter by `organization_id`.
- Participant updates require the registration's event to belong to the requested organization.
- Competition and scoring operations include organization IDs in their lookups and mutations.
- Billing and usage queries filter by organization ID.
- Public event routes resolve the event slug and then evaluate the subscription of that event's organization.

This is a positive implementation pattern, but the current tests do not comprehensively exercise two separate organizations attempting to access each other's event, competition, scoring, invoice, and usage records.

## 5. Findings and risks

### Finding 1 — Plan entitlements are only partially enforced
**Severity: High**

Migration 0007 and `publicPlan()` expose the following entitlements: maximum active events, participants per event, competition categories, judges per event, certificates, saved templates, live results, CSV export, and report level.

The inspected backend uses:
- `max_competition_categories` in `competitions.ts`.
- `max_judges_per_event` in `competitions.ts`.
- `registrations_per_month` in public registration.
- `max_members` in invitation creation and acceptance.

The inspected code does not enforce:
- `max_active_events` when creating events.
- `max_participants_per_event` as a plan-specific limit.
- `max_certificates` or `max_saved_templates`.
- `live_results_enabled`, `csv_export_enabled`, or `reports_level` at the relevant API endpoints.

Some of these features may not yet have a corresponding module. Until the relevant API exists, their entitlement enforcement should be tracked as pending rather than considered complete. A frontend display or disabled button is not sufficient enforcement.

### Finding 2 — Usage values for storage and API calls are placeholders
**Severity: High**

`GET /:organizationId/usage` reports real member and current-month registration counts, but returns `storageMb.used = 0` and `apiCallsToday.used = 0`. The current implementation does not demonstrate storage measurement or per-organization API-call metering/enforcement. The Trial plan's `api_calls_per_day = 0` is therefore not a functioning quota by itself.

### Finding 3 — Checkout is not idempotent
**Severity: Medium**

Every successful checkout request creates a new invoice with a new reference and resets the current subscription period from the request's current time. There is no idempotency key or duplicate-request protection. A double-click, retry after a timeout, or repeated request can create multiple simulated-paid invoices and unexpectedly reset the billing period. The subscription row itself is not duplicated because it is updated in place.

### Finding 4 — Billing role policy needs one consistent rule
**Severity: Medium**

The subscription middleware grants expired billing access only to the owner, matching the approved expiration-access policy. However, `canBill()` in `billing.ts` and the frontend allow both owners and admins to initiate checkout, cancel, and reactivate while the subscription is active. The architecture document describes owner-only billing routes. Confirm whether admins should manage billing while active; the implementation, frontend, and architecture documentation should then agree.

### Finding 5 — Member-limit check may race under concurrent invitations
**Severity: Medium**

Invitation creation counts active members and pending invitations, then inserts a pending invitation in a separate statement. Concurrent requests can both observe available capacity before either inserts. Invitation acceptance also checks the member count before a separate batch insert. The database should enforce the limit transactionally or the logic should otherwise prevent concurrent over-allocation.

### Finding 6 — Legacy migration seed values can mislead reviewers
**Severity: Low**

Migration 0003 still visibly contains the superseded ₱499 / ₱4,990 and ₱1,299 / ₱12,990 prices. Migration 0007 corrects them in the final migration chain, so the older values are historical rather than the final intended values. Document this clearly and verify that the deployed database has applied migration 0007.

### Finding 7 — Architecture documentation is stale in places
**Severity: Medium**

`docs/architecture/subscriptions-and-billing.md` correctly records the approved prices and Trial limits, but its expiration section says backend-wide locking is separate implementation work. The current source now contains organization middleware and public-event subscription checks. Update the architecture document after the implementation is approved so it describes the current behavior and remaining gaps accurately.

### Finding 8 — Lifecycle and tenant-isolation tests are incomplete
**Severity: High**

Existing tests cover useful individual behaviors, but do not establish the full subscription lifecycle, D1 data preservation, transaction idempotency, or comprehensive tenant isolation. See Section 6.

## 6. Existing automated test coverage and gaps

### Existing coverage found

- `apps/api/src/lib/billing.test.ts`: calendar month/year period calculations, period key formatting, public plan mapping, distinct Trial plan shape, and subscription access decisions for active/trial/expired states.
- `apps/api/src/middleware/subscription.test.ts`: active access, expired owner billing access, expired admin denial, and expired trial denial.
- `apps/api/src/routes/public-events.test.ts`: public event access, registration and reference lookup, plus denial of public event/registration/reference lookup for an expired organization.
- `apps/api/src/routes/events.security.test.ts`: non-member denial, participant privacy, organization manager access, and role restrictions.
- `apps/api/src/routes/competitions.test.ts`: judge-role and organization-membership checks.

### Missing or insufficient coverage

| Test requirement | Current assessment |
|---|---|
| New organization receives exactly one 14-day Trial | No organization-creation lifecycle test found |
| Trial expiration changes subscription state and locks access | Helper/middleware behavior covered; database transition not fully tested |
| Standard and Premium prices from migrated database | Fixture mapping exists; migration/database seed values not integration-tested |
| Monthly and annual checkout amounts | Period arithmetic tested; checkout route/invoice amounts not tested |
| Expired subscription denies every protected API | Selected middleware and public routes tested; route coverage not exhaustive |
| Expiration preserves all historical data | No D1 integration test proving rows remain unchanged |
| Renewal restores access and retains one subscription | No checkout/renewal route test covering before/after access and row count |
| Repeated checkout/idempotency | No test; no idempotency mechanism identified |
| Cross-organization access attempts | Some non-member tests exist; no comprehensive two-tenant isolation suite |
| Usage limits and feature entitlement enforcement | Registration, member, category, and judge paths have implementation; broader enforcement tests are absent |
| Storage/API usage measurement | No implementation evidence or tests found |

The source review did not execute the test suite. The latest main commit was previously observed with successful CI and dependency-resolution workflows after PR #13, but that is not a substitute for running new audit-specific tests or validating a live D1 database.

## 7. Prioritized implementation plan

### P0 — Confirm policy and protect billing transactions
1. Confirm whether active admins may manage subscriptions or whether all billing mutations must be owner-only.
2. Add checkout idempotency/duplicate-request protection and tests.
3. Make member and pending-invitation quota enforcement safe under concurrent requests.

### P1 — Complete backend entitlement enforcement
1. Enforce active-event limits on event creation.
2. Enforce plan participant-per-event limits independently of event capacity.
3. Enforce category and judge limits with concurrency-safe checks.
4. Add certificate and saved-template limits when those modules are implemented.
5. Enforce live-results, CSV export, and report-level feature access in their backend endpoints.
6. Implement or explicitly defer storage and API-call metering; do not display placeholder zeroes as measured usage.

### P1 — Add lifecycle and tenant-isolation tests
1. Test organization creation and exact 14-day Trial initialization.
2. Test expiration transition, API lock, and public route lock.
3. Test historical event, registration, competition, scorecard, and invoice preservation.
4. Test monthly/annual simulated checkout, correct amount, renewal, and restored access.
5. Test duplicate checkout handling.
6. Test two organizations with overlapping users/resources and attempts to cross-read or cross-write.
7. Test every implemented entitlement at the API layer.

### P2 — Documentation and deployment-state verification
1. Update `docs/architecture/subscriptions-and-billing.md` to match the current middleware and public-route behavior.
2. Add a concise plan entitlement matrix showing implemented, pending, and not-yet-applicable limits.
3. Separately verify TEST D1 migration history and query final plan rows after explicit approval. Do not apply migrations as part of this audit.
4. Keep production deployment and production database verification behind separate explicit approval.

## 8. Final recommendation

Do not begin a broad subscription rewrite. The current implementation already provides a sound starting point for the 14-day Trial, approved prices, simulated billing, and expiration lock. The next implementation PR should focus on the P0 items and backend entitlement gaps, with route-level tests added alongside each change.

This audit is source-based. It does not certify the live Cloudflare database state, actual deployed Worker version, or production behavior. No application source, migration, secret, deployment, or database was changed for this audit.
