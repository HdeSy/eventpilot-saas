import { describe, expect, it } from 'vitest';
import { periodEnd, periodKey, publicPlan, subscriptionAllowsAccess, canManageBilling, checkoutClaimDisposition, type PlanRow } from './billing';

describe('billing helpers', () => {
  it('uses calendar months for monthly periods', () => {
    const start = new Date('2026-01-31T10:00:00.000Z');
    expect(periodEnd(start, 'monthly').toISOString()).toBe('2026-02-28T10:00:00.000Z');
  });

  it('uses calendar years for annual periods', () => {
    const start = new Date('2024-02-29T10:00:00.000Z');
    expect(periodEnd(start, 'annual').toISOString()).toBe('2025-02-28T10:00:00.000Z');
  });

  it('builds a YYYY-MM usage period key', () => {
    expect(periodKey(new Date('2026-12-12T15:00:00.000Z'))).toBe('2026-12');
  });

  it('maps plan rows into the public API shape and parses features', () => {
    const row: PlanRow = {
      id: 'plan_premium',
      code: 'premium',
      name: 'Premium',
      monthly_price_php: 300,
      annual_price_php: 2999,
      max_members: -1,
      registrations_per_month: 20000,
      storage_mb: 20480,
      api_calls_per_day: 10000,
      features_json: '["events","reports"]',
      max_active_events: -1,
      max_participants_per_event: -1,
      max_competition_categories: -1,
      max_judges_per_event: -1,
      max_certificates: -1,
      max_saved_templates: -1,
      live_results_enabled: 1,
      csv_export_enabled: 1,
      reports_level: 'advanced',
    };
    expect(publicPlan(row)).toEqual({
      code: 'premium',
      name: 'Premium',
      monthlyPricePhp: 300,
      annualPricePhp: 2999,
      maxMembers: -1,
      registrationsPerMonth: 20000,
      storageMb: 20480,
      apiCallsPerDay: 10000,
      features: ['events', 'reports'],
      entitlements: {
        maxActiveEvents: -1,
        maxParticipantsPerEvent: -1,
        maxCompetitionCategories: -1,
        maxJudgesPerEvent: -1,
        maxCertificates: -1,
        maxSavedTemplates: -1,
        liveResults: true,
        csvExport: true,
        reportsLevel: 'advanced',
      },
    });
  });
  it('exposes the distinct Free Trial plan with its own limits', () => {
    const trial: PlanRow = {
      id: 'plan_trial',
      code: 'trial',
      name: 'Free Trial',
      monthly_price_php: 0,
      annual_price_php: 0,
      max_members: 2,
      registrations_per_month: 100,
      storage_mb: 100,
      api_calls_per_day: 0,
      features_json: '["event_management","public_registration","basic_reports"]',
      max_active_events: 1,
      max_participants_per_event: 30,
      max_competition_categories: 1,
      max_judges_per_event: 2,
      max_certificates: 10,
      max_saved_templates: 1,
      live_results_enabled: 0,
      csv_export_enabled: 0,
      reports_level: 'basic',
    };
    expect(publicPlan(trial)).toMatchObject({
      code: 'trial',
      name: 'Free Trial',
      monthlyPricePhp: 0,
      annualPricePhp: 0,
      maxMembers: 2,
      entitlements: {
        maxActiveEvents: 1,
        maxParticipantsPerEvent: 30,
        maxCompetitionCategories: 1,
        maxJudgesPerEvent: 2,
        maxCertificates: 10,
        maxSavedTemplates: 1,
        liveResults: false,
        csvExport: false,
        reportsLevel: 'basic',
      },
    });
  });

});

describe('subscription access policy', () => {
  it('allows an unexpired trial', () => {
    expect(subscriptionAllowsAccess({ status: 'trialing', trial_ends_at: '2099-01-01T00:00:00.000Z' })).toBe(true);
  });

  it('locks an expired or malformed trial', () => {
    expect(subscriptionAllowsAccess({ status: 'trialing', trial_ends_at: '2000-01-01T00:00:00.000Z' })).toBe(false);
    expect(subscriptionAllowsAccess({ status: 'trialing', trial_ends_at: null })).toBe(false);
  });

  it('allows an unexpired paid period and locks it immediately at expiry', () => {
    expect(subscriptionAllowsAccess({ status: 'active', current_period_end: '2099-01-01T00:00:00.000Z' })).toBe(true);
    expect(subscriptionAllowsAccess({ status: 'active', current_period_end: '2000-01-01T00:00:00.000Z' })).toBe(false);
  });

  it('never grants organization-data access to terminal or past-due states', () => {
    for (const status of ['past_due', 'canceled', 'expired', 'suspended', 'missing']) {
      expect(subscriptionAllowsAccess({ status, current_period_end: '2099-01-01T00:00:00.000Z' })).toBe(false);
    }
    expect(subscriptionAllowsAccess(null)).toBe(false);
  });
});

describe('billing authorization policy', () => {
  it('allows only the organization owner to manage billing', () => {
    expect(canManageBilling('owner')).toBe(true);
    for (const role of ['admin', 'event_manager', 'judge', 'member', 'participant', '', null, undefined]) {
      expect(canManageBilling(role)).toBe(false);
    }
  });
});

describe('checkout idempotency claim policy', () => {
  const now = '2026-12-19T10:00:00.000Z';
  const fingerprint = JSON.stringify({ planCode: 'standard', billingCycle: 'monthly' });
  const token = 'retry-token';

  it('allows the current processor to continue its own claim', () => {
    expect(checkoutClaimDisposition({
      request_fingerprint: fingerprint, processing_token: token,
      response_json: null, processing_expires_at: '2026-12-19T10:05:00.000Z',
    }, fingerprint, token, now)).toBe('owned');
  });

  it('replays a completed request even when retried with a new token', () => {
    expect(checkoutClaimDisposition({
      request_fingerprint: fingerprint, processing_token: 'old-token',
      response_json: '{"message":"completed"}', processing_expires_at: null,
    }, fingerprint, token, now)).toBe('replay');
  });

  it('permits recovery only after the processing lease expires', () => {
    const claim = {
      request_fingerprint: fingerprint, processing_token: 'old-token',
      response_json: null, processing_expires_at: '2026-12-19T09:59:59.000Z',
    };
    expect(checkoutClaimDisposition(claim, fingerprint, token, now)).toBe('recover');
    expect(checkoutClaimDisposition({
      ...claim, processing_expires_at: '2026-12-19T10:00:01.000Z',
    }, fingerprint, token, now)).toBe('in_progress');
  });

  it('rejects reuse of a key with a different plan or billing cycle', () => {
    expect(checkoutClaimDisposition({
      request_fingerprint: fingerprint, processing_token: 'old-token',
      response_json: null, processing_expires_at: '2026-12-19T09:00:00.000Z',
    }, JSON.stringify({ planCode: 'premium', billingCycle: 'annual' }), token, now)).toBe('conflict');
  });
});
