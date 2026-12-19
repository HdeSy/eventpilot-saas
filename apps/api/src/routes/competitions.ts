import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Bindings, Variables } from '../index';
import { effectiveSubscription } from '../lib/billing';

export const competitionRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const competitionSchema = z.object({
  eventId: z.string().uuid(),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).default(''),
  competitionType: z.enum(['individual', 'team', 'both']).default('individual'),
});
const categorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).default(''),
});
const criteriaSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).default(''),
  maxScore: z.number().positive().max(1000).default(100),
  weightPercent: z.number().positive().max(100),
});
const judgeSchema = z.object({ userId: z.string().min(1).max(128) });
const entrySchema = z.object({ registrationId: z.string().min(1).max(128), categoryId: z.string().min(1).max(128) });
const statusSchema = z.object({ status: z.enum(['draft', 'open', 'closed', 'completed']) });

type CompetitionContext = Context<{ Bindings: Bindings; Variables: Variables }>;

function database(c: CompetitionContext) {
  if (!c.env.DB) throw new Error('D1 database binding is not configured.');
  return c.env.DB;
}
async function getMember(c: CompetitionContext, organizationId: string) {
  return database(c).prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?')
    .bind(organizationId, c.get('user').id).first<{ role: string }>();
}
function canManage(role: string) {
  return ['owner', 'admin', 'event_manager'].includes(role);
}
function invalid(c: CompetitionContext, parsed: { error: { flatten: () => unknown } }) {
  return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);
}

async function hasScoringActivity(c: CompetitionContext, organizationId: string, competitionId: string) {
  const row = await database(c).prepare(
    'SELECT COUNT(*) AS total FROM competition_scorecards WHERE organization_id=? AND competition_id=?'
  ).bind(organizationId, competitionId).first<{ total: number }>();
  return Number(row?.total ?? 0) > 0;
}
function scoringStructureLocked(c: CompetitionContext) {
  return c.json({
    error: {
      code: 'SCORING_ALREADY_STARTED',
      message: 'Competition entries, categories, judging criteria, and judge assignments cannot be changed after scoring has started. This protects submitted scorecards and the audit history.',
    },
  }, 409);
}

competitionRoutes.get('/organizations/:organizationId/competitions', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization managers can manage competitions.' } }, 403);
  const rows = await database(c).prepare(`SELECT c.id, c.event_id, c.name, c.description, c.competition_type, c.status,
    c.created_at, c.updated_at, e.title AS event_title,
    (SELECT COUNT(*) FROM competition_categories x WHERE x.competition_id=c.id) AS category_count,
    (SELECT COUNT(*) FROM competition_entries x WHERE x.competition_id=c.id) AS entry_count,
    (SELECT COUNT(*) FROM competition_judges x WHERE x.competition_id=c.id) AS judge_count
    FROM competitions c INNER JOIN events e ON e.id=c.event_id
    WHERE c.organization_id=? ORDER BY c.created_at DESC`).bind(organizationId).all<Record<string, unknown>>();
  return c.json({ competitions: rows.results.map((r) => ({
    id:r.id, eventId:r.event_id, eventTitle:r.event_title, name:r.name, description:r.description,
    competitionType:r.competition_type, status:r.status, categoryCount:Number(r.category_count),
    entryCount:Number(r.entry_count), judgeCount:Number(r.judge_count), createdAt:r.created_at, updatedAt:r.updated_at,
  })) });
});

competitionRoutes.post('/organizations/:organizationId/competitions', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot create competitions.' } }, 403);
  const parsed = competitionSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  const event = await database(c).prepare('SELECT id FROM events WHERE id=? AND organization_id=?')
    .bind(parsed.data.eventId, organizationId).first();
  if (!event) return c.json({ error: { code: 'EVENT_NOT_FOUND', message: 'Choose an event in this organization.' } }, 404);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await database(c).prepare(`INSERT INTO competitions
      (id, organization_id, event_id, name, description, competition_type, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`)
      .bind(id, organizationId, parsed.data.eventId, parsed.data.name, parsed.data.description,
        parsed.data.competitionType, c.get('user').id, now, now).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'COMPETITION_NAME_TAKEN', message: 'A competition with this name already exists for the selected event.' } }, 409);
    throw error;
  }
  return c.json({ competition: { id, organizationId, ...parsed.data, status: 'draft', createdAt: now, updatedAt: now } }, 201);
});

