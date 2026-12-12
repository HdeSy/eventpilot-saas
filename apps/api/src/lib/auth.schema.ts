import { betterAuth } from 'better-auth';

/**
 * Static configuration used only by the Better Auth CLI to generate the
 * SQLite schema. Keep these options aligned with createAuth() in auth.ts.
 * This file is not imported by the Worker at runtime and has no D1 binding.
 */
export const authSchemaConfig = betterAuth({
  appName: 'EventPilot',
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
