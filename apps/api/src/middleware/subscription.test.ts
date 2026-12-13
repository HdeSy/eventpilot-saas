import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Bindings, Variables } from '../index';
import { requireActiveSubscription } from './subscription';

function createDatabase(role: string, status: string, trialEndsAt: string | null, periodEnd: string) {
  const calls: string[] = [];
  const database = {
    calls,
    prepare: (sql: string) => {
      calls.push(sql);
      const statement = {
        bind: (..._values: unknown[]) => statement,
        first: async () => {
          if (sql.includes('FROM organization_members')) return { role };
          if (sql.includes('FROM organization_subscriptions')) return {
            id: 'sub-1', organization_id: 'org-1', plan_id: 'plan_standard', status,
            billing_cycle: 'monthly', trial_started_at: null, trial_ends_at: trialEndsAt,
            current_period_start: '2026-01-01T00:00:00.000Z', current_period_end: periodEnd,
            grace_ends_at: null, cancel_at_period_end: 0, plan_code: 'standard', plan_name: 'Standard',
            max_members: 10, registrations_per_month: 2000, storage_mb: 2048, api_calls_per_day: 1000,
            features_json: '[]', max_active_events: 5, max_participants_per_event: 500,
            max_competition_categories: 5, max_judges_per_event: 10, max_certificates: -1,
            max_saved_templates: 5, live_results_enabled: 1, csv_export_enabled: 1, reports_level: 'standard',
          };
          return null;
        },
        run: async () => ({ meta: { changes: 1 } }),
      };
      return statement;
    },
  };
  return database;
}

function createApp(role: string, status: string, trialEndsAt: string | null, periodEnd: string) {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', { id: 'user-1', name: 'Test', email: 'test@example.com', emailVerified: true });
    await next();
  });
  app.use('/api/v1/organizations/:organizationId/*', requireActiveSubscription);
  app.get('/api/v1/organizations/:organizationId/subscription', (c) => c.json({ billing: true }));
  app.get('/api/v1/organizations/:organizationId/invoices', (c) => c.json({ invoices: true }));
  app.get('/api/v1/organizations/:organizationId/events', (c) => c.json({ events: true }));
  return app;
}

describe('organization subscription middleware', () => {
  const future = '2099-01-01T00:00:00.000Z';
  const past = '2000-01-01T00:00:00.000Z';

  it('allows an active organization to access its data', async () => {
    const app = createApp('member', 'active', null, future);
    const response = await app.request('/api/v1/organizations/org-1/events', {}, {
      APP_ENV: 'test', DB: createDatabase('member', 'active', null, future) as unknown as D1Database,
    });
    expect(response.status).toBe(200);
  });

  it('allows an expired organization owner to access billing but not events', async () => {
    const app = createApp('owner', 'expired', null, past);
    const env = { APP_ENV: 'test', DB: createDatabase('owner', 'expired', null, past) as unknown as D1Database };
    const billing = await app.request('/api/v1/organizations/org-1/subscription', {}, env);
    const events = await app.request('/api/v1/organizations/org-1/events', {}, env);
    expect(billing.status).toBe(200);
    expect(events.status).toBe(403);
  });

  it('blocks expired admins and members from billing and organization data', async () => {
    const app = createApp('admin', 'expired', null, past);
    const response = await app.request('/api/v1/organizations/org-1/invoices', {}, {
      APP_ENV: 'test', DB: createDatabase('admin', 'expired', null, past) as unknown as D1Database,
    });
    expect(response.status).toBe(403);
  });

  it('locks an expired trial immediately', async () => {
    const app = createApp('owner', 'trialing', past, past);
    const response = await app.request('/api/v1/organizations/org-1/events', {}, {
      APP_ENV: 'test', DB: createDatabase('owner', 'trialing', past, past) as unknown as D1Database,
    });
    expect(response.status).toBe(403);
  });
});
