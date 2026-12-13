import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Bindings, Variables } from '../index';
import { publicEventRoutes } from './events';

const eventRow = {
  id: 'event-1', organization_id: 'org-1', title: 'Public Test Event', slug: 'public-test-event',
  description: 'A test event', event_type: 'seminar', venue: 'Iloilo City',
  starts_at: '2027-01-01T01:00:00.000Z', ends_at: '2027-01-01T03:00:00.000Z',
  registration_opens_at: null, registration_closes_at: null, capacity: 50,
  status: 'published', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
};

function createDatabase(subscriptionStatus = 'active', periodEnd = '2027-12-01T00:00:00.000Z') {
  const database = {
    prepare: (sql: string) => {
      const statement = {
        values: [] as unknown[],
        bind: (...values: unknown[]) => { statement.values = values; return statement; },
        first: async () => {
          if (sql.includes('FROM events')) return eventRow;
          if (sql.includes('FROM organization_subscriptions')) return {
            id: 'sub-1', organization_id: 'org-1', plan_id: 'plan_standard', status: subscriptionStatus,
            billing_cycle: 'monthly', trial_started_at: null, trial_ends_at: null,
            current_period_start: '2026-12-01T00:00:00.000Z', current_period_end: periodEnd,
            grace_ends_at: null, cancel_at_period_end: 0, plan_code: 'standard', plan_name: 'Standard',
            max_members: 15, registrations_per_month: -1, storage_mb: 2048, api_calls_per_day: 1000,
            features_json: '[]',
          };
          if (sql.includes('SELECT COUNT(*) AS total FROM event_registrations')) return { total: 0 };
          if (sql.includes('FROM event_registrations r INNER JOIN events e')) return {
            full_name: 'Test Participant', email: 'participant@example.com', organization_id: 'org-1', affiliation: 'Test University',
            category: 'Bachelor', team_name: 'Team A', status: 'pending',
            registered_at: '2026-12-12T00:00:00.000Z', event_title: 'Public Test Event',
          };
          return null;
        },
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      };
      return statement;
    },
  };
  return database;
}

function createApp() {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  app.route('/api/v1/public/events', publicEventRoutes);
  return app;
}

describe('public event registration API', () => {
  it('returns published event details without requiring a participant session', async () => {
    const response = await createApp().request('/api/v1/public/events/public-test-event', {}, {
      APP_ENV: 'test', DB: createDatabase() as unknown as D1Database,
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { event: { title: string; registrationOpen: boolean } };
    expect(body.event.title).toBe('Public Test Event');
    expect(body.event.registrationOpen).toBe(true);
  });

  it('accepts a participant registration and supports reference lookup', async () => {
    const app = createApp();
    const database = createDatabase();
    const registration = await app.request('/api/v1/public/events/public-test-event/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Test Participant', email: 'participant@example.com',
        contactNumber: '', affiliation: 'Test University', category: 'Bachelor', teamName: 'Team A',
      }),
    }, { APP_ENV: 'test', DB: database as unknown as D1Database });
    expect(registration.status).toBe(201);
    const registrationBody = await registration.json() as { registration: { reference: string; status: string } };
    expect(registrationBody.registration.reference).toHaveLength(36);
    expect(registrationBody.registration.status).toBe('pending');

    const lookup = await app.request(
      `/api/v1/public/events/public-test-event/registration/${registrationBody.registration.reference}`,
      {}, { APP_ENV: 'test', DB: database as unknown as D1Database },
    );
    expect(lookup.status).toBe(200);
    const lookupBody = await lookup.json() as { registration: { fullName: string; eventTitle: string } };
    expect(lookupBody.registration.fullName).toBe('Test Participant');
    expect(lookupBody.registration.eventTitle).toBe('Public Test Event');
  });
  it('hides public event details when the organization subscription is expired', async () => {
    const response = await createApp().request('/api/v1/public/events/public-test-event', {}, {
      APP_ENV: 'test',
      DB: createDatabase('expired', '2000-01-01T00:00:00.000Z') as unknown as D1Database,
    });
    expect(response.status).toBe(404);
  });

  it('rejects public registration when the organization subscription is expired', async () => {
    const response = await createApp().request('/api/v1/public/events/public-test-event/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Test Participant', email: 'participant@example.com',
        contactNumber: '', affiliation: 'Test University', category: 'Bachelor', teamName: 'Team A',
      }),
    }, {
      APP_ENV: 'test',
      DB: createDatabase('expired', '2000-01-01T00:00:00.000Z') as unknown as D1Database,
    });
    expect(response.status).toBe(404);
  });

  it('blocks public registration-reference lookup when the organization subscription is expired', async () => {
    const reference = '1234567890123456';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reference));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    expect(hash).toHaveLength(64);
    const response = await createApp().request(
      `/api/v1/public/events/public-test-event/registration/${reference}`,
      {},
      {
        APP_ENV: 'test',
        DB: createDatabase('expired', '2000-01-01T00:00:00.000Z') as unknown as D1Database,
      },
    );
    expect(response.status).toBe(404);
  });

});
