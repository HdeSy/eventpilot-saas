# EventPilot security QA checklist

This checklist separates automated checks from environment-dependent manual verification. A checked CI build does not prove tenant isolation or production security by itself.

## Automated checks

- [x] TypeScript typecheck, lint, unit tests, and production builds run in GitHub Actions.
- [x] npm audit is configured to fail the workflow for moderate or higher severity advisories.
- [x] API rate-limit middleware has tests for threshold enforcement, per-client separation, and fail-closed behavior.
- [x] Registration capacity and monthly plan limits are checked in the same conditional SQL INSERT.

## Manual verification required before deployment

- [ ] Apply migrations 0001 through 0004 to a disposable D1 database and verify the Better Auth generated schema matches migration 0001.
- [ ] Create two organizations with separate test accounts. Confirm neither account can list, read, update, delete, invite, or bill against the other organization's resources.
- [ ] Confirm event_manager can manage events but cannot manage billing or invite organization admins.
- [ ] Confirm judge/member roles cannot perform event-management or billing actions unless explicitly permitted.
- [ ] Confirm expired, invalid, and reused invitation tokens are rejected and invitation email matching is enforced.
- [ ] Confirm expired and revoked sessions cannot access organization endpoints.
- [ ] Confirm auth requests return 429 after the configured threshold and public registrations are rate-limited per client/event.
- [ ] Confirm simultaneous registration attempts cannot exceed event capacity or the organization's monthly registration allowance.
- [ ] Confirm duplicate registration email is rejected and the secret reference is not stored in plaintext.
- [ ] Submit SQL metacharacters, oversized strings, invalid dates, malformed JSON, and HTML/script strings; confirm validation, parameter binding, and output escaping.
- [ ] Confirm cross-origin requests from an untrusted origin cannot perform authenticated state-changing operations.
- [ ] Confirm production rejects missing APP_ORIGIN and that only intended origins are trusted.
- [ ] Confirm secrets exist only in local ignored files or Cloudflare secret settings, never in Git history.
- [ ] Confirm privacy notice, data export, account deletion, retention, and backup/restore behavior before using personal data.

## Known limitations

- Email verification is disabled and no production email provider is configured.
- D1 rate-limit migration 0004 must be applied before the new rate-limit middleware can run.
- Rate limiting depends on Cloudflare's cf-connecting-ip header and D1; Cloudflare WAF and abuse controls should supplement it.
- Storage and API-call usage are displayed but are not yet metered or enforced.
- No production D1 migration, live auth flow, cross-tenant penetration test, or backup/restore exercise has been performed.
- EventPilot remains an academic project and must use generated demo data only until the remaining controls are implemented and verified.
