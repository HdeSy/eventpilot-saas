import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Bindings, Variables } from '../index';
import { rateLimit } from './rate-limit';

function makeDatabase() {
  const buckets = new Map<string, { count: number; started: number }>();
  return {
    prepare: (_sql: string) => {
      let values: unknown[] = [];
      const statement = {
        bind: (...args: unknown[]) => { values = args; return statement; },
        first: async () => {
          const key = String(values[0]);
          const now = Number(values[1]);
          const existing = buckets.get(key);
          const next = !existing || existing.started + 60 <= now
            ? { count: 1, started: now }
            : { count: existing.count + 1, started: existing.started };
          buckets.set(key, next);
          return { request_count: next.count };
        },
        run: async () => ({ meta: { changes: 0 } }),
      };
      return statement;
    },
  } as unknown as D1Database;
}

function createApp() {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  app.use('/limited', rateLimit({ scope: 'test', limit: 10, windowSeconds: 60 }));
  app.get('/limited', (c) => c.json({ ok: true }));
  return app;
}

describe('D1-backed rate limiting', () => {
  it('allows requests within the limit and rejects the next request', async () => {
    const app = createApp();
    const env = { APP_ENV: 'test', BETTER_AUTH_SECRET: 's'.repeat(40), DB: makeDatabase() };
    for (let index = 0; index < 10; index += 1) {
      const response = await app.request('/limited', {
        headers: { 'cf-connecting-ip': '203.0.113.10' },
      }, env);
      expect(response.status).toBe(200);
    }

    const blocked = await app.request('/limited', {
      headers: { 'cf-connecting-ip': '203.0.113.10' },
    }, env);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
  });

  it('keeps rate-limit buckets separate by client IP', async () => {
    const app = createApp();
    const env = { APP_ENV: 'test', BETTER_AUTH_SECRET: 's'.repeat(40), DB: makeDatabase() };
    for (let index = 0; index < 10; index += 1) {
      await app.request('/limited', { headers: { 'cf-connecting-ip': '203.0.113.10' } }, env);
    }
    const otherClient = await app.request('/limited', {
      headers: { 'cf-connecting-ip': '203.0.113.11' },
    }, env);
    expect(otherClient.status).toBe(200);
  });

  it('fails closed when the database or secret is unavailable', async () => {
    const app = createApp();
    const response = await app.request('/limited', {}, { APP_ENV: 'test' });
    expect(response.status).toBe(503);
  });
});
