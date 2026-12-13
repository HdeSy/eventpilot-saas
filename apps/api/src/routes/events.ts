import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Bindings, Variables } from '../index';
import { effectiveSubscription, subscriptionAllowsAccess } from '../lib/billing';

const eventTypes = ['seminar', 'conference', 'academic', 'sports', 'competition', 'training', 'government', 'cultural', 'organizational', 'other'] as const;
const eventFields = z.object({
  title: z.string().trim().min(3).max(160),
  slug: z.string().trim().toLowerCase().min(3).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  description: z.string().trim().max(10000).default(''),
  eventType: z.enum(eventTypes),
  venue: z.string().trim().max(250).default(''),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  registrationOpensAt: z.string().datetime().nullable().optional(),
  registrationClosesAt: z.string().datetime().nullable().optional(),
  capacity: z.number().int().positive().nullable().optional(),
  status: z.enum(['draft', 'published', 'cancelled', 'completed']).default('draft'),
});

const createEventSchema = eventFields
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), {
    path: ['endsAt'],
    message: 'Event end must be after its start.',
  })
  .refine(
    (v) => !v.registrationOpensAt || !v.registrationClosesAt || Date.parse(v.registrationClosesAt) > Date.parse(v.registrationOpensAt),
    {
      path: ['registrationClosesAt'],
      message: 'Registration closing must be after opening.',
    },
  );

const updateEventSchema = eventFields.partial().refine(
  (v) => Object.keys(v).length > 0,
  'At least one field is required.',
);
const registrationSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254),
  contactNumber: z.string().trim().max(40).default(''),
  affiliation: z.string().trim().max(160).default(''),
  category: z.string().trim().max(100).default(''),
  teamName: z.string().trim().max(160).default(''),
});
const referenceSchema = z.string().trim().min(16).max(80);

export const eventRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
export const publicEventRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

type EventContext = Context<{ Bindings: Bindings; Variables: Variables }>;

