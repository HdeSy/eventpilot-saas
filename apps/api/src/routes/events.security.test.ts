import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Bindings, Variables } from '../index';
import { eventRoutes } from './events';

function createDatabase(role: string | null) {
  const calls: string[] = [];
  const database = {
    calls,
    prepare: (sql: string) => {
      const statement = {
        bind: () => statement,
        first: async () => {
          calls.push(sql);
          if (sql.includes('FROM organization_members')) return role ? { role } : null;
          return null;
        },
        all: async () => {
          calls.push(sql);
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
      id: 'user-1',
      name: 'Test User',
      email: 'test@example.com',
      emailVerified: true,
    });
    await next();
  });
  app.route('/api/v1', eventRoutes);
  return app;
}

describe('organization event authorization', () => {
  it('does not query event records when the user is not a member of the requested tenant', async () => {
    const app = createApp();
    const database = createDatabase(null);
    const response = await app.request('/api/v1/organizations/another-org/events', {}, {
      APP_ENV: 'test',
      DB: database as unknown as D1Database,
    });

    expect(response.status).toBe(404);
    expect(database.calls).toHaveLength(1);
    expect(database.calls[0]).toContain('organization_id = ? AND user_id = ?');
  });

  it('does not expose participant personal information to a regular organization member', async () => {
    const app = createApp();
    const database = createDatabase('member');
    const response = await app.request('/api/v1/organizations/org-1/participants', {}, {
      APP_ENV: 'test',
      DB: database as unknown as D1Database,
    });
    expect(response.status).toBe(403);
    expect(database.calls).toHaveLength(1);
  });

  it('allows an organization manager to view only their tenant participant list', async () => {
    const app = createApp();
    const database = createDatabase('owner');
    const response = await app.request('/api/v1/organizations/org-1/participants', {}, {
      APP_ENV: 'test',
      DB: database as unknown as D1Database,
    });
    expect(response.status).toBe(200);
    expect(database.calls.some((sql) => sql.includes('e.organization_id = ?'))).toBe(true);
  });

  it('allows an organization manager to update a participant review status', async () => {
    const app = createApp();
    const database = createDatabase('owner');
    const response = await app.request('/api/v1/organizations/org-1/participants/registration-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'confirmed' }),
    }, {
      APP_ENV: 'test',
      DB: database as unknown as D1Database,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ updated: true, status: 'confirmed' });
  });

  it('denies event creation to a tenant member without a manager role', async () => {
    const app = createApp();
    const database = createDatabase('member');
    const response = await app.request('/api/v1/organizations/org-1/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Test Event',
        slug: 'test-event',
        description: '',
        eventType: 'seminar',
        venue: 'Online',
        startsAt: '2027-01-01T09:00:00.000Z',
        endsAt: '2027-01-01T10:00:00.000Z',
        status: 'draft',
      }),
    }, {
      APP_ENV: 'test',
      DB: database as unknown as D1Database,
    });

    expect(response.status).toBe(403);
    expect(database.calls).toHaveLength(1);
  });
});
