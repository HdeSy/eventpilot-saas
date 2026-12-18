import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Bindings, Variables } from '../index';
import { billingRoutes } from './billing';

function appForRole(role: string) {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', { id: 'user-1', name: 'Test User', email: 'test@example.com', emailVerified: true });
    await next();
  });
  app.route('/api/v1/organizations', billingRoutes);
  const statement = {
    bind: () => statement,
    first: async () => ({ role }),
  };
  const DB = { prepare: () => statement } as unknown as D1Database;
  return { app, env: { APP_ENV: 'test', DB } };
}

const deniedRoles = ['admin', 'event_manager', 'judge', 'member', 'participant'];
const billingEndpoints = [
  ['GET', '/api/v1/organizations/org-1/subscription'],
  ['GET', '/api/v1/organizations/org-1/invoices'],
  ['POST', '/api/v1/organizations/org-1/checkout'],
  ['POST', '/api/v1/organizations/org-1/cancel'],
  ['POST', '/api/v1/organizations/org-1/reactivate'],
] as const;

describe('billing routes enforce organization-owner-only access', () => {
  for (const role of deniedRoles) {
    for (const [method, path] of billingEndpoints) {
      it(`denies ${role} from ${method} ${path}`, async () => {
        const { app, env } = appForRole(role);
        const response = await app.request(path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: method === 'POST' ? JSON.stringify({ planCode: 'standard', billingCycle: 'monthly' }) : undefined,
        }, env);
        expect(response.status).toBe(403);
        const body = await response.json() as { error?: { code?: string } };
        expect(body.error?.code).toBe('FORBIDDEN');
      });
    }
  }
});