function db(c: EventContext) {
  if (!c.env.DB) throw new Error('D1 database binding is not configured.');
  return c.env.DB;
}
function canManage(role: string) {
  return ['owner', 'admin', 'event_manager'].includes(role);
}
async function membership(c: EventContext, organizationId: string) {
  return db(c).prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?')
    .bind(organizationId, c.get('user').id).first<{ role: string }>();
}
async function publicEventSubscriptionIsActive(c: EventContext, organizationId: string) {
  const subscription = await effectiveSubscription(db(c), organizationId);
  return subscriptionAllowsAccess(subscription);
}
function toEvent(row: Record<string, unknown>) {
  return {
    id: row.id, organizationId: row.organization_id, title: row.title, slug: row.slug,
    description: row.description, eventType: row.event_type, venue: row.venue,
    startsAt: row.starts_at, endsAt: row.ends_at, registrationOpensAt: row.registration_opens_at,
    registrationClosesAt: row.registration_closes_at, capacity: row.capacity, status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}
const eventSelect = `SELECT id, organization_id, title, slug, description, event_type, venue,
  starts_at, ends_at, registration_opens_at, registration_closes_at, capacity, status, created_at, updated_at
  FROM events`;

eventRoutes.get('/organizations/:organizationId/events', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  const rawLimit = Number(c.req.query('limit') ?? 25);
  const rawOffset = Number(c.req.query('offset') ?? 0);
  if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || !Number.isSafeInteger(rawOffset) || rawOffset < 0 || rawOffset > 100000) {
    return c.json({ error: { code: 'INVALID_PAGINATION', message: 'Limit must be a positive integer and offset must be between 0 and 100000.' } }, 400);
  }
  const limit = Math.min(rawLimit, 100);
  const offset = rawOffset;
  const [result, count] = await Promise.all([
    db(c).prepare(`${eventSelect} WHERE organization_id = ? ORDER BY starts_at DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(organizationId, limit, offset).all<Record<string, unknown>>(),
    db(c).prepare('SELECT COUNT(*) AS total FROM events WHERE organization_id = ?')
      .bind(organizationId).first<{ total: number }>(),
  ]);
  const total = Number(count?.total ?? 0);
  return c.json({
    events: result.results.map(toEvent),
    pagination: { limit, offset, total, hasMore: offset + result.results.length < total },
  });
});

eventRoutes.get('/organizations/:organizationId/participants', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot view participant personal information in this organization.' } }, 403);
  const rawLimit = Number(c.req.query('limit') ?? 100);
  const rawOffset = Number(c.req.query('offset') ?? 0);
  if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || !Number.isSafeInteger(rawOffset) || rawOffset < 0) {
    return c.json({ error: { code: 'INVALID_PAGINATION', message: 'Invalid participant pagination.' } }, 400);
  }
  const limit = Math.min(rawLimit, 200);
  const status = c.req.query('status');
  const eventId = c.req.query('eventId');
  const conditions = ['e.organization_id = ?'];
  const values: (string | number)[] = [organizationId];
  if (status && ['pending', 'confirmed', 'rejected', 'waitlisted'].includes(status)) {
    conditions.push('r.status = ?'); values.push(status);
  }
  if (eventId) { conditions.push('e.id = ?'); values.push(eventId); }
  const where = conditions.join(' AND ');
  const [result, count] = await Promise.all([
    db(c).prepare(`SELECT r.id, r.full_name, r.email, r.contact_number, r.affiliation, r.category,
      r.team_name, r.status, r.registered_at, e.id AS event_id, e.title AS event_title
      FROM event_registrations r INNER JOIN events e ON e.id = r.event_id
      WHERE ${where} ORDER BY r.registered_at DESC, r.id DESC LIMIT ? OFFSET ?`)
      .bind(...values, limit, rawOffset).all<Record<string, unknown>>(),
    db(c).prepare(`SELECT COUNT(*) AS total FROM event_registrations r
      INNER JOIN events e ON e.id = r.event_id WHERE ${where}`)
      .bind(...values).first<{ total: number }>(),
  ]);
  return c.json({
    participants: result.results.map((r) => ({
      id: r.id, fullName: r.full_name, email: r.email, contactNumber: r.contact_number,
      affiliation: r.affiliation, category: r.category, teamName: r.team_name,
      status: r.status, registeredAt: r.registered_at, eventId: r.event_id, eventTitle: r.event_title,
    })),
    pagination: { limit, offset: rawOffset, total: Number(count?.total ?? 0) },
  });
});

const participantStatusSchema = z.object({ status: z.enum(['confirmed', 'rejected', 'waitlisted']) });

eventRoutes.patch('/organizations/:organizationId/participants/:registrationId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage participants in this organization.' } }, 403);
  const parsed = participantStatusSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Choose a valid participant status.' } }, 400);
  const result = await db(c).prepare(`UPDATE event_registrations SET status = ?
    WHERE id = ? AND event_id IN (SELECT id FROM events WHERE organization_id = ?)`)
    .bind(parsed.data.status, c.req.param('registrationId'), organizationId).run();
  if (!result.meta.changes) return c.json({ error: { code: 'PARTICIPANT_NOT_FOUND', message: 'Participant not found.' } }, 404);
  return c.json({ updated: true, status: parsed.data.status });
});

eventRoutes.post('/organizations/:organizationId/events', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage events in this organization.' } }, 403);
  const parsed = createEventSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);
  const v = parsed.data;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await db(c).prepare(`INSERT INTO events
      (id, organization_id, title, slug, description, event_type, venue, starts_at, ends_at,
       registration_opens_at, registration_closes_at, capacity, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, organizationId, v.title, v.slug, v.description, v.eventType, v.venue, v.startsAt, v.endsAt,
        v.registrationOpensAt ?? null, v.registrationClosesAt ?? null, v.capacity ?? null, v.status, c.get('user').id, now, now).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'EVENT_SLUG_TAKEN', message: 'This public event URL is already in use.' } }, 409);
    throw error;
  }
  return c.json({ event: { id, organizationId, ...v, createdAt: now, updatedAt: now } }, 201);
});

eventRoutes.get('/organizations/:organizationId/events/:eventId', async (c) => {
  const organizationId = c.req.param('organizationId');
  if (!await membership(c, organizationId)) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  const row = await db(c).prepare(`${eventSelect} WHERE organization_id = ? AND id = ?`)
    .bind(organizationId, c.req.param('eventId')).first<Record<string, unknown>>();
  if (!row) return c.json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found.' } }, 404);
  return c.json({ event: toEvent(row) });
});

