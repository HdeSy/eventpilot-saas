import { Hono } from 'hono';
import { z } from 'zod';
import type { Bindings, Variables } from '../index';
import { effectiveSubscription, subscriptionAllowsAccess } from '../lib/billing';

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

  const subscription = await effectiveSubscription(db, organizationId);
  const memberLimit = Number(subscription?.max_members ?? 3);
  const memberCount = await db.prepare('SELECT COUNT(*) AS total FROM organization_members WHERE organization_id=?')
    .bind(organizationId).first<{ total: number }>();
  const pendingCount = await db.prepare(`SELECT COUNT(*) AS total FROM organization_invitations
    WHERE organization_id=? AND accepted_at IS NULL AND expires_at > ?`)
    .bind(organizationId, new Date().toISOString()).first<{ total: number }>();
  if (memberLimit !== -1 && Number(memberCount?.total ?? 0) + Number(pendingCount?.total ?? 0) >= memberLimit) {
    return c.json({ error: { code: 'PLAN_LIMIT_REACHED', message: 'This organization has reached its member limit. Upgrade the subscription to invite more members.' } }, 403);
  }

  const parsed = inviteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);
  const organization = await db.prepare('SELECT name FROM organizations WHERE id = ?')
    .bind(organizationId).first<{ name: string }>();
  if (!organization) return c.json({ error: { code: 'NOT_FOUND', message: 'Organization not found.' } }, 404);

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const invitationId = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  await db.prepare(
    `INSERT INTO organization_invitations
     (id, organization_id, email, role, token_hash, invited_by, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(invitationId, organizationId, parsed.data.email.toLowerCase(), parsed.data.role, tokenHash, user.id, expiresAt, now.toISOString()).run();

  return c.json({
    invitation: {
      id: invitationId, organization: organization.name,
      email: parsed.data.email.toLowerCase(), role: parsed.data.role, expiresAt, token,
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

  const existingMember = await db.prepare('SELECT id FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(invitation.organization_id, user.id).first<{ id: string }>();
  if (!existingMember) {
    const subscription = await effectiveSubscription(db, invitation.organization_id);
    const memberLimit = Number(subscription?.max_members ?? 3);
    const memberCount = await db.prepare('SELECT COUNT(*) AS total FROM organization_members WHERE organization_id=?')
      .bind(invitation.organization_id).first<{ total: number }>();
    if (memberLimit !== -1 && Number(memberCount?.total ?? 0) >= memberLimit) {
      return c.json({ error: { code: 'PLAN_LIMIT_REACHED', message: 'The organization has reached its member limit. Ask an organization admin to upgrade the subscription.' } }, 403);
    }
  }

  const now = new Date().toISOString();
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO organization_members (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), invitation.organization_id, user.id, invitation.role, now),
    db.prepare('UPDATE organization_invitations SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL')
      .bind(now, invitation.id),
  ]);
  return c.json({ accepted: true, organizationId: invitation.organization_id, role: invitation.role });
});