competitionRoutes.get('/organizations/:organizationId/competition-judges', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization managers can view judge assignments.' } }, 403);
  const rows = await database(c).prepare(`SELECT m.user_id AS id, u.name, u.email
    FROM organization_members m INNER JOIN user u ON u.id=m.user_id
    WHERE m.organization_id=? AND m.role='judge' ORDER BY u.name`).bind(organizationId).all<Record<string, unknown>>();
  return c.json({ judges: rows.results });
});

competitionRoutes.get('/organizations/:organizationId/competitions/:competitionId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only organization managers can manage competitions.' } }, 403);
  const id = c.req.param('competitionId');
  const competition = await database(c).prepare(`SELECT c.*, e.title AS event_title FROM competitions c
    INNER JOIN events e ON e.id=c.event_id WHERE c.organization_id=? AND c.id=?`)
    .bind(organizationId, id).first<Record<string, unknown>>();
  if (!competition) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  const [categories, criteria, judges, entries] = await Promise.all([
    database(c).prepare('SELECT id, name, description, sort_order FROM competition_categories WHERE organization_id=? AND competition_id=? ORDER BY sort_order, name').bind(organizationId,id).all(),
    database(c).prepare('SELECT id, name, description, max_score, weight_percent, sort_order FROM competition_criteria WHERE organization_id=? AND competition_id=? ORDER BY sort_order, name').bind(organizationId,id).all(),
    database(c).prepare(`SELECT j.id, j.user_id AS userId, u.name, u.email, j.assigned_at AS assignedAt
      FROM competition_judges j INNER JOIN user u ON u.id=j.user_id
      WHERE j.organization_id=? AND j.competition_id=? ORDER BY u.name`).bind(organizationId,id).all(),
    database(c).prepare(`SELECT ce.id, ce.category_id AS categoryId, ce.registration_id AS registrationId,
      r.full_name AS fullName, r.email, r.team_name AS teamName, r.affiliation
      FROM competition_entries ce INNER JOIN event_registrations r ON r.id=ce.registration_id
      WHERE ce.organization_id=? AND ce.competition_id=? ORDER BY r.full_name`).bind(organizationId,id).all(),
  ]);
  const participants = await database(c).prepare(`SELECT r.id, r.full_name AS fullName, r.email, r.team_name AS teamName, r.affiliation
    FROM event_registrations r WHERE r.event_id=? AND r.status='confirmed'
    AND NOT EXISTS (SELECT 1 FROM competition_entries ce WHERE ce.competition_id=? AND ce.registration_id=r.id)
    ORDER BY r.full_name`).bind(competition.event_id,id).all();
  return c.json({ competition: {
    id:competition.id, eventId:competition.event_id, eventTitle:competition.event_title, name:competition.name,
    description:competition.description, competitionType:competition.competition_type, status:competition.status,
  }, categories:categories.results, criteria:criteria.results, judges:judges.results, entries:entries.results, availableParticipants:participants.results });
});

competitionRoutes.patch('/organizations/:organizationId/competitions/:competitionId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot update competitions.' } }, 403);
  const parsed = statusSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  const current = await database(c).prepare('SELECT status, results_published_at FROM competitions WHERE organization_id=? AND id=?')
    .bind(organizationId, c.req.param('competitionId')).first<{ status: string; results_published_at: string | null }>();
  if (!current) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  if (current.results_published_at && parsed.data.status !== current.status) {
    return c.json({ error: { code: 'RESULTS_PUBLISHED', message: 'Unpublish the results before changing competition status.' } }, 409);
  }
  const result = await database(c).prepare('UPDATE competitions SET status=?, updated_at=? WHERE organization_id=? AND id=?')
    .bind(parsed.data.status, new Date().toISOString(), organizationId, c.req.param('competitionId')).run();
  if (!result.meta.changes) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  return c.json({ updated: true, status: parsed.data.status });
});

competitionRoutes.delete('/organizations/:organizationId/competitions/:competitionId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot delete competitions.' } }, 403);
  if (await hasScoringActivity(c, organizationId, c.req.param('competitionId'))) return scoringStructureLocked(c);
  const result = await database(c).prepare('DELETE FROM competitions WHERE organization_id=? AND id=?')
    .bind(organizationId, c.req.param('competitionId')).run();
  if (!result.meta.changes) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  return c.json({ deleted: true });
});