eventRoutes.patch('/organizations/:organizationId/events/:eventId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage events in this organization.' } }, 403);
  const parsed = updateEventSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);
  const existing = await db(c).prepare(`${eventSelect} WHERE organization_id = ? AND id = ?`)
    .bind(organizationId, c.req.param('eventId')).first<Record<string, unknown>>();
  if (!existing) return c.json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found.' } }, 404);
  const current = {
    title: existing.title as string, slug: existing.slug as string, description: existing.description as string,
    eventType: existing.event_type as typeof eventTypes[number], venue: existing.venue as string,
    startsAt: existing.starts_at as string, endsAt: existing.ends_at as string,
    registrationOpensAt: existing.registration_opens_at as string | null,
    registrationClosesAt: existing.registration_closes_at as string | null,
    capacity: existing.capacity as number | null, status: existing.status as 'draft' | 'published' | 'cancelled' | 'completed',
  };
  const merged = { ...current, ...parsed.data };
  const checked = createEventSchema.safeParse(merged);
  if (!checked.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: checked.error.flatten() } }, 400);
  const v = checked.data;
  const now = new Date().toISOString();
  try {
    await db(c).prepare(`UPDATE events SET title=?, slug=?, description=?, event_type=?, venue=?, starts_at=?, ends_at=?,
      registration_opens_at=?, registration_closes_at=?, capacity=?, status=?, updated_at=?
      WHERE organization_id=? AND id=?`)
      .bind(v.title, v.slug, v.description, v.eventType, v.venue, v.startsAt, v.endsAt,
        v.registrationOpensAt ?? null, v.registrationClosesAt ?? null, v.capacity ?? null, v.status, now,
        organizationId, c.req.param('eventId')).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'EVENT_SLUG_TAKEN', message: 'This event URL is already used in the organization.' } }, 409);
    throw error;
  }
  return c.json({ event: { id: existing.id, organizationId, ...v, createdAt: existing.created_at, updatedAt: now } });
});

eventRoutes.delete('/organizations/:organizationId/events/:eventId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage events in this organization.' } }, 403);
  const result = await db(c).prepare('DELETE FROM events WHERE organization_id = ? AND id = ?')
    .bind(organizationId, c.req.param('eventId')).run();
  if (!result.meta.changes) return c.json({ error: { code: 'EVENT_NOT_FOUND', message: 'Event not found.' } }, 404);
  return c.json({ deleted: true });
});

publicEventRoutes.get('/:slug', async (c) => {
  const now = new Date().toISOString();
  const row = await db(c).prepare(`${eventSelect}
    WHERE slug = ? AND status = 'published' AND (registration_opens_at IS NULL OR registration_opens_at <= ?)
    AND (registration_closes_at IS NULL OR registration_closes_at > ?)`)
    .bind(c.req.param('slug'), now, now).first<Record<string, unknown>>();
  if (!row || !await publicEventSubscriptionIsActive(c, String(row.organization_id))) return c.json({ error: { code: 'EVENT_UNAVAILABLE', message: 'This event is not available for registration.' } }, 404);
  const count = await db(c).prepare("SELECT COUNT(*) AS total FROM event_registrations WHERE event_id = ? AND status IN ('pending','confirmed')")
    .bind(row.id).first<{ total: number }>();
  const remaining = row.capacity === null ? null : Math.max(0, Number(row.capacity) - Number(count?.total ?? 0));
  return c.json({ event: { ...toEvent(row), remainingSlots: remaining, registrationOpen: remaining === null || remaining > 0 } });
});

