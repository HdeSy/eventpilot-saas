import { betterAuth } from 'better-auth';
import type { Bindings } from '../index';

export function createAuth(env: Bindings, requestOrigin: string) {
  if (!env.DB) throw new Error('D1 database binding is not configured.');
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error('BETTER_AUTH_SECRET must be configured with at least 32 characters.');
  }

  if (env.APP_ENV === 'production' && !env.APP_ORIGIN) {
    throw new Error('APP_ORIGIN must be configured in production.');
  }

  return betterAuth({
    appName: 'EventPilot',
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.AUTH_BASE_URL || env.APP_ORIGIN || requestOrigin,
    trustedOrigins: [env.APP_ORIGIN || 'http://localhost:5173'],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
  });
}
