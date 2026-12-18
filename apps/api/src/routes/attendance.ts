import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Bindings, Variables } from '../index';
import { effectiveSubscription, subscriptionAllowsAccess } from '../lib/billing';

export const attendanceRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
type AttendanceContext = Context<{ Bindings: Bindings; Variables: Variables }>;

function database(c: AttendanceContext) {
  if (!c.env.DB) throw new Error('D1 database binding is not configured.');
  return c.env.DB;
}
async function membership(c: AttendanceContext, organizationId: string) {
  return database(c).prepare(
    'SELECT role FROM organization_members WHERE organization_id=? AND user_id=?',
  ).bind(organizationId, c.get('user').id).first<{ role: string }>();
}
function canManage(role: string) {
  return ['owner', 'admin', 'event_manager'].includes(role);
}
const checkInSchema = z.object({
  reference: z.string().trim().min(16).max(80),
});

async function hashReference(reference: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reference));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

attendanceRoutes.get('/organizations/:organizationId/events/:eventId/attendance', async (c) => {
  const organizationId = c.req.param('organizationId');
  const eventId = c.req.param('eventId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot view attendance records.' } }, 403);

  const event = await database(c).prepare(
    'SELECT id, title FROM events WHERE id=? AND organization_id=?',
  ).bind(eventId, organizationId).first<{ id: string; title: string }>();
  if (!event) return c.json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found.' } }, 404);

  const rows = await database(c).prepare(`SELECT a.id, a.checked_in_at, u.name AS checked_in_by_name,
      r.id AS registration_id, r.full_name, r.email, r.category, r.team_name
    FROM event_attendance a
    INNER JOIN event_registrations r ON r.id=a.registration_id
    LEFT JOIN user u ON u.id=a.checked_in_by
    WHERE a.organization_id=? AND a.event_id=?
    ORDER BY a.checked_in_at DESC`).bind(organizationId, eventId).all<Record<string, unknown>>();
  const totals = await database(c).prepare(`SELECT
      COUNT(*) AS checked_in,
      (SELECT COUNT(*) FROM event_registrations WHERE event_id=? AND status='confirmed') AS confirmed
    FROM event_attendance WHERE organization_id=? AND event_id=?`)
    .bind(eventId, organizationId, eventId).first<{ checked_in: number; confirmed: number }>();

  return c.json({
    event,
    summary: { checkedIn: Number(totals?.checked_in ?? 0), confirmed: Number(totals?.confirmed ?? 0) },
    attendance: rows.results.map((row) => ({
      id: row.id, registrationId: row.registration_id, fullName: row.full_name,
      email: row.email, category: row.category, teamName: row.team_name,
      checkedInAt: row.checked_in_at, checkedInBy: row.checked_in_by_name,
    })),
  });
});

attendanceRoutes.post('/organizations/:organizationId/events/:eventId/attendance/check-in', async (c) => {
  const organizationId = c.req.param('organizationId');
  const eventId = c.req.param('eventId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot check in participants.' } }, 403);

  const parsed = checkInSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a valid participant ticket.' } }, 400);
  const referenceHash = await hashReference(parsed.data.reference);
  const registration = await database(c).prepare(`SELECT r.id, r.full_name, r.status, e.title AS event_title
    FROM event_registrations r INNER JOIN events e ON e.id=r.event_id
    WHERE r.reference_hash=? AND r.event_id=? AND e.organization_id=? AND e.id=?`)
    .bind(referenceHash, eventId, organizationId, eventId)
    .first<{ id: string; full_name: string; status: string; event_title: string }>();
  if (!registration) return c.json({ error: { code: 'INVALID_TICKET', message: 'This ticket is not valid for the selected event.' } }, 404);
  if (registration.status !== 'confirmed') {
    return c.json({ error: { code: 'REGISTRATION_NOT_CONFIRMED', message: 'Only confirmed participants can be checked in.' } }, 409);
  }

  const now = new Date().toISOString();
  const inserted = await database(c).prepare(`INSERT INTO event_attendance
    (id, organization_id, event_id, registration_id, checked_in_by, checked_in_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(registration_id) DO NOTHING`)
    .bind(crypto.randomUUID(), organizationId, eventId, registration.id, c.get('user').id, now).run();

  if (!inserted.meta.changes) {
    const existing = await database(c).prepare(
      'SELECT checked_in_at FROM event_attendance WHERE organization_id=? AND event_id=? AND registration_id=?',
    ).bind(organizationId, eventId, registration.id).first<{ checked_in_at: string }>();
    return c.json({
      error: { code: 'ALREADY_CHECKED_IN', message: 'This participant has already been checked in.' },
      attendance: { fullName: registration.full_name, checkedInAt: existing?.checked_in_at ?? null },
    }, 409);
  }

  return c.json({
    checkedIn: true,
    attendance: { fullName: registration.full_name, eventTitle: registration.event_title, checkedInAt: now },
  }, 201);
});

export { hashReference };


export const publicAttendanceRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

publicAttendanceRoutes.get('/:slug/ticket/:reference', async (c) => {
  const reference = z.string().trim().min(16).max(80).safeParse(c.req.param('reference'));
  if (!reference.success) return c.json({ error: { code: 'TICKET_NOT_FOUND', message: 'Ticket not found.' } }, 404);
  const referenceHash = await hashReference(reference.data);
  const registration = await database(c).prepare(`SELECT r.id, r.full_name, r.status, r.registered_at,
      e.id AS event_id, e.title AS event_title, e.slug, e.organization_id, e.starts_at, e.ends_at, e.venue
    FROM event_registrations r INNER JOIN events e ON e.id=r.event_id
    WHERE e.slug=? AND e.status='published' AND r.reference_hash=?`)
    .bind(c.req.param('slug'), referenceHash)
    .first<Record<string, unknown>>();
  if (!registration) return c.json({ error: { code: 'TICKET_NOT_FOUND', message: 'Ticket not found.' } }, 404);
  const subscription = await effectiveSubscription(database(c), String(registration.organization_id));
  if (!subscriptionAllowsAccess(subscription)) return c.json({ error: { code: 'TICKET_NOT_FOUND', message: 'Ticket not found.' } }, 404);
  if (registration.status !== 'confirmed') {
    return c.json({ error: { code: 'TICKET_NOT_CONFIRMED', message: 'Your registration must be confirmed before a ticket is available.' } }, 409);
  }
  const checkedIn = await database(c).prepare(
    'SELECT checked_in_at FROM event_attendance WHERE registration_id=?',
  ).bind(registration.id).first<{ checked_in_at: string }>();
  return c.json({
    ticket: {
      participantName: registration.full_name,
      eventTitle: registration.event_title,
      eventStartsAt: registration.starts_at,
      eventEndsAt: registration.ends_at,
      venue: registration.venue,
      status: checkedIn ? 'checked_in' : 'confirmed',
      checkedInAt: checkedIn?.checked_in_at ?? null,
      // The reference is a high-entropy bearer credential. It is returned only
      // after confirmation; QR contents contain no participant personal data.
      qrPayload: JSON.stringify({ v: 1, type: 'eventpilot-checkin', reference: reference.data }),
    },
  });
});
