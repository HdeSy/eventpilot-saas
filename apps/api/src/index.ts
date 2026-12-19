import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { createAuth } from './lib/auth';
import { requireSession } from './middleware/session';
import { requireActiveSubscription } from './middleware/subscription';
import { organizationRoutes } from './routes/organizations';
import { eventRoutes, publicEventRoutes } from './routes/events';
import { competitionRoutes } from './routes/competitions';
import { scoringRoutes } from './routes/scoring';
import { attendanceRoutes, publicAttendanceRoutes } from './routes/attendance';
import { billingRoutes, planRoutes } from './routes/billing';
import { rateLimit } from './lib/rate-limit';
import { superAdminRoutes } from './routes/super-admin';

export type Bindings = {
  APP_ENV: string;
  APP_ORIGIN?: string;
  AUTH_BASE_URL?: string;
  BETTER_AUTH_SECRET?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  DB?: D1Database;
};

export type Variables = {
  requestId: string;
  user: { id: string; name: string; email: string; emailVerified: boolean };
  session: { id: string; userId: string; expiresAt: Date };
  organizationId?: string;
  organizationRole?: string;
};

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use('*', async (c, next) => {
  const requestId = c.req.header('x-request-id') || crypto.randomUUID();
  c.set('requestId', requestId);
  await next();
  c.header('x-request-id', requestId);
});

app.use('*', async (c, next) => {
  const startedAt = performance.now();
  await next();
  console.log(JSON.stringify({ level: 'info', event: 'http_request', requestId: c.get('requestId'), method: c.req.method, path: new URL(c.req.url).pathname, status: c.res.status, durationMs: Math.round((performance.now() - startedAt) * 100) / 100, timestamp: new Date().toISOString() }));
});
app.use('*', secureHeaders());
app.use(
  '/api/*',
  cors({
    origin: (origin, c) => {
      const allowedOrigin = c.env.APP_ORIGIN || 'http://localhost:5173';
      return origin === allowedOrigin ? origin : '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'Idempotency-Key'],
    credentials: true,
    maxAge: 600,
  }),
);

app.get('/health/live', (c) => c.json({ status: 'ok', application: 'eventpilot-api', requestId: c.get('requestId'), timestamp: new Date().toISOString() }));

const readinessHandler = async (c: Context<{ Bindings: Bindings; Variables: Variables }>) => {
  if (!c.env.DB) return c.json({ status: 'not_ready', application: 'eventpilot-api', database: 'not_configured', requestId: c.get('requestId'), timestamp: new Date().toISOString() }, 503);
  try {
    await c.env.DB.prepare('SELECT 1 AS ok').first();
    return c.json({ status: 'ready', application: 'eventpilot-api', database: 'connected', requestId: c.get('requestId'), timestamp: new Date().toISOString() });
  } catch {
    return c.json({ status: 'not_ready', application: 'eventpilot-api', database: 'error', requestId: c.get('requestId'), timestamp: new Date().toISOString() }, 503);
  }
};
app.get('/health/ready', readinessHandler);
app.get('/health', readinessHandler);

app.use('/api/auth/*', rateLimit({ scope: 'auth', limit: 10, windowSeconds: 60 }));
app.use('/api/v1/public/events/*/register', rateLimit({ scope: 'public-registration', limit: 5, windowSeconds: 600 }));
app.use('/api/v1/public/events/*', rateLimit({ scope: 'public-events', limit: 60, windowSeconds: 60 }));
app.use('/api/v1/organizations/*/invitations', async (c, next) => {
  if (c.req.method !== 'POST') return next();
  return rateLimit({ scope: 'invitation-email', limit: 10, windowSeconds: 3600 })(c, next);
});
app.use('/api/v1/organizations/*/invitations/*/resend', async (c, next) => {
  if (c.req.method !== 'POST') return next();
  return rateLimit({ scope: 'invitation-email-resend', limit: 5, windowSeconds: 3600 })(c, next);
});

app.on(['GET', 'POST'], '/api/auth/*', (c) => {
  if (!c.env.DB || !c.env.BETTER_AUTH_SECRET) {
    return c.json({ error: { code: 'AUTH_NOT_CONFIGURED', message: 'Authentication is not configured.' } }, 503);
  }
  const auth = createAuth(c.env, new URL(c.req.url).origin);
  return auth.handler(c.req.raw);
});

app.get('/api/v1', (c) => c.json({ name: 'EventPilot API', version: 'v1', status: 'ready' }));

app.use('/api/v1/organizations', requireSession);
app.use('/api/v1/organizations/*', requireSession);
app.use('/api/v1/organizations/:organizationId/*', async (c, next) => {
  // Invitation acceptance has no organization ID in its URL; its handler validates
  // the invitation's organization subscription after resolving the token.
  if (c.req.path === '/api/v1/organizations/invitations/accept') return next();
  return requireActiveSubscription(c, next);
});
app.route('/api/v1/organizations', organizationRoutes);
app.route('/api/v1/organizations', billingRoutes);
app.route('/api/v1/plans', planRoutes);
app.route('/api/v1', eventRoutes);
app.route('/api/v1', competitionRoutes);
app.route('/api/v1', scoringRoutes);
app.route('/api/v1', attendanceRoutes);
app.use('/api/v1/super-admin/*', requireSession);
app.route('/api/v1/super-admin', superAdminRoutes);
app.route('/api/v1/public/events', publicAttendanceRoutes);
app.route('/api/v1/public/events', publicEventRoutes);

app.notFound((c) =>
  c.json({ error: { code: 'NOT_FOUND', message: 'The requested resource was not found.' } }, 404),
);

app.onError((error, c) => {
  console.error(JSON.stringify({ level: 'error', event: 'unhandled_api_error', requestId: c.get('requestId'), errorName: error.name, message: error.message, timestamp: new Date().toISOString() }));
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } }, 500);
});

export default app;
