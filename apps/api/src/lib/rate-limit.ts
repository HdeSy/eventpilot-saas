import type { MiddlewareHandler } from 'hono';
import type { Bindings, Variables } from '../index';

type RateLimitOptions = {
  scope: string;
  limit: number;
  windowSeconds: number;
};

export function rateLimit(options: RateLimitOptions): MiddlewareHandler<{ Bindings: Bindings; Variables: Variables }> {
  return async (c, next) => {
    if (!c.env.DB || !c.env.BETTER_AUTH_SECRET) {
      return c.json({ error: { code: 'RATE_LIMIT_UNAVAILABLE', message: 'Request protection is not configured.' } }, 503);
    }

    const now = Math.floor(Date.now() / 1000);
    const ip = c.req.header('cf-connecting-ip') || 'unknown';
    const scope = `${options.scope}:${c.req.method}:${c.req.path}:${ip}`;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`${c.env.BETTER_AUTH_SECRET}:${scope}`),
    );
    const keyHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const resetAt = now + options.windowSeconds;

    const result = await c.env.DB.prepare(`
      INSERT INTO request_rate_limits (key_hash, request_count, window_started_at, expires_at)
      VALUES (?, 1, ?, ?)
      ON CONFLICT(key_hash) DO UPDATE SET
        request_count = CASE
          WHEN request_rate_limits.window_started_at + ? <= ? THEN 1
          ELSE request_rate_limits.request_count + 1
        END,
        window_started_at = CASE
          WHEN request_rate_limits.window_started_at + ? <= ? THEN ?
          ELSE request_rate_limits.window_started_at
        END,
        expires_at = CASE
          WHEN request_rate_limits.window_started_at + ? <= ? THEN ?
          ELSE request_rate_limits.expires_at
        END
      RETURNING request_count
    `).bind(
      keyHash, now, resetAt,
      options.windowSeconds, now,
      options.windowSeconds, now, now,
      options.windowSeconds, now, resetAt,
    ).first<{ request_count: number }>();

    const count = Number(result?.request_count ?? options.limit + 1);
    // Opportunistically remove expired hashed buckets without storing raw IP addresses.
    if (crypto.getRandomValues(new Uint8Array(1))[0] === 0) {
      await c.env.DB.prepare('DELETE FROM request_rate_limits WHERE expires_at <= ?').bind(now).run();
    }
    c.header('X-RateLimit-Limit', String(options.limit));
    c.header('X-RateLimit-Remaining', String(Math.max(0, options.limit - count)));
    if (count > options.limit) {
      c.header('Retry-After', String(options.windowSeconds));
      return c.json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
      }, 429);
    }

    await next();
  };
}
