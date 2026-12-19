import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Bindings, Variables } from '../index';
import { competitionRoutes } from './competitions';

type QueryCall = { sql: string; values: unknown[] };

function createDatabase(options: { role?: string | null; judges?: Array<{ id: string; name: string; email: string }>; scoringActivity?: boolean } = {}) {
  const calls: QueryCall[] = [];
  const database = {
    calls,
    prepare: (sql: string) => {
      const call: QueryCall = { sql, values: [] };
      const statement = {
        bind: (...values: unknown[]) => { call.values = values; return statement; },
        first: async () => {
          calls.push(call);
          if (sql.includes('SELECT role FROM organization_members')) {
            return options.role ? { role: options.role } : null;
          }
          if (sql.includes('SELECT event_id FROM competitions')) return { event_id: 'event-1' };
          if (sql.includes('SELECT COUNT(*) AS total FROM competition_scorecards')) return { total: options.scoringActivity ? 1 : 0 };
          if (sql.includes("role='judge'")) return null;
          return null;
        },
        all: async () => {
          calls.push(call);
          if (sql.includes("m.role='judge'")) return { results: options.judges ?? [] };
          return { results: [] };
        },
        run: async () => ({ meta: { changes: 1 } }),
      };
      return statement;
    },
  };
  return database;
}

function createApp() {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', {
      id: 'manager-1',
      name: 'Test Manager',
      email: 'manager@example.com',
      emailVerified: true,
    });
    await next();
  });
  app.route('/api/v1', competitionRoutes);
  return app;
}

describe('competition judge management', () => {
  it('returns only members with the Judge role as assignable judges', async () => {
    const database = createDatabase({
      role: 'owner',
      judges: [{ id: 'judge-1', name: 'Judge One', email: 'judge@example.com' }],
    });

    const response = await createApp().request(
      '/api/v1/organizations/org-1/competition-judges',
      {},
      { APP_ENV: 'test', DB: database as unknown as D1Database },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      judges: [{ id: 'judge-1', name: 'Judge One', email: 'judge@example.com' }],
    });
    const judgeQuery = database.calls.find((call) => call.sql.includes('FROM organization_members m'));
    expect(judgeQuery?.sql).toContain("m.role='judge'");
    expect(judgeQuery?.values).toEqual(['org-1']);
  });

  it('does not expose the judge list to a regular organization member', async () => {
    const database = createDatabase({ role: 'member' });

    const response = await createApp().request(
      '/api/v1/organizations/org-1/competition-judges',
      {},
      { APP_ENV: 'test', DB: database as unknown as D1Database },
    );

    expect(response.status).toBe(403);
    expect(database.calls).toHaveLength(1);
  });

  it('rejects assigning a user who does not have the Judge role in the same organization', async () => {
    const database = createDatabase({ role: 'owner' });

    const response = await createApp().request(
      '/api/v1/organizations/org-1/competitions/competition-1/judges',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'ordinary-member-1' }),
      },
      { APP_ENV: 'test', DB: database as unknown as D1Database },
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: 'JUDGE_NOT_FOUND' },
    });
    const membershipCheck = database.calls.find((call) => call.sql.includes("role='judge'"));
    expect(membershipCheck?.values).toEqual(['org-1', 'ordinary-member-1']);
    expect(database.calls.some((call) => call.sql.includes('INSERT INTO competition_judges'))).toBe(false);
  });

  it('does not allow a user outside the organization to manage judge assignments', async () => {
    const database = createDatabase({ role: null });

    const response = await createApp().request(
      '/api/v1/organizations/another-org/competition-judges',
      {},
      { APP_ENV: 'test', DB: database as unknown as D1Database },
    );

    expect(response.status).toBe(404);
    expect(database.calls).toHaveLength(1);
  });

  it('prevents removing a judge after scoring has started so published ranking inputs cannot change', async () => {
    const database = createDatabase({ role: 'owner', scoringActivity: true });

    const response = await createApp().request(
      '/api/v1/organizations/org-1/competitions/competition-1/judges/assignment-1',
      { method: 'DELETE' },
      { APP_ENV: 'test', DB: database as unknown as D1Database },
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'SCORING_ALREADY_STARTED' },
    });
    expect(database.calls.some((call) => call.sql.includes('DELETE FROM competition_judges'))).toBe(false);
  });
});
