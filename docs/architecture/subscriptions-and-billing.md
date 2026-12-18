# EventPilot subscriptions, entitlements, and simulated billing

## Plans and prices (PHP)

| Plan | Monthly | Annual | Members | Active events | Participants / event | Competition categories | Judges / event | Certificates | Saved templates | Live results | CSV export | Reports |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---|
| Free fallback | ₱0 | ₱0 | 3 | Not included | Not included | Not included | Not included | Not included | Not included | No | No | Basic |
| Free Trial | ₱0 | ₱0 | 2 | 1 | 30 | 1 | 2 | 10 | 1 | No | No | Basic |
| Standard | ₱100 | ₱999 | 10 | 5 | 500 | 5 | 10 | Bulk | 5 | Yes | Yes | Standard |
| Premium | ₱300 | ₱2,999 | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited | Bulk | Unlimited | Yes | Yes | Advanced |

-1 represents an unlimited numeric entitlement. The free fallback remains separate from the 14-day Trial plan.

Plan definitions, prices, feature flags, and numeric limits are stored centrally in subscription_plans. The API is the source of truth; frontend code must not hardcode plan prices or limits. Monetary values are stored as integer PHP amounts.

## Trial and lifecycle

- Each newly created organization receives one distinct 14-day Free Trial using plan code trial and plan ID plan_trial.
- Trial is not a temporary Standard or Premium subscription.
- Existing subscriptions with status trialing and valid trial start/end timestamps are migrated from the legacy Standard plan to Trial. Existing active/paid Standard subscriptions are not changed.
- Existing invoice amounts, references, subscription IDs, and organization relationships are preserved by migration 0007.
- Simulated checkout activates Standard or Premium for the selected monthly or annual period.
- No payment gateway, card data, real charge, or external payment is used.
- A paid subscription can be scheduled for cancellation at period end and reactivated before that date.

## API

- GET /api/v1/plans
- GET /api/v1/organizations/:organizationId/subscription
- GET /api/v1/organizations/:organizationId/usage
- GET /api/v1/organizations/:organizationId/invoices
- POST /api/v1/organizations/:organizationId/checkout — simulated only
- POST /api/v1/organizations/:organizationId/cancel
- POST /api/v1/organizations/:organizationId/reactivate

The public plan API returns existing usage quotas and a centralized entitlements object containing event, participant, competition, judge, certificate, template, live-results, CSV-export, and report-level settings. Unlimited numeric values are returned as -1.

## Usage and enforcement status

- The existing subscription schema stores member, monthly registration, storage, and daily API-call quotas.
- Usage endpoint reports live organization member and registration totals; storage and API usage remain placeholders until those modules are implemented.
- Registration entitlement enforcement is applied in the public registration API. Other feature limits must be enforced when the relevant modules are completed.
- Migration 0007 centralizes approved plan limits; it does not claim that every future module is already implemented.

## Billing authorization and checkout safety

- Only the organization member whose role is `owner` may view or execute subscription-management actions that change billing state, including checkout, cancellation, and reactivation. Organization admins and all other roles are denied by the API regardless of subscription status.
- Checkout requires an `Idempotency-Key` request header (8–128 characters). The key is unique within an organization and bound to the requested plan and billing cycle. Repeating a completed request with the same key returns the original response; reusing the key with different request data returns a conflict. A concurrent retry while the first request is still processing receives a retryable conflict response. Processing claims have a five-minute lease so a retry can recover a claim abandoned by a crashed worker. Final subscription and invoice writes are fenced by the current claim token, preventing a worker whose lease was taken over from issuing a duplicate invoice.
- Checkout idempotency records are stored in `checkout_idempotency`; the schema is introduced by migration 0008. Apply that migration to each D1 environment before deploying the code that uses it.

## Member quota concurrency

- New invitations reserve capacity through one conditional `INSERT ... SELECT` statement that checks current members plus unexpired pending invitations against the organization's plan limit.
- Invitation acceptance performs the membership insertion and invitation acceptance in a D1 batch, with the quota checked in the insertion statement. The count is organization-scoped. Duplicate membership insertion is ignored and repeated invitation acceptance does not create another membership.

## Expiration and access control

The backend subscription middleware locks organization data after expiration while preserving the owner-only billing exception. Historical event and billing records are retained; renewal restores access.

## Safety and caveats

- Simulated invoices are labelled simulated_paid; they are not receipts for real payments.
- The API returns a clear simulation message and never requests payment credentials.
- Historical invoice amounts are immutable records; future plan price changes must not rewrite them.
