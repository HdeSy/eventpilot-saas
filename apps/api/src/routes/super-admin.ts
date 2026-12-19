import { Hono, type Context } from 'hono';
import type { Bindings, Variables } from '../index';

export const superAdminRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

async function requirePlatformAdmin(c: Context<{ Bindings: Bindings; Variables: Variables }>) {
  const db = c.env.DB;
  if (!db) return false;
  const grant = await db.prepare('SELECT 1 AS allowed FROM platform_admins WHERE user_id = ?')
    .bind(c.get('user').id).first<{ allowed: number }>();
  return Boolean(grant);
}

superAdminRoutes.use('*', async (c, next) => {
  if (!await requirePlatformAdmin(c)) {
    return c.json({ error: { code: 'PLATFORM_ADMIN_REQUIRED', message: 'You do not have permission to access the Super Admin workspace.' } }, 403);
  }
  await next();
});

superAdminRoutes.get('/overview', async (c) => {
  const db = c.env.DB;
  if (!db) return c.json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The platform database is unavailable.' } }, 503);
  const [organizations, users, events, registrations, subscriptions, recentOrganizations] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total FROM organizations').first<{ total: number }>(),
    db.prepare('SELECT COUNT(*) AS total FROM user').first<{ total: number }>(),
    db.prepare('SELECT COUNT(*) AS total FROM events').first<{ total: number }>(),
    db.prepare('SELECT COUNT(*) AS total FROM event_registrations').first<{ total: number }>(),
    db.prepare("SELECT s.status, p.code AS plan_code, COUNT(*) AS total FROM organization_subscriptions s INNER JOIN subscription_plans p ON p.id = s.plan_id GROUP BY s.status, p.code ORDER BY s.status, p.code").all<{ status: string; plan_code: string; total: number }>(),
    db.prepare("SELECT o.id, o.name, o.slug, o.created_at, COALESCE(p.code, 'none') AS plan_code, COALESCE(s.status, 'none') AS subscription_status FROM organizations o LEFT JOIN organization_subscriptions s ON s.organization_id = o.id LEFT JOIN subscription_plans p ON p.id = s.plan_id ORDER BY o.created_at DESC LIMIT 8").all<Record<string, unknown>>(),
  ]);
  return c.json({ overview: {
    organizations: Number(organizations?.total ?? 0), users: Number(users?.total ?? 0),
    events: Number(events?.total ?? 0), registrations: Number(registrations?.total ?? 0),
    subscriptions: subscriptions.results.map((row) => ({ status: row.status, planCode: row.plan_code, total: Number(row.total) })),
    recentOrganizations: recentOrganizations.results.map((row) => ({
      id: row.id, name: row.name, slug: row.slug, createdAt: row.created_at,
      planCode: row.plan_code, subscriptionStatus: row.subscription_status,
    })),
    generatedAt: new Date().toISOString(),
  } });
});

superAdminRoutes.get('/organizations', async (c) => {
  const db = c.env.DB;
  if (!db) return c.json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The platform database is unavailable.' } }, 503);
  const search = (c.req.query('search') ?? '').trim().slice(0, 100);
  const planInput = (c.req.query('plan') ?? '').trim().toLowerCase();
  const statusInput = (c.req.query('status') ?? '').trim().toLowerCase();
  const plans = ['free', 'standard', 'premium', 'none'];
  const statuses = ['trialing', 'active', 'past_due', 'canceled', 'expired', 'suspended', 'none'];
  const plan = plans.includes(planInput) ? planInput : '';
  const status = statuses.includes(statusInput) ? statusInput : '';
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 25));
  const offset = Math.max(0, Number(c.req.query('offset')) || 0);
  const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
  const where = "((? = '') OR o.name LIKE ? ESCAPE '\\' OR o.slug LIKE ? ESCAPE '\\') AND ((? = '') OR COALESCE(p.code, 'none') = ?) AND ((? = '') OR COALESCE(s.status, 'none') = ?)";
  const bindings = [search, pattern, pattern, plan, plan, status, status];
  const [count, rows] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total FROM organizations o LEFT JOIN organization_subscriptions s ON s.organization_id = o.id LEFT JOIN subscription_plans p ON p.id = s.plan_id WHERE ' + where).bind(...bindings).first<{ total: number }>(),
    db.prepare(`SELECT o.id, o.name, o.slug, o.created_at, COALESCE(p.code, 'none') AS plan_code, COALESCE(s.status, 'none') AS subscription_status, (SELECT COUNT(*) FROM organization_members m WHERE m.organization_id = o.id) AS member_count, (SELECT COUNT(*) FROM events e WHERE e.organization_id = o.id) AS event_count FROM organizations o LEFT JOIN organization_subscriptions s ON s.organization_id = o.id LEFT JOIN subscription_plans p ON p.id = s.plan_id WHERE ${where} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all<Record<string, unknown>>(),
  ]);
  return c.json({
    organizations: rows.results.map((row) => ({
      id: row.id, name: row.name, slug: row.slug, createdAt: row.created_at,
      planCode: row.plan_code, subscriptionStatus: row.subscription_status,
      memberCount: Number(row.member_count), eventCount: Number(row.event_count),
    })),
    pagination: { total: Number(count?.total ?? 0), limit, offset },
    generatedAt: new Date().toISOString(),
  });
});


superAdminRoutes.get('/users', async (c) => {
  const db = c.env.DB;
  if (!db) return c.json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The platform database is unavailable.' } }, 503);
  const search = (c.req.query('search') ?? '').trim().slice(0, 100);
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 25));
  const offset = Math.max(0, Number(c.req.query('offset')) || 0);
  const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
  const where = \"((? = '') OR u.name LIKE ? ESCAPE '\\\\' OR u.email LIKE ? ESCAPE '\\\\')\";
  const bindings = [search, pattern, pattern];
  const [count, rows] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total FROM user u WHERE ' + where).bind(...bindings).first<{ total: number }>(),
    db.prepare('SELECT u.id, u.name, u.email, u.createdAt, (SELECT COUNT(*) FROM organization_members m WHERE m.user_id = u.id) AS organization_count FROM user u WHERE ' + where + ' ORDER BY u.createdAt DESC LIMIT ? OFFSET ?').bind(...bindings, limit, offset).all<Record<string, unknown>>(),
  ]);
  return c.json({ users: rows.results.map((row) => ({ id: row.id, name: row.name, email: row.email, createdAt: row.createdAt, organizationCount: Number(row.organization_count) })), pagination: { total: Number(count?.total ?? 0), limit, offset }, generatedAt: new Date().toISOString() });
});