competitionRoutes.post('/organizations/:organizationId/competitions/:competitionId/categories', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage categories.' } }, 403);
  const parsed = categorySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  const competitionId = c.req.param('competitionId');
  const competition = await database(c).prepare('SELECT id FROM competitions WHERE organization_id=? AND id=?').bind(organizationId,competitionId).first();
  if (!competition) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  if (await hasScoringActivity(c, organizationId, competitionId)) return scoringStructureLocked(c);
  const subscription = await effectiveSubscription(database(c), organizationId);
  const limit = Number(subscription?.max_competition_categories ?? 0);
  const count = await database(c).prepare('SELECT COUNT(*) AS total FROM competition_categories WHERE organization_id=? AND competition_id=?').bind(organizationId,competitionId).first<{total:number}>();
  if (limit !== -1 && Number(count?.total ?? 0) >= limit) return c.json({ error: { code: 'PLAN_LIMIT_REACHED', message: 'Your subscription has reached its competition category limit. Upgrade to add more categories.' } }, 403);
  const id = crypto.randomUUID();
  try {
    await database(c).prepare('INSERT INTO competition_categories (id,organization_id,competition_id,name,description,sort_order,created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(id,organizationId,competitionId,parsed.data.name,parsed.data.description,Number(count?.total ?? 0),new Date().toISOString()).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'CATEGORY_NAME_TAKEN', message: 'This category already exists in the competition.' } }, 409);
    throw error;
  }
  return c.json({ category: { id, ...parsed.data } }, 201);
});

competitionRoutes.post('/organizations/:organizationId/competitions/:competitionId/criteria', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage judging criteria.' } }, 403);
  const parsed = criteriaSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  const competitionId = c.req.param('competitionId');
  const competition = await database(c).prepare('SELECT id FROM competitions WHERE organization_id=? AND id=?').bind(organizationId,competitionId).first();
  if (!competition) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  if (await hasScoringActivity(c, organizationId, competitionId)) return scoringStructureLocked(c);
  const total = await database(c).prepare('SELECT COALESCE(SUM(weight_percent),0) AS weight FROM competition_criteria WHERE organization_id=? AND competition_id=?').bind(organizationId,competitionId).first<{weight:number}>();
  if (Number(total?.weight ?? 0) + parsed.data.weightPercent > 100.0001) return c.json({ error: { code: 'INVALID_CRITERIA_WEIGHT', message: 'The total criteria weight cannot exceed 100%.' } }, 400);
  const id = crypto.randomUUID();
  try {
    await database(c).prepare('INSERT INTO competition_criteria (id,organization_id,competition_id,name,description,max_score,weight_percent,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(id,organizationId,competitionId,parsed.data.name,parsed.data.description,parsed.data.maxScore,parsed.data.weightPercent,Number(total?.weight ?? 0),new Date().toISOString(),new Date().toISOString()).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'CRITERIA_NAME_TAKEN', message: 'This judging criterion already exists.' } }, 409);
    throw error;
  }
  return c.json({ criterion: { id, ...parsed.data } }, 201);
});

competitionRoutes.post('/organizations/:organizationId/competitions/:competitionId/judges', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot assign judges.' } }, 403);
  const parsed = judgeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  const competitionId = c.req.param('competitionId');
  const competition = await database(c).prepare('SELECT event_id FROM competitions WHERE organization_id=? AND id=?').bind(organizationId,competitionId).first<{event_id:string}>();
  if (!competition) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  if (await hasScoringActivity(c, organizationId, competitionId)) return scoringStructureLocked(c);
  const judge = await database(c).prepare("SELECT user_id FROM organization_members WHERE organization_id=? AND user_id=? AND role='judge'").bind(organizationId,parsed.data.userId).first();
  if (!judge) return c.json({ error: { code: 'JUDGE_NOT_FOUND', message: 'Select a member with the Judge role.' } }, 404);
  const subscription = await effectiveSubscription(database(c), organizationId);
  const limit = Number(subscription?.max_judges_per_event ?? 0);
  const count = await database(c).prepare(`SELECT COUNT(DISTINCT j.user_id) AS total FROM competition_judges j
    INNER JOIN competitions c ON c.id=j.competition_id WHERE j.organization_id=? AND c.event_id=?`).bind(organizationId,competition.event_id).first<{total:number}>();
  const alreadyAssigned = await database(c).prepare('SELECT id FROM competition_judges WHERE competition_id=? AND user_id=?').bind(competitionId,parsed.data.userId).first();
  if (!alreadyAssigned && limit !== -1 && Number(count?.total ?? 0) >= limit) return c.json({ error: { code: 'PLAN_LIMIT_REACHED', message: 'Your subscription has reached its judge limit for this event.' } }, 403);
  try {
    await database(c).prepare('INSERT INTO competition_judges (id,organization_id,competition_id,user_id,assigned_by,assigned_at) VALUES (?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),organizationId,competitionId,parsed.data.userId,c.get('user').id,new Date().toISOString()).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'JUDGE_ALREADY_ASSIGNED', message: 'This judge is already assigned.' } }, 409);
    throw error;
  }
  return c.json({ assigned: true }, 201);
});