publicEventRoutes.post('/:slug/register', async (c) => {
  const now = new Date().toISOString();
  const row = await db(c).prepare(`${eventSelect}
    WHERE slug = ? AND status = 'published' AND (registration_opens_at IS NULL OR registration_opens_at <= ?)
    AND (registration_closes_at IS NULL OR registration_closes_at > ?)`)
    .bind(c.req.param('slug'), now, now).first<Record<string, unknown>>();
  if (!row || !await publicEventSubscriptionIsActive(c, String(row.organization_id))) return c.json({ error: { code: 'EVENT_UNAVAILABLE', message: 'Registration is not open.' } }, 404);
  const parsed = registrationSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);
  const email = parsed.data.email.toLowerCase();
  const subscription = await effectiveSubscription(db(c), String(row.organization_id));
  const registrationLimit = Number(subscription?.registrations_per_month ?? 100);
  const month = now.slice(0, 7);
  const reference = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reference));
  const referenceHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const id = crypto.randomUUID();

  try {
    // Enforce the event capacity and organization monthly plan limit inside the
    // INSERT statement. SQLite serializes writes, preventing concurrent requests
    // from both passing a separate COUNT check and oversubscribing the event.
    const inserted = await db(c).prepare(`INSERT INTO event_registrations
      (id, event_id, full_name, email, contact_number, affiliation, category, team_name, reference_hash, status, registered_at)
      SELECT ?, e.id, ?, ?, ?, ?, ?, ?, ?, 'pending', ?
      FROM events e
      WHERE e.id = ? AND e.status = 'published'
        AND (e.registration_opens_at IS NULL OR e.registration_opens_at <= ?)
        AND (e.registration_closes_at IS NULL OR e.registration_closes_at > ?)
        AND (e.capacity IS NULL OR
          (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id = e.id AND r.status IN ('pending','confirmed')) < e.capacity)
        AND (? = -1 OR
          (SELECT COUNT(*) FROM event_registrations r
           INNER JOIN events e2 ON e2.id = r.event_id
           WHERE e2.organization_id = e.organization_id
             AND substr(r.registered_at, 1, 7) = ?) < ?)`)
      .bind(
        id, parsed.data.fullName, email, parsed.data.contactNumber, parsed.data.affiliation,
        parsed.data.category, parsed.data.teamName, referenceHash, now,
        row.id, now, now, registrationLimit, month, registrationLimit,
      ).run();

    if (!inserted.meta.changes) {
      const current = await db(c).prepare(`SELECT e.capacity,
        (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id=e.id AND r.status IN ('pending','confirmed')) AS event_count,
        (SELECT COUNT(*) FROM event_registrations r
         INNER JOIN events e2 ON e2.id=r.event_id
         WHERE e2.organization_id=e.organization_id AND substr(r.registered_at,1,7)=?) AS month_count,
        e.status, e.registration_opens_at, e.registration_closes_at
        FROM events e WHERE e.id=?`)
        .bind(month, row.id).first<Record<string, unknown>>();
      if (current && registrationLimit !== -1 && Number(current.month_count ?? 0) >= registrationLimit) {
        return c.json({ error: { code: 'PLAN_LIMIT_REACHED', message: 'This organization has reached its monthly registration limit. Upgrade the subscription to accept more registrations.' } }, 403);
      }
      if (current && current.capacity !== null && Number(current.event_count ?? 0) >= Number(current.capacity)) {
        return c.json({ error: { code: 'EVENT_FULL', message: 'Registration capacity has been reached.' } }, 409);
      }
      return c.json({ error: { code: 'EVENT_UNAVAILABLE', message: 'Registration is not open.' } }, 404);
    }

    await db(c).prepare(`INSERT INTO usage_counters (id, organization_id, metric, period_key, quantity, updated_at)
      VALUES (?, ?, 'registrations', ?, 1, ?)
      ON CONFLICT(organization_id, metric, period_key)
      DO UPDATE SET quantity = usage_counters.quantity + 1, updated_at = excluded.updated_at`)
      .bind(crypto.randomUUID(), row.organization_id, month, now).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'ALREADY_REGISTERED', message: 'This email is already registered for the event.' } }, 409);
    throw error;
  }
  return c.json({ registration: { id, reference, eventTitle: row.title, status: 'pending', registeredAt: now } }, 201);
});

publicEventRoutes.get('/:slug/registration/:reference', async (c) => {
  const reference = referenceSchema.safeParse(c.req.param('reference'));
  if (!reference.success) return c.json({ error: { code: 'REGISTRATION_NOT_FOUND', message: 'Registration not found.' } }, 404);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reference.data));
  const referenceHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const result = await db(c).prepare(`SELECT r.full_name, r.email, r.affiliation, r.category, r.team_name, r.status, r.registered_at,
      e.title AS event_title, e.organization_id
    FROM event_registrations r INNER JOIN events e ON e.id = r.event_id
    WHERE e.slug = ? AND e.status = 'published' AND r.reference_hash = ?`)
    .bind(c.req.param('slug'), referenceHash).first<Record<string, unknown>>();
  if (!result || !await publicEventSubscriptionIsActive(c, String(result.organization_id))) return c.json({ error: { code: 'REGISTRATION_NOT_FOUND', message: 'Registration not found.' } }, 404);
  return c.json({ registration: {
    fullName: result.full_name, email: result.email, affiliation: result.affiliation,
    category: result.category, teamName: result.team_name, status: result.status,
    registeredAt: result.registered_at, eventTitle: result.event_title,
  } });
});
