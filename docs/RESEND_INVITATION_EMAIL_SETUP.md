# EventPilot invitation email setup (TEST)

EventPilot sends organization invitations through Resend. Invitation email delivery is performed by the TEST Worker; no email provider key is stored in source control.

## 1. Configure Resend

1. Create a Resend account at https://resend.com/.
2. Add and verify a domain you control in Resend.
3. Create an API key with permission to send emails.
4. Choose a sender address on the verified domain, for example `EventPilot <invites@your-verified-domain>`. Replace the example with your actual verified sender.

## 2. Configure the TEST Worker

In the Cloudflare dashboard, open Workers & Pages → `eventpilot-api-test` → Settings → Variables and Secrets.

Add:
- Secret: `RESEND_API_KEY` — paste the Resend API key. Never commit this value to GitHub.
- Variable: `RESEND_FROM_EMAIL` — the sender address configured and verified in Resend.

Keep `APP_ORIGIN` set to `https://eventpilot-api-test.eventpilot-saas.workers.dev`. Do not change production Worker settings for this TEST setup.

After setting the variables, deploy the TEST Worker again so it receives the new configuration.

## 3. Test the invitation flow

1. Sign in to the TEST application as an organization owner or admin.
2. Open Organization → Members.
3. Invite an email address you can access and choose a role.
4. Confirm that the recipient receives the EventPilot invitation email.
5. Open the link. An existing user signs in; a new user chooses Create an account.
6. Use the exact email address that received the invitation. After successful sign-in or registration, EventPilot accepts the invitation and adds the account to the organization.
7. Confirm that the member appears in Members and, for a Judge role, in the Competition judge selector after refreshing that page.

Pending invitations can be resent. Resending rotates the secure token, invalidating the previous email link, and extends the expiry by seven days. Cancelling an invitation invalidates its link.

## Delivery and security notes

- Invitations expire after seven days.
- Invitation tokens are stored as SHA-256 hashes in D1; raw tokens are only included in the outbound email.
- The invitation can only be accepted by a signed-in account whose email matches the invited address.
- If sending fails, the new invitation is removed; a failed resend restores the previous token and expiry.
- The email link proves access to the invited mailbox. The existing EventPilot account flow does not separately require email verification.
- Resend may reject messages until the sender domain is verified and the API key is valid.
- Configure TEST first. Production email settings and production deployment require separate approval.
