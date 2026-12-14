import type { Bindings } from '../index';

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  };
  return value.replace(/[&<>"']/g, (character) => entities[character] ?? character);
}

export async function sendOrganizationInvitationEmail(
  env: Bindings,
  input: { email: string; organizationName: string; role: string; token: string; expiresAt: string },
): Promise<void> {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL || !env.APP_ORIGIN) {
    throw new Error('Invitation email is not configured. Ask the administrator to configure Resend and the sending domain.');
  }

  const invitationUrl = new URL('/', env.APP_ORIGIN);
  invitationUrl.searchParams.set('invite', input.token);
  const roleLabel = input.role.replace(/_/g, ' ');
  const expiry = new Date(input.expiresAt).toLocaleString('en-PH', {
    dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Manila',
  });
  const organization = escapeHtml(input.organizationName);
  const role = escapeHtml(roleLabel);
  const link = escapeHtml(invitationUrl.toString());
  const safeExpiry = escapeHtml(expiry);

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL,
      to: [input.email],
      subject: `You're invited to join ${input.organizationName} on EventPilot`,
      html: `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#172033;line-height:1.6"><main style="max-width:560px;margin:32px auto;padding:28px;border:1px solid #e5e7eb;border-radius:12px"><p style="font-weight:700;color:#2563eb">EVENTPILOT</p><h1 style="font-size:24px">You're invited!</h1><p>You have been invited to join <strong>${organization}</strong> as <strong>${role}</strong>.</p><p>Create your EventPilot account if you don't have one, or sign in with this invited email address to accept the invitation.</p><p style="margin:28px 0"><a href="${link}" style="background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:700">Accept invitation</a></p><p>This secure invitation link expires on <strong>${safeExpiry}</strong> and can only be accepted using the invited email address.</p><p style="font-size:13px;color:#64748b">If you were not expecting this invitation, you can ignore this email.</p></main></body></html>`,
      text: `You have been invited to join ${input.organizationName} on EventPilot as ${roleLabel}. Create an account or sign in using this email address, then accept the invitation here: ${invitationUrl.toString()} . This link expires on ${expiry}. If you were not expecting this invitation, ignore this email.`,
    }),
  });

  if (!response.ok) {
    const details = await response.text().catch(() => '');
    console.error(JSON.stringify({ event: 'invitation_email_failed', status: response.status, details: details.slice(0, 500) }));
    throw new Error('EventPilot could not send the invitation email. Check the Resend API key, verified sender domain, and recipient address.');
  }
}
