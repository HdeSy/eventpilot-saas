import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';

type Bindings = {
  APP_ENV: string;
  APP_ORIGIN?: string;
  DB?: D1Database;
};

type Variables = {
  requestId: string;
};

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use('*', async (c, next) => {
  const requestId = c.req.header('x-request-id') || crypto.randomUUID();
  c.set('requestId', requestId);
  await next();
  c.header('x-request-id', requestId);
});

app.use('*', logger());
app.use('*', secureHeaders());
app.use(
  '/api/*',
  cors({
    origin: (origin, c) => {
      const allowedOrigin = c.env.APP_ORIGIN || 'http://localhost:5173';
      return origin === allowedOrigin ? origin : '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
    credentials: true,
    maxAge: 600,
  }),
);

app.get('/health', async (c) => {
  let database: 'connected' | 'not_configured' | 'error' = 'not_configured';

  if (c.env.DB) {
    try {
      await c.env.DB.prepare('SELECT 1 AS ok').first();
      database = 'connected';
    } catch {
      database = 'error';
    }
  }

  const healthy = database !== 'error';
  return c.json(
    {
      status: healthy ? 'ok' : 'degraded',
      application: 'eventpilot-api',
      environment: c.env.APP_ENV || 'unknown',
      database,
      requestId: c.get('requestId'),
      timestamp: new Date().toISOString(),
    },
    healthy ? 200 : 503,
  );
});

app.get('/api/v1', (c) =>
  c.json({
    name: 'EventPilot API',
    version: 'v1',
    status: 'initializing',
  }),
);

app.notFound((c) =>
  c.json({ error: { code: 'NOT_FOUND', message: 'The requested resource was not found.' } }, 404),
);

app.onError((error, c) => {
  // Avoid returning internal exception details to clients.
  console.error('Unhandled API error', {
    requestId: c.get('requestId'),
    message: error.message,
  });
  return c.json(
    { error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } },
    500,
  );
});

export default app;
