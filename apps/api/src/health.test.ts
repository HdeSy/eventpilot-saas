import { describe, expect, it } from 'vitest';
import app from './index';

describe('health endpoints', () => {
  it('reports liveness without requiring D1', async () => {
    const response = await app.request('/health/live', {}, { APP_ENV: 'test' });
    const body = await response.json() as { status: string; requestId: string };
    expect(response.status).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.requestId).toBeTruthy();
  });

  it('reports not-ready when the D1 binding is missing', async () => {
    const response = await app.request('/health/ready', {}, { APP_ENV: 'test' });
    const body = await response.json() as { status: string; database: string };
    expect(response.status).toBe(503);
    expect(body.status).toBe('not_ready');
    expect(body.database).toBe('not_configured');
  });

  it('reports ready when D1 responds to a lightweight query', async () => {
    const database = {
      prepare: () => ({ first: async () => ({ ok: 1 }) }),
    } as unknown as D1Database;
    const response = await app.request('/health/ready', {}, { APP_ENV: 'test', DB: database });
    const body = await response.json() as { status: string; database: string };
    expect(response.status).toBe(200);
    expect(body.status).toBe('ready');
    expect(body.database).toBe('connected');
  });
});
