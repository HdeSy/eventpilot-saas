import type { MiddlewareHandler } from 'hono';
import type { Bindings, Variables } from '../index';
import { createAuth } from '../lib/auth';

export const requireSession: MiddlewareHandler<{ Bindings: Bindings; Variables: Variables }> = async (c, next) => {
  if (!c.env.DB || !c.env.BETTER_AUTH_SECRET) {
    return c.json({ error: { code: 'AUTH_NOT_CONFIGURED', message: 'Authentication is not configured.' } }, 503);
  }

  const auth = createAuth(c.env, new URL(c.req.url).origin);
  const result = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!result?.user || !result.session) {
    return c.json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in to continue.' } }, 401);
  }

  c.set('user', {
    id: result.user.id,
    name: result.user.name,
    email: result.user.email,
    emailVerified: result.user.emailVerified,
  });
  c.set('session', {
    id: result.session.id,
    userId: result.session.userId,
    expiresAt: result.session.expiresAt,
  });
  await next();
};
