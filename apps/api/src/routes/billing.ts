import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Bindings, Variables } from '../index';
import { effectiveSubscription, periodEnd, publicPlan, canManageBilling, checkoutClaimDisposition, type BillingCycle, type PlanRow } from '../lib/billing';

type BillingContext = Context<{ Bindings: Bindings; Variables: Variables }>;
export const planRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
export const billingRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function db(c: BillingContext) {
  if (!c.env.DB) throw new Error('D1 database binding is not configured.');
  return c.env.DB;
}
async function membership(c: BillingContext, organizationId: string) {
  return db(c).prepare('SELECT role FROM organization_members WHERE organization_id=? AND user_id=?')
    .bind(organizationId, c.get('user').id).first<{ role: string }>();
}

planRoutes.get('/', async (c) => {
  const plans = await db(c).prepare("SELECT * FROM subscription_plans WHERE is_active=1 AND code IN ('trial','standard','premium') ORDER BY monthly_price_php")
    .all<PlanRow>();
  return c.json({ currency: 'PHP', plans: plans.results.map(publicPlan) });
});

billingRoutes.get('/:organizationId/subscription', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManageBilling(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only the organization owner can view subscription details.' } }, 403);
  const subscription = await effectiveSubscription(db(c), organizationId);
  if (!subscription) return c.json({ error: { code: 'SUBSCRIPTION_NOT_FOUND', message: 'No subscription is configured.' } }, 404);
  return c.json({ subscription });
});

billingRoutes.get('/:organizationId/usage', async (c) => {
  const organizationId = c.req.param('organizationId');
  if (!await membership(c, organizationId)) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  const subscription = await effectiveSubscription(db(c), organizationId);
  if (!subscription) return c.json({ error: { code: 'SUBSCRIPTION_NOT_FOUND', message: 'No subscription is configured.' } }, 404);
  const month = new Date().toISOString().slice(0, 7);
  const [members, registrations, counters] = await Promise.all([
    db(c).prepare('SELECT COUNT(*) AS total FROM organization_members WHERE organization_id=?').bind(organizationId).first<{ total: number }>(),
    db(c).prepare(`SELECT COUNT(*) AS total FROM event_registrations r JOIN events e ON e.id=r.event_id
      WHERE e.organization_id=? AND substr(r.registered_at,1,7)=?`).bind(organizationId, month).first<{ total: number }>(),
    db(c).prepare('SELECT metric, period_key, quantity FROM usage_counters WHERE organization_id=? ORDER BY period_key DESC').bind(organizationId).all(),
  ]);
  return c.json({
    period: month,
    plan: String(subscription.plan_code),
    usage: {
      members: { used: Number(members?.total ?? 0), limit: Number(subscription.max_members) },
      registrations: { used: Number(registrations?.total ?? 0), limit: Number(subscription.registrations_per_month) },
      storageMb: { used: 0, limit: Number(subscription.storage_mb) },
      apiCallsToday: { used: 0, limit: Number(subscription.api_calls_per_day) },
    },
    counters: counters.results,
  });
});

billingRoutes.get('/:organizationId/invoices', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManageBilling(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only the organization owner can view billing invoices.' } }, 403);
  const result = await db(c).prepare(
    'SELECT id, plan_code, billing_cycle, amount_php, status, reference_code, description, issued_at, paid_at FROM subscription_invoices WHERE organization_id=? ORDER BY issued_at DESC LIMIT 100',
  ).bind(organizationId).all();
  return c.json({ invoices: result.results, currency: 'PHP' });
});

