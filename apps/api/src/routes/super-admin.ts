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

superAdminRoutes.get('/overview', async (c) => {
  if (!await requirePlatformAdmin(c)) {
    return c.json({ error: { code: 'PLATFORM_ADMIN_REQUIRED', message: 'You do not have permission to access the Super Admin workspace.' } }, 403);
  }
  const db = c.env.DB;
  if (!db) return c.json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The platform database is unavailable.' } }, 503);

  const [organizations, users, events, registrations, subscriptions, recentOrganizations] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total FROM organizations').first<{ total: number }>(),
    db.prepare('SELECT COUNT(*) AS total FROM user').first<{ total: number }>(),
    db.prepare('SELECT COUNT(*) AS total FROM events').first<{ total: number }>(),
    db.prepare('SELECT COUNT(*) AS total FROM event_registrations').first<{ total: number }>(),
    db.prepare(`SELECT s.status, p.code AS plan_code, COUNT(*) AS total
      FROM organization_subscriptions s INNER JOIN subscription_plans p ON p.id = s.plan_id
      GROUP BY s.status, p.code ORDER BY s.status, p.code`).all<{ status: string; plan_code: string; total: number }>(),
    db.prepare(`SELECT o.id, o.name, o.slug, o.created_at,
        COALESCE(p.code, 'none') AS plan_code, COALESCE(s.status, 'none') AS subscription_status
      FROM organizations o
      LEFT JOIN organization_subscriptions s ON s.organization_id = o.id
      LEFT JOIN subscription_plans p ON p.id = s.plan_id
      ORDER BY o.created_at DESC LIMIT 8`).all<Record<string, unknown>>(),
  ]);

  return c.json({
    overview: {
      organizations: Number(organizations?.total ?? 0),
      users: Number(users?.total ?? 0),
      events: Number(events?.total ?? 0),
      registrations: Number(registrations?.total ?? 0),
      subscriptions: subscriptions.results.map((row) => ({
        status: row.status, planCode: row.plan_code, total: Number(row.total),
      })),
      recentOrganizations: recentOrganizations.results.map((row) => ({
        id: row.id, name: row.name, slug: row.slug, createdAt: row.created_at,
        planCode: row.plan_code, subscriptionStatus: row.subscription_status,
      })),
      generatedAt: new Date().toISOString(),
    },
  });
});
