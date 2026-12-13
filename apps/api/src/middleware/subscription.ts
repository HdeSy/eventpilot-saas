import type { MiddlewareHandler } from 'hono';
import type { Bindings, Variables } from '../index';
import { effectiveSubscription } from '../lib/billing';

const billingOnlyPath = /^\/api\/v1\/organizations\/[^/]+\/(subscription|invoices|checkout|cancel|reactivate)$/;

export const requireActiveSubscription: MiddlewareHandler<{ Bindings: Bindings; Variables: Variables }> = async (c, next) => {
  const database = c.env.DB;
  if (!database) {
    return c.json({ error: { code: 'DATABASE_NOT_CONFIGURED', message: 'The database is not configured.' } }, 503);
  }

  const organizationId = c.req.param('organizationId');
  if (!organizationId) return next();

  const member = await database.prepare(
    'SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?',
  ).bind(organizationId, c.get('user').id).first<{ role: string }>();

  // Let the route handler retain its existing tenant-not-found response.
  if (!member) return next();

  const subscription = await effectiveSubscription(database, organizationId);
  const now = Date.now();
  const hasValidTrial = subscription?.status === 'trialing'
    && Boolean(subscription.trial_ends_at)
    && new Date(String(subscription.trial_ends_at)).getTime() > now;
  const hasValidPaidPeriod = subscription?.status === 'active'
    && new Date(String(subscription.current_period_end)).getTime() > now;
  if (hasValidTrial || hasValidPaidPeriod) return next();

  const path = new URL(c.req.url).pathname;
  const ownerBillingAccess = member.role === 'owner' && billingOnlyPath.test(path);
  if (ownerBillingAccess) return next();

  return c.json({
    error: {
      code: 'SUBSCRIPTION_REQUIRED',
      message: 'This organization subscription has expired or is inactive. The organization owner must renew the subscription to restore access.',
      subscriptionStatus: subscription?.status ?? 'missing',
      billingAccess: member.role === 'owner',
    },
  }, 403);
};
