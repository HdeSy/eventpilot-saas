# Prompt 5 — SaaS subscriptions, entitlements, and simulated billing

## Plans (PHP)

| Plan | Monthly | Annual | Members | Registrations / month | Storage | API calls / day |
|---|---:|---:|---:|---:|---:|---:|
| Free | ₱0 | ₱0 | 3 | 100 | 100 MB | Not included |
| Standard | ₱499 | ₱4,990 | 15 | 2,000 | 2 GB | 1,000 |
| Premium | ₱1,299 | ₱12,990 | Unlimited (fair use) | 20,000 | 20 GB | 10,000 |

Plan definitions and feature flags are seeded in `subscription_plans`. The API reads this table as the source of truth; do not duplicate plan limits in frontend code.

## Trial and lifecycle
- Each newly created organization receives one 14-day Standard trial.
- Trial expiration automatically changes the effective plan to Free.
- Simulated checkout activates Standard or Premium for the selected monthly or annual period.
- No payment gateway, card data, real charge, or external payment is used.
- A paid subscription can be scheduled for cancellation at period end and reactivated before that date.
- If an active period ends without renewal, the subscription enters a seven-day past-due grace period. It then falls back to Free with a suspended status.
- Owners and organization admins can manage billing. Members can view subscription and usage.

## API
- GET `/api/v1/plans`
- GET `/api/v1/organizations/:organizationId/subscription`
- GET `/api/v1/organizations/:organizationId/usage`
- GET `/api/v1/organizations/:organizationId/invoices`
- POST `/api/v1/organizations/:organizationId/checkout` — simulated only
- POST `/api/v1/organizations/:organizationId/cancel`
- POST `/api/v1/organizations/:organizationId/reactivate`

## Usage and enforcement status
- The subscription schema stores member, monthly registration, storage, and daily API-call entitlements.
- Usage endpoint reports live organization member and registration totals; storage and API usage are placeholders until those modules are implemented.
- Registration entitlement enforcement is applied in the public registration API. Other limits must be enforced when the relevant member, storage, and API metering modules are completed.
- Unlimited is represented by -1.
- Usage counters support auditable monthly/daily metering.

## Safety and caveats
- Simulated invoices are labelled `simulated_paid`; they are not receipts for real payments.
- The API returns a clear simulation message and never requests payment credentials.
- D1 migration 0003 must be applied before these routes can operate.
- Cloudflare D1 binding and runtime integration are not configured or verified in this phase.
