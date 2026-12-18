export type BillingCycle = 'monthly' | 'annual';

export type PlanRow = {
  id: string;
  code: 'free' | 'trial' | 'standard' | 'premium';
  name: string;
  monthly_price_php: number;
  annual_price_php: number;
  max_members: number;
  registrations_per_month: number;
  storage_mb: number;
  api_calls_per_day: number;
  features_json: string;
  max_active_events: number;
  max_participants_per_event: number;
  max_competition_categories: number;
  max_judges_per_event: number;
  max_certificates: number;
  max_saved_templates: number;
  live_results_enabled: number;
  csv_export_enabled: number;
  reports_level: 'none' | 'basic' | 'standard' | 'advanced';
};

export type SubscriptionRow = {
  id: string;
  organization_id: string;
  plan_id: string;
  status: string;
  billing_cycle: BillingCycle;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  current_period_start: string;
  current_period_end: string;
  grace_ends_at: string | null;
  cancel_at_period_end: number;
};

export function periodKey(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

export function periodEnd(start: Date, cycle: BillingCycle) {
  const target = new Date(start);
  const originalDay = target.getUTCDate();
  target.setUTCDate(1);
  if (cycle === 'annual') target.setUTCFullYear(target.getUTCFullYear() + 1);
  else target.setUTCMonth(target.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(originalDay, lastDay));
  return target;
}

export async function effectiveSubscription(db: D1Database, organizationId: string) {
  const row = await db.prepare(
    `SELECT s.id, s.organization_id, s.plan_id, s.status, s.billing_cycle, s.trial_started_at,
      s.trial_ends_at, s.current_period_start, s.current_period_end, s.grace_ends_at,
      s.cancel_at_period_end, p.code AS plan_code, p.name AS plan_name,
      p.max_members, p.registrations_per_month, p.storage_mb, p.api_calls_per_day, p.features_json,
      p.max_active_events, p.max_participants_per_event, p.max_competition_categories,
      p.max_judges_per_event, p.max_certificates, p.max_saved_templates,
      p.live_results_enabled, p.csv_export_enabled, p.reports_level
     FROM organization_subscriptions s
     JOIN subscription_plans p ON p.id = s.plan_id
     WHERE s.organization_id = ?`,
  ).bind(organizationId).first<Record<string, unknown>>();

  if (!row) return null;
  const now = new Date();
  const nowIso = now.toISOString();
  const trialEnd = row.trial_ends_at ? new Date(String(row.trial_ends_at)) : null;
  const periodEndAt = new Date(String(row.current_period_end));

  if (row.status === 'trialing' && (!trialEnd || !Number.isFinite(trialEnd.getTime()) || trialEnd.getTime() <= now.getTime())) {
    await db.prepare(
      `UPDATE organization_subscriptions
       SET plan_id = 'plan_free', status = 'expired', updated_at = ?
       WHERE organization_id = ? AND status = 'trialing'`,
    ).bind(nowIso, organizationId).run();
    return { ...row, plan_id: 'plan_free', plan_code: 'free', plan_name: 'Free', status: 'expired' };
  }

  if (row.status === 'active' && (!Number.isFinite(periodEndAt.getTime()) || periodEndAt.getTime() <= now.getTime())) {
    await db.prepare(
      `UPDATE organization_subscriptions
       SET plan_id = 'plan_free', status = 'expired', grace_ends_at = NULL, canceled_at = ?, updated_at = ?
       WHERE organization_id = ? AND status = 'active'`,
    ).bind(nowIso, nowIso, organizationId).run();
    return { ...row, plan_id: 'plan_free', plan_code: 'free', plan_name: 'Free', status: 'expired', grace_ends_at: null };
  }

  // past_due, canceled, expired, and suspended subscriptions are never granted
  // organization-data access. Renewal is handled by the owner-only billing routes.
  return row;
}

export function subscriptionAllowsAccess(subscription: Record<string, unknown> | null, now = new Date()) {
  if (!subscription) return false;
  if (subscription.status === 'trialing') {
    const end = subscription.trial_ends_at ? new Date(String(subscription.trial_ends_at)) : null;
    return Boolean(end && Number.isFinite(end.getTime()) && end.getTime() > now.getTime());
  }
  if (subscription.status === 'active') {
    const end = new Date(String(subscription.current_period_end));
    return Number.isFinite(end.getTime()) && end.getTime() > now.getTime();
  }
  return false;
}

export function publicPlan(row: PlanRow) {
  return {
    code: row.code,
    name: row.name,
    monthlyPricePhp: row.monthly_price_php,
    annualPricePhp: row.annual_price_php,
    maxMembers: row.max_members,
    registrationsPerMonth: row.registrations_per_month,
    storageMb: row.storage_mb,
    apiCallsPerDay: row.api_calls_per_day,
    features: JSON.parse(row.features_json) as string[],
    entitlements: {
      maxActiveEvents: row.max_active_events,
      maxParticipantsPerEvent: row.max_participants_per_event,
      maxCompetitionCategories: row.max_competition_categories,
      maxJudgesPerEvent: row.max_judges_per_event,
      maxCertificates: row.max_certificates,
      maxSavedTemplates: row.max_saved_templates,
      liveResults: row.live_results_enabled === 1,
      csvExport: row.csv_export_enabled === 1,
      reportsLevel: row.reports_level,
    },
  };
}

/** Billing state changes and billing records are restricted to the organization owner. */
export function canManageBilling(role: string | null | undefined) {
  return role === 'owner';
}

export type CheckoutClaimSnapshot = {
  request_fingerprint: string;
  processing_token: string;
  response_json: string | null;
  processing_expires_at: string | null;
};

export type CheckoutClaimDisposition = 'owned' | 'replay' | 'recover' | 'in_progress' | 'conflict';

/** Decide whether a checkout retry owns, replays, conflicts with, or may recover a claim. */
export function checkoutClaimDisposition(
  claim: CheckoutClaimSnapshot,
  fingerprint: string,
  processingToken: string,
  nowIso: string,
): CheckoutClaimDisposition {
  if (claim.request_fingerprint !== fingerprint) return 'conflict';
  if (claim.processing_token === processingToken) return 'owned';
  if (claim.response_json) return 'replay';
  if (claim.processing_expires_at && claim.processing_expires_at <= nowIso) return 'recover';
  return 'in_progress';
}
