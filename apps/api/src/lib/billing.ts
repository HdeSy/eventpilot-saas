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
  const trialEnd = row.trial_ends_at ? new Date(String(row.trial_ends_at)) : null;
  const periodEndAt = new Date(String(row.current_period_end));
  const graceEnd = row.grace_ends_at ? new Date(String(row.grace_ends_at)) : null;

  if (row.status === 'trialing' && trialEnd && trialEnd.getTime() <= now.getTime()) {
    await db.prepare(
      `UPDATE organization_subscriptions
       SET plan_id = 'plan_free', status = 'expired', updated_at = ?
       WHERE organization_id = ? AND status = 'trialing'`,
    ).bind(now.toISOString(), organizationId).run();
    return { ...row, plan_id: 'plan_free', plan_code: 'free', plan_name: 'Free', max_members: 3, registrations_per_month: 100, storage_mb: 100, api_calls_per_day: 0, features_json: '["event_management","public_registration","basic_reports"]', status: 'expired' };
  }

  if (row.status === 'active' && periodEndAt.getTime() <= now.getTime()) {
    if (Number(row.cancel_at_period_end) === 1) {
      await db.prepare(
        `UPDATE organization_subscriptions SET plan_id='plan_free', status='canceled', canceled_at=?, updated_at=?
         WHERE organization_id=? AND status='active'`,
      ).bind(now.toISOString(), now.toISOString(), organizationId).run();
      return { ...row, plan_id: 'plan_free', plan_code: 'free', plan_name: 'Free', max_members: 3, registrations_per_month: 100, storage_mb: 100, api_calls_per_day: 0, features_json: '["event_management","public_registration","basic_reports"]', status: 'canceled' };
    }
    const grace = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(
      `UPDATE organization_subscriptions SET status='past_due', grace_ends_at=?, updated_at=?
       WHERE organization_id=? AND status='active'`,
    ).bind(grace, now.toISOString(), organizationId).run();
    return { ...row, status: 'past_due', grace_ends_at: grace };
  }

  if (row.status === 'past_due' && graceEnd && graceEnd.getTime() <= now.getTime()) {
    await db.prepare(
      `UPDATE organization_subscriptions SET plan_id='plan_free', status='suspended', updated_at=?
       WHERE organization_id=? AND status='past_due'`,
    ).bind(now.toISOString(), organizationId).run();
    return { ...row, plan_id: 'plan_free', plan_code: 'free', plan_name: 'Free', max_members: 3, registrations_per_month: 100, storage_mb: 100, api_calls_per_day: 0, features_json: '["event_management","public_registration","basic_reports"]', status: 'suspended' };
  }

  return row;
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
