# EventPilot invitation email setup (TEST)

EventPilot supports both automatic invitation email through Resend and manual secure invitation links. Resend is optional: owners/admins can create an invitation and copy its link even when no email provider is configured. No email provider key is stored in source control.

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

1. Sign in to the TEST application as an organization owner or admin and open Organization → Members.
2. Create an invitation. If email is configured, EventPilot sends it automatically. If email is unavailable, the invitation remains active and the UI provides a **Copy link** action.
3. Share the link only with the invited person. The link contains a one-time secret and expires after seven days. Creating a new link invalidates the previous link.
4. The recipient opens the link. An existing user signs in; a new user chooses Create an account.
5. The recipient must use the exact email address invited. After sign-in or registration, EventPilot accepts the invitation and adds the account to the organization.
6. Confirm that the member appears in Members and, for a Judge role, in the Competition judge selector after refreshing that page.

Pending invitations can be renewed to generate a new secure link and attempt email delivery again. Resending rotates the token, invalidating the previous link, and extends the expiry by seven days. Cancelling an invitation invalidates its link.

## 4. Resend email provider setup (optional)



The steps above configure automatic email delivery only. Manual invitation links continue to work without Resend.

## Delivery and security notes

- Invitations expire after seven days.
- Invitation tokens are stored as SHA-256 hashes in D1; raw tokens are only included in the outbound email.
- The invitation can only be accepted by a signed-in account whose email matches the invited address.
- If sending fails, the new invitation is removed; a failed resend restores the previous token and expiry.
- The email link proves access to the invited mailbox. The existing EventPilot account flow does not separately require email verification.
- Resend may reject messages until the sender domain is verified and the API key is valid.
- Configure TEST first. Production email settings and production deployment require separate approval.