const checkoutSchema = z.object({
  planCode: z.enum(['standard', 'premium']),
  billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
});
billingRoutes.post('/:organizationId/checkout', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManageBilling(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only the organization owner can manage subscriptions and billing.' } }, 403);

  const idempotencyKey = c.req.header('Idempotency-Key')?.trim();
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    return c.json({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Provide an Idempotency-Key header between 8 and 128 characters.' } }, 400);
  }
  const parsed = checkoutSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } }, 400);

  const database = db(c);
  const plan = await database.prepare('SELECT * FROM subscription_plans WHERE code=? AND is_active=1')
    .bind(parsed.data.planCode).first<PlanRow>();
  if (!plan) return c.json({ error: { code: 'PLAN_NOT_FOUND', message: 'Selected plan is unavailable.' } }, 404);
  const current = await database.prepare('SELECT id FROM organization_subscriptions WHERE organization_id=?')
    .bind(organizationId).first<{ id: string }>();
  if (!current) return c.json({ error: { code: 'SUBSCRIPTION_NOT_FOUND', message: 'Subscription is not initialized.' } }, 404);

  const fingerprint = JSON.stringify({ planCode: parsed.data.planCode, billingCycle: parsed.data.billingCycle });
  const processingToken = crypto.randomUUID();
  const now = new Date();
  const nowIso = now.toISOString();
  const claimExpiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
  await database.prepare(`INSERT OR IGNORE INTO checkout_idempotency
    (organization_id, idempotency_key, request_fingerprint, processing_token, created_at, processing_expires_at)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(organizationId, idempotencyKey, fingerprint, processingToken, nowIso, claimExpiresAt).run();

  let claim = await database.prepare(`SELECT request_fingerprint, processing_token, response_json, processing_expires_at
    FROM checkout_idempotency WHERE organization_id=? AND idempotency_key=?`)
    .bind(organizationId, idempotencyKey)
    .first<{ request_fingerprint: string; processing_token: string; response_json: string | null; processing_expires_at: string | null }>();
  if (!claim) return c.json({ error: { code: 'CHECKOUT_CLAIM_FAILED', message: 'Checkout could not be reserved. Please retry.' } }, 503);
  let disposition = checkoutClaimDisposition(claim, fingerprint, processingToken, nowIso);
  if (disposition === 'conflict') {
    return c.json({ error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'This idempotency key was already used for a different checkout request.' } }, 409);
  }
  if (disposition === 'recover') {
    // Recover a claim abandoned by a crashed worker. The conditional UPDATE makes
    // lease takeover atomic so only one retry can become the new processor.
    await database.prepare(`UPDATE checkout_idempotency
      SET processing_token=?, created_at=?, processing_expires_at=?
      WHERE organization_id=? AND idempotency_key=? AND request_fingerprint=?
        AND response_json IS NULL AND processing_expires_at <= ?`)
      .bind(processingToken, nowIso, claimExpiresAt, organizationId, idempotencyKey, fingerprint, nowIso).run();
    claim = await database.prepare(`SELECT request_fingerprint, processing_token, response_json, processing_expires_at
      FROM checkout_idempotency WHERE organization_id=? AND idempotency_key=?`)
      .bind(organizationId, idempotencyKey)
      .first<{ request_fingerprint: string; processing_token: string; response_json: string | null; processing_expires_at: string | null }>();
    if (!claim) return c.json({ error: { code: 'CHECKOUT_CLAIM_FAILED', message: 'Checkout could not be reserved. Please retry.' } }, 503);
  }
  disposition = checkoutClaimDisposition(claim, fingerprint, processingToken, nowIso);
  if (disposition === 'conflict') {
    return c.json({ error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'This idempotency key was already used for a different checkout request.' } }, 409);
  }
  if (disposition === 'replay') return c.json(JSON.parse(claim.response_json!));
  if (disposition !== 'owned') {
    return c.json({ error: { code: 'CHECKOUT_IN_PROGRESS', message: 'A checkout with this key is still processing. Retry with the same key shortly.' } }, 409);
  }

  const end = periodEnd(now, parsed.data.billingCycle as BillingCycle);
  const amount = parsed.data.billingCycle === 'annual' ? plan.annual_price_php : plan.monthly_price_php;
  const invoiceId = crypto.randomUUID();
  const reference = `SIM-${now.getTime()}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
  const description = `Simulated ${parsed.data.billingCycle} subscription for ${plan.name}`;
  const responseBody = {
    message: 'Simulated checkout completed. No real payment was processed.',
    paymentMode: 'simulation',
    subscription: { plan: plan.code, status: 'active', billingCycle: parsed.data.billingCycle, currentPeriodEnd: end.toISOString() },
    invoice: { id: invoiceId, referenceCode: reference, amountPhp: amount, status: 'simulated_paid' },
  };
  try {
    const batchResults = await database.batch([
      database.prepare(`UPDATE organization_subscriptions SET plan_id=?, status='active', billing_cycle=?,
        current_period_start=?, current_period_end=?, trial_started_at=NULL, trial_ends_at=NULL,
        grace_ends_at=NULL, cancel_at_period_end=0, canceled_at=NULL, updated_at=?
        WHERE organization_id=? AND EXISTS (
          SELECT 1 FROM checkout_idempotency WHERE organization_id=? AND idempotency_key=?
            AND processing_token=? AND response_json IS NULL
        )`)
        .bind(plan.id, parsed.data.billingCycle, nowIso, end.toISOString(), nowIso, organizationId,
          organizationId, idempotencyKey, processingToken),
      database.prepare(`INSERT INTO subscription_invoices
        (id, organization_id, subscription_id, plan_code, billing_cycle, amount_php, status, reference_code, description, issued_at, paid_at)
        SELECT ?, ?, ?, ?, ?, ?, 'simulated_paid', ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM checkout_idempotency WHERE organization_id=? AND idempotency_key=?
            AND processing_token=? AND response_json IS NULL
        )`)
        .bind(invoiceId, organizationId, current.id, plan.code, parsed.data.billingCycle, amount, reference, description, nowIso, nowIso,
          organizationId, idempotencyKey, processingToken),
      database.prepare(`UPDATE checkout_idempotency SET response_json=?, completed_at=?, processing_expires_at=NULL
        WHERE organization_id=? AND idempotency_key=? AND processing_token=? AND response_json IS NULL`)
        .bind(JSON.stringify(responseBody), nowIso, organizationId, idempotencyKey, processingToken),
    ]);
    if (!batchResults[0]?.meta.changes) {
      return c.json({ error: { code: 'CHECKOUT_CLAIM_LOST', message: 'Checkout ownership changed. Retry with the same idempotency key.' } }, 409);
    }
  } catch (error) {
    await database.prepare('DELETE FROM checkout_idempotency WHERE organization_id=? AND idempotency_key=? AND processing_token=?')
      .bind(organizationId, idempotencyKey, processingToken).run();
    throw error;
  }
  return c.json(responseBody, 200);
});