competitionRoutes.post('/organizations/:organizationId/competitions/:competitionId/entries', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage competition entries.' } }, 403);
  const parsed = entrySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  const competitionId = c.req.param('competitionId');
  const competition = await database(c).prepare('SELECT event_id FROM competitions WHERE organization_id=? AND id=?').bind(organizationId,competitionId).first<{event_id:string}>();
  if (!competition) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  if (await hasScoringActivity(c, organizationId, competitionId)) return scoringStructureLocked(c);
  const category = await database(c).prepare('SELECT id FROM competition_categories WHERE organization_id=? AND competition_id=? AND id=?').bind(organizationId,competitionId,parsed.data.categoryId).first();
  if (!category) return c.json({ error: { code: 'CATEGORY_NOT_FOUND', message: 'Choose a category belonging to this competition.' } }, 404);
  const participant = await database(c).prepare("SELECT id FROM event_registrations WHERE id=? AND event_id=? AND status='confirmed'").bind(parsed.data.registrationId,competition.event_id).first();
  if (!participant) return c.json({ error: { code: 'PARTICIPANT_NOT_ELIGIBLE', message: 'Only confirmed participants registered for this event can be entered.' } }, 400);
  try {
    await database(c).prepare('INSERT INTO competition_entries (id,organization_id,competition_id,category_id,registration_id,created_at) VALUES (?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),organizationId,competitionId,parsed.data.categoryId,parsed.data.registrationId,new Date().toISOString()).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'ENTRY_EXISTS', message: 'This participant is already entered in this competition.' } }, 409);
    throw error;
  }
  return c.json({ added: true }, 201);
});

competitionRoutes.delete('/organizations/:organizationId/competitions/:competitionId/entries/:entryId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage competition entries.' } }, 403);
  if (await hasScoringActivity(c, organizationId, c.req.param('competitionId'))) return scoringStructureLocked(c);
  const result = await database(c).prepare('DELETE FROM competition_entries WHERE organization_id=? AND competition_id=? AND id=?')
    .bind(organizationId,c.req.param('competitionId'),c.req.param('entryId')).run();
  if (!result.meta.changes) return c.json({ error: { code: 'ENTRY_NOT_FOUND', message: 'Competition entry not found.' } }, 404);
  return c.json({ deleted: true });
});


// Update a competition's editable details without changing its event association.
competitionRoutes.put('/organizations/:organizationId/competitions/:competitionId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot update competitions.' } }, 403);
  const parsed = z.object({
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().max(5000).default(''),
    competitionType: z.enum(['individual', 'team', 'both']),
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  try {
    const result = await database(c).prepare('UPDATE competitions SET name=?, description=?, competition_type=?, updated_at=? WHERE organization_id=? AND id=?')
      .bind(parsed.data.name, parsed.data.description, parsed.data.competitionType, new Date().toISOString(), organizationId, c.req.param('competitionId')).run();
    if (!result.meta.changes) return c.json({ error: { code: 'COMPETITION_NOT_FOUND', message: 'Competition not found.' } }, 404);
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'COMPETITION_NAME_TAKEN', message: 'A competition with this name already exists for the selected event.' } }, 409);
    throw error;
  }
  return c.json({ updated: true });
});

