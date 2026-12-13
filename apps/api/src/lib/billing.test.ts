import { describe, expect, it } from 'vitest';
import { periodEnd, periodKey, publicPlan, type PlanRow } from './billing';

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
});