billingRoutes.post('/:organizationId/cancel', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManageBilling(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only the organization owner can manage subscriptions and billing.' } }, 403);
  const subscription = await effectiveSubscription(db(c), organizationId);
  if (!subscription) return c.json({ error: { code: 'SUBSCRIPTION_NOT_FOUND', message: 'Subscription not found.' } }, 404);
  if (subscription.status === 'trialing') {
    await db(c).prepare(`UPDATE organization_subscriptions SET plan_id='plan_free', status='canceled',
      canceled_at=?, cancel_at_period_end=0, updated_at=? WHERE organization_id=?`)
      .bind(new Date().toISOString(), new Date().toISOString(), organizationId).run();
    return c.json({ canceled: true, effectiveImmediately: true, plan: 'free' });
  }
  if (subscription.status !== 'active') return c.json({ error: { code: 'SUBSCRIPTION_NOT_ACTIVE', message: 'Only an active subscription can be canceled.' } }, 409);
  await db(c).prepare('UPDATE organization_subscriptions SET cancel_at_period_end=1, updated_at=? WHERE organization_id=?')
    .bind(new Date().toISOString(), organizationId).run();
  return c.json({ canceled: true, effectiveImmediately: false, currentPeriodEnd: subscription.current_period_end });
});

billingRoutes.post('/:organizationId/reactivate', async (c) => {
  const organizationId = c.req.param('organizationId');
  const member = await membership(c, organizationId);
  if (!member) return c.json({ error: { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' } }, 404);
  if (!canManageBilling(member.role)) return c.json({ error: { code: 'FORBIDDEN', message: 'Only the organization owner can manage subscriptions and billing.' } }, 403);
  const result = await db(c).prepare(`UPDATE organization_subscriptions SET cancel_at_period_end=0, updated_at=?
    WHERE organization_id=? AND status='active' AND cancel_at_period_end=1`)
    .bind(new Date().toISOString(), organizationId).run();
  if (!result.meta.changes) return c.json({ error: { code: 'NOT_REACTIVATABLE', message: 'No scheduled cancellation was found.' } }, 409);
  return c.json({ reactivated: true });
});