competitionRoutes.put('/organizations/:organizationId/competitions/:competitionId/categories/:categoryId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage categories.' } }, 403);
  const parsed = categorySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  if (await hasScoringActivity(c, organizationId, c.req.param('competitionId'))) return scoringStructureLocked(c);
  try {
    const result = await database(c).prepare('UPDATE competition_categories SET name=?, description=? WHERE organization_id=? AND competition_id=? AND id=?')
      .bind(parsed.data.name, parsed.data.description, organizationId, c.req.param('competitionId'), c.req.param('categoryId')).run();
    if (!result.meta.changes) return c.json({ error: { code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' } }, 404);
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'CATEGORY_NAME_TAKEN', message: 'This category already exists in the competition.' } }, 409);
    throw error;
  }
  return c.json({ updated: true });
});

competitionRoutes.delete('/organizations/:organizationId/competitions/:competitionId/categories/:categoryId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage categories.' } }, 403);
  if (await hasScoringActivity(c, organizationId, c.req.param('competitionId'))) return scoringStructureLocked(c);
  const result = await database(c).prepare('DELETE FROM competition_categories WHERE organization_id=? AND competition_id=? AND id=?')
    .bind(organizationId, c.req.param('competitionId'), c.req.param('categoryId')).run();
  if (!result.meta.changes) return c.json({ error: { code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' } }, 404);
  return c.json({ deleted: true });
});

competitionRoutes.put('/organizations/:organizationId/competitions/:competitionId/criteria/:criterionId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage judging criteria.' } }, 403);
  const parsed = criteriaSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return invalid(c, parsed);
  const competitionId = c.req.param('competitionId');
  const criterionId = c.req.param('criterionId');
  if (await hasScoringActivity(c, organizationId, competitionId)) return scoringStructureLocked(c);
  const current = await database(c).prepare('SELECT id FROM competition_criteria WHERE organization_id=? AND competition_id=? AND id=?')
    .bind(organizationId, competitionId, criterionId).first();
  if (!current) return c.json({ error: { code: 'CRITERION_NOT_FOUND', message: 'Judging criterion not found.' } }, 404);
  const total = await database(c).prepare('SELECT COALESCE(SUM(weight_percent),0) AS weight FROM competition_criteria WHERE organization_id=? AND competition_id=? AND id<>?')
    .bind(organizationId, competitionId, criterionId).first<{weight:number}>();
  if (Number(total?.weight ?? 0) + parsed.data.weightPercent > 100.0001) return c.json({ error: { code: 'INVALID_CRITERIA_WEIGHT', message: 'The total criteria weight cannot exceed 100%.' } }, 400);
  try {
    await database(c).prepare('UPDATE competition_criteria SET name=?, description=?, max_score=?, weight_percent=?, updated_at=? WHERE organization_id=? AND competition_id=? AND id=?')
      .bind(parsed.data.name, parsed.data.description, parsed.data.maxScore, parsed.data.weightPercent, new Date().toISOString(), organizationId, competitionId, criterionId).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) return c.json({ error: { code: 'CRITERIA_NAME_TAKEN', message: 'This judging criterion already exists.' } }, 409);
    throw error;
  }
  return c.json({ updated: true });
});

competitionRoutes.delete('/organizations/:organizationId/competitions/:competitionId/criteria/:criterionId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage judging criteria.' } }, 403);
  if (await hasScoringActivity(c, organizationId, c.req.param('competitionId'))) return scoringStructureLocked(c);
  const result = await database(c).prepare('DELETE FROM competition_criteria WHERE organization_id=? AND competition_id=? AND id=?')
    .bind(organizationId, c.req.param('competitionId'), c.req.param('criterionId')).run();
  if (!result.meta.changes) return c.json({ error: { code: 'CRITERION_NOT_FOUND', message: 'Judging criterion not found.' } }, 404);
  return c.json({ deleted: true });
});

competitionRoutes.delete('/organizations/:organizationId/competitions/:competitionId/judges/:judgeId', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await getMember(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManage(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'You cannot manage judge assignments.' } }, 403);
  if (await hasScoringActivity(c, organizationId, c.req.param('competitionId'))) return scoringStructureLocked(c);
  const result = await database(c).prepare('DELETE FROM competition_judges WHERE organization_id=? AND competition_id=? AND id=?')
    .bind(organizationId, c.req.param('competitionId'), c.req.param('judgeId')).run();
  if (!result.meta.changes) return c.json({ error: { code: 'JUDGE_ASSIGNMENT_NOT_FOUND', message: 'Judge assignment not found.' } }, 404);
  return c.json({ deleted: true });
});
