import { Hono } from 'hono';
import { z } from 'zod';
import type { Bindings, Variables } from '../index';
import { effectiveSubscription, subscriptionAllowsAccess } from '../lib/billing';
import { sendOrganizationInvitationEmail } from '../lib/email';

const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().toLowerCase().min(3).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});
const inviteSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(['admin', 'event_manager', 'judge', 'member']),
});
const acceptInviteSchema = z.object({ token: z.string().min(32).max(256) });

export const organizationRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function getDb(c: { env: Bindings }) {
  if (!c.env.DB) throw new Error('D1 database binding is not configured.');
  return c.env.DB;
}

organizationRoutes.get('/', async (c) => {
  const result = await getDb(c).prepare(
    `SELECT o.id, o.name, o.slug, m.role, m.created_at AS joined_at
     FROM organization_members m
     INNER JOIN organizations o ON o.id = m.organization_id
     WHERE m.user_id = ? ORDER BY o.created_at DESC`,
  ).bind(c.get('user').id).all();
  return c.json({ organizations: result.results });
});

organizationRoutes.post('/', async (c) => {
  const parsed = createOrganizationSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);

  const db = getDb(c);
  const user = c.get('user');
  const id = crypto.randomUUID();
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const trialEndsAt = new Date(nowDate.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  try {
    await db.batch([
      db.prepare('INSERT INTO organizations (id, name, slug, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, parsed.data.name, parsed.data.slug, user.id, now, now),
      db.prepare('INSERT INTO organization_members (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), id, user.id, 'owner', now),
      db.prepare(`INSERT INTO organization_subscriptions
        (id, organization_id, plan_id, status, billing_cycle, trial_started_at, trial_ends_at, current_period_start, current_period_end, created_at, updated_at)
        VALUES (?, ?, 'plan_trial', 'trialing', 'monthly', ?, ?, ?, ?, ?, ?)`)
        .bind(crypto.randomUUID(), id, now, trialEndsAt, now, trialEndsAt, now, now),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) {
      return c.json({ error: { code: 'SLUG_TAKEN', message: 'That organization URL is already in use.' } }, 409);
    }
    throw error;
  }
  return c.json({ organization: { id, ...parsed.data, role: 'owner', createdAt: now, subscription: { plan: 'trial', status: 'trialing', trialEndsAt } } }, 201);
});

organizationRoutes.post('/:organizationId/invitations', async (c) => {
  const db = getDb(c);
  const user = c.get('user');
  const organizationId = c.req.param('organizationId');
  const membership = await db.prepare(
    'SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?',
  ).bind(organizationId, user.id).first<{ role: string }>();

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization owners and admins may invite members.' } }, 403);
  }

  const parsed = inviteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);
  const organization = await db.prepare('SELECT name FROM organizations WHERE id = ?')
    .bind(organizationId).first<{ name: string }>();
  if (!organization) return c.json({ error: { code: 'NOT_FOUND', message: 'Organization not found.' } }, 404);

  const normalizedEmail = parsed.data.email.toLowerCase();
  const existingMember = await db.prepare(`SELECT 1 AS found FROM organization_members m
    INNER JOIN user u ON u.id=m.user_id WHERE m.organization_id=? AND lower(u.email)=?`)
    .bind(organizationId, normalizedEmail).first<{ found: number }>();
  if (existingMember) {
    return c.json({ error: { code: 'ALREADY_MEMBER', message: 'This person is already a member of the organization.' } }, 409);
  }
  const pendingInvitation = await db.prepare(`SELECT id FROM organization_invitations
    WHERE organization_id=? AND lower(email)=? AND accepted_at IS NULL AND expires_at > ?`)
    .bind(organizationId, normalizedEmail, new Date().toISOString()).first<{ id: string }>();
  if (pendingInvitation) {
    return c.json({ error: { code: 'INVITATION_EXISTS', message: 'A pending invitation already exists for this email. Use the pending invitation actions instead.' } }, 409);
  }

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const invitationId = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const insertResult = await db.prepare(
    `INSERT INTO organization_invitations
     (id, organization_id, email, role, token_hash, invited_by, expires_at, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?
     WHERE EXISTS (
       SELECT 1 FROM organization_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id
       WHERE s.organization_id=? AND (p.max_members=-1 OR
         (SELECT COUNT(*) FROM organization_members WHERE organization_id=?) +
         (SELECT COUNT(*) FROM organization_invitations WHERE organization_id=? AND accepted_at IS NULL AND expires_at > ?) < p.max_members)
     )`,
  ).bind(invitationId, organizationId, normalizedEmail, parsed.data.role, tokenHash, user.id, expiresAt, now.toISOString(),
    organizationId, organizationId, organizationId, now.toISOString()).run();
  if (!insertResult.meta.changes) {
    return c.json({ error: { code: 'PLAN_LIMIT_REACHED', message: 'This organization has reached its member limit. Upgrade the subscription to invite more members.' } }, 403);
  }

  let emailSent = false;
  let emailError: string | undefined;
  try {
    await sendOrganizationInvitationEmail(c.env, {
      email: normalizedEmail, organizationName: organization.name,
      role: parsed.data.role, token, expiresAt,
    });
    emailSent = true;
  } catch (error) {
    // Keep the invitation active: the owner/admin can copy and share the secure link manually.
    emailError = error instanceof Error ? error.message : 'Email delivery is not configured.';
  }

  c.header('Cache-Control', 'no-store, private');
  return c.json({
    invitation: {
      id: invitationId, organization: organization.name,
      email: normalizedEmail, role: parsed.data.role, expiresAt, emailSent, token,
      ...(emailError ? { emailError } : {}),
    },
  }, 201);
});

organizationRoutes.post('/invitations/accept', async (c) => {
  const parsed = acceptInviteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);

  const db = getDb(c);
  const user = c.get('user');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parsed.data.token));
  const tokenHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const invitation = await db.prepare(
    `SELECT id, organization_id, email, role, expires_at, accepted_at
     FROM organization_invitations WHERE token_hash = ?`,
  ).bind(tokenHash).first<{ id: string; organization_id: string; email: string; role: string; expires_at: string; accepted_at: string | null }>();

  if (!invitation || invitation.accepted_at || new Date(invitation.expires_at).getTime() <= Date.now()) {
    return c.json({ error: { code: 'INVITATION_INVALID', message: 'This invitation is invalid, expired, or already used.' } }, 400);
  }
  if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
    return c.json({ error: { code: 'INVITATION_EMAIL_MISMATCH', message: 'Sign in using the email address that received the invitation.' } }, 403);
  }

  const subscription = await effectiveSubscription(db, invitation.organization_id);
  if (!subscriptionAllowsAccess(subscription)) {
    return c.json({ error: { code: 'SUBSCRIPTION_REQUIRED', message: 'This organization is not accepting new members while its subscription is inactive.' } }, 403);
  }

  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO organization_members (id, organization_id, user_id, role, created_at)
      SELECT ?, i.organization_id, ?, i.role, ?
      FROM organization_invitations i
      JOIN organization_subscriptions s ON s.organization_id=i.organization_id
      JOIN subscription_plans p ON p.id=s.plan_id
      WHERE i.id=? AND i.accepted_at IS NULL
        AND (p.max_members=-1 OR
          (SELECT COUNT(*) FROM organization_members WHERE organization_id=i.organization_id) +
          (SELECT COUNT(*) FROM organization_invitations WHERE organization_id=i.organization_id AND accepted_at IS NULL AND expires_at > ?) <= p.max_members)`)
      .bind(crypto.randomUUID(), user.id, now, invitation.id, now),
    db.prepare(`UPDATE organization_invitations SET accepted_at=?
      WHERE id=? AND accepted_at IS NULL
        AND EXISTS (SELECT 1 FROM organization_members WHERE organization_id=? AND user_id=?)`)
      .bind(now, invitation.id, invitation.organization_id, user.id),
  ]);
  const accepted = await db.prepare('SELECT accepted_at FROM organization_invitations WHERE id=?')
    .bind(invitation.id).first<{ accepted_at: string | null }>();
  const memberAfter = await db.prepare('SELECT id FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(invitation.organization_id, user.id).first<{ id: string }>();
  if (!memberAfter) {
    return c.json({ error: { code: 'PLAN_LIMIT_REACHED', message: 'The organization has reached its member limit. Ask an organization owner to upgrade the subscription.' } }, 403);
  }
  if (!accepted?.accepted_at) {
    return c.json({ error: { code: 'INVITATION_INVALID', message: 'This invitation has already been used.' } }, 409);
  }
  return c.json({ accepted: true, organizationId: invitation.organization_id, role: invitation.role });
});


organizationRoutes.get('/:organizationId/members', async (c) => {
  const db = getDb(c);
  const organizationId = c.req.param('organizationId');
  const user = c.get('user');
  const actor = await db.prepare('SELECT role FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(organizationId, user.id).first<{ role: string }>();
  if (!actor || !['owner', 'admin'].includes(actor.role)) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization owners and admins may manage members.' } }, 403);
  }
  const result = await db.prepare(`SELECT m.id, m.user_id AS userId, u.name, u.email, m.role, m.created_at AS joinedAt
    FROM organization_members m INNER JOIN user u ON u.id=m.user_id
    WHERE m.organization_id=? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.name`)
    .bind(organizationId).all();
  return c.json({ members: result.results });
});

organizationRoutes.get('/:organizationId/invitations', async (c) => {
  const db = getDb(c);
  const organizationId = c.req.param('organizationId');
  const user = c.get('user');
  const actor = await db.prepare('SELECT role FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(organizationId, user.id).first<{ role: string }>();
  if (!actor || !['owner', 'admin'].includes(actor.role)) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization owners and admins may manage invitations.' } }, 403);
  }
  const result = await db.prepare(`SELECT i.id, i.email, i.role, i.expires_at AS expiresAt, i.created_at AS createdAt,
      u.name AS invitedBy
    FROM organization_invitations i INNER JOIN user u ON u.id=i.invited_by
    WHERE i.organization_id=? AND i.accepted_at IS NULL AND i.expires_at > ?
    ORDER BY i.created_at DESC`)
    .bind(organizationId, new Date().toISOString()).all();
  return c.json({ invitations: result.results });
});

organizationRoutes.delete('/:organizationId/members/:memberId', async (c) => {
  const db = getDb(c);
  const organizationId = c.req.param('organizationId');
  const memberId = c.req.param('memberId');
  const user = c.get('user');
  const actor = await db.prepare('SELECT role FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(organizationId, user.id).first<{ role: string }>();
  if (!actor || !['owner', 'admin'].includes(actor.role)) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization owners and admins may remove members.' } }, 403);
  }
  const target = await db.prepare('SELECT id, user_id AS userId, role FROM organization_members WHERE organization_id=? AND id=?')
    .bind(organizationId, memberId).first<{ id: string; userId: string; role: string }>();
  if (!target) return c.json({ error: { code: 'NOT_FOUND', message: 'Organization member not found.' } }, 404);
  if (target.role === 'owner' || target.userId === user.id) {
    return c.json({ error: { code: 'OWNER_PROTECTED', message: 'The organization owner and your own membership cannot be removed here.' } }, 403);
  }
  if (actor.role === 'admin' && target.role === 'admin') {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Admins cannot remove another administrator.' } }, 403);
  }
  await db.prepare('DELETE FROM organization_members WHERE organization_id=? AND id=?').bind(organizationId, memberId).run();
  return c.json({ removed: true });
});

organizationRoutes.post('/:organizationId/invitations/:invitationId/resend', async (c) => {
  const db = getDb(c);
  const organizationId = c.req.param('organizationId');
  const invitationId = c.req.param('invitationId');
  const user = c.get('user');
  const actor = await db.prepare('SELECT role FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(organizationId, user.id).first<{ role: string }>();
  if (!actor || !['owner', 'admin'].includes(actor.role)) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization owners and admins may resend invitations.' } }, 403);
  }
  const invitation = await db.prepare(`SELECT i.email, i.role, i.token_hash AS tokenHash, i.expires_at AS expiresAt, o.name AS organizationName
    FROM organization_invitations i INNER JOIN organizations o ON o.id=i.organization_id
    WHERE i.organization_id=? AND i.id=? AND i.accepted_at IS NULL`)
    .bind(organizationId, invitationId)
    .first<{ email: string; role: string; tokenHash: string; expiresAt: string; organizationName: string }>();
  if (!invitation) return c.json({ error: { code: 'NOT_FOUND', message: 'Pending invitation not found.' } }, 404);

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const rotated = await db.prepare('UPDATE organization_invitations SET token_hash=?, expires_at=?, created_at=? WHERE organization_id=? AND id=? AND accepted_at IS NULL')
    .bind(tokenHash, expiresAt, new Date().toISOString(), organizationId, invitationId).run();
  if (!rotated.meta.changes) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Pending invitation not found or already accepted.' } }, 404);
  }

  let emailSent = false;
  let emailError: string | undefined;
  try {
    await sendOrganizationInvitationEmail(c.env, {
      email: invitation.email, organizationName: invitation.organizationName,
      role: invitation.role, token, expiresAt,
    });
    emailSent = true;
  } catch (error) {
    // The new token remains valid and is returned once so it can be shared manually.
    emailError = error instanceof Error ? error.message : 'Email delivery is not configured.';
  }
  c.header('Cache-Control', 'no-store, private');
  return c.json({ resent: emailSent, emailSent, expiresAt, token, ...(emailError ? { emailError } : {}) });
});

organizationRoutes.delete('/:organizationId/invitations/:invitationId', async (c) => {
  const db = getDb(c);
  const organizationId = c.req.param('organizationId');
  const invitationId = c.req.param('invitationId');
  const user = c.get('user');
  const actor = await db.prepare('SELECT role FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(organizationId, user.id).first<{ role: string }>();
  if (!actor || !['owner', 'admin'].includes(actor.role)) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization owners and admins may cancel invitations.' } }, 403);
  }
  const result = await db.prepare('DELETE FROM organization_invitations WHERE organization_id=? AND id=? AND accepted_at IS NULL')
    .bind(organizationId, invitationId).run();
  if (!result.meta.changes) return c.json({ error: { code: 'NOT_FOUND', message: 'Pending invitation not found.' } }, 404);
  return c.json({ cancelled: true });
});
