-- EventPilot Prompt 11.1: distinct trial plan and centralized plan entitlements.
-- Rebuild the three related billing tables so SQLite can safely expand the plan-code
-- constraint while preserving all existing identifiers, invoices, and foreign keys.
-- Existing trialing Standard subscriptions are migrated to Trial; paid subscriptions
-- and their historical invoices remain unchanged.

CREATE TABLE subscription_plans_new (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE CHECK(code IN ('free','trial','standard','premium')),
  name TEXT NOT NULL,
  monthly_price_php INTEGER NOT NULL CHECK(monthly_price_php >= 0),
  annual_price_php INTEGER NOT NULL CHECK(annual_price_php >= 0),
  max_members INTEGER NOT NULL CHECK(max_members = -1 OR max_members >= 1),
  registrations_per_month INTEGER NOT NULL CHECK(registrations_per_month = -1 OR registrations_per_month >= 0),
  storage_mb INTEGER NOT NULL CHECK(storage_mb = -1 OR storage_mb >= 0),
  api_calls_per_day INTEGER NOT NULL CHECK(api_calls_per_day = -1 OR api_calls_per_day >= 0),
  features_json TEXT NOT NULL DEFAULT '[]',
  max_active_events INTEGER NOT NULL DEFAULT 0 CHECK(max_active_events = -1 OR max_active_events >= 0),
  max_participants_per_event INTEGER NOT NULL DEFAULT 0 CHECK(max_participants_per_event = -1 OR max_participants_per_event >= 0),
  max_competition_categories INTEGER NOT NULL DEFAULT 0 CHECK(max_competition_categories = -1 OR max_competition_categories >= 0),
  max_judges_per_event INTEGER NOT NULL DEFAULT 0 CHECK(max_judges_per_event = -1 OR max_judges_per_event >= 0),
  max_certificates INTEGER NOT NULL DEFAULT 0 CHECK(max_certificates = -1 OR max_certificates >= 0),
  max_saved_templates INTEGER NOT NULL DEFAULT 0 CHECK(max_saved_templates = -1 OR max_saved_templates >= 0),
  live_results_enabled INTEGER NOT NULL DEFAULT 0 CHECK(live_results_enabled IN (0,1)),
  csv_export_enabled INTEGER NOT NULL DEFAULT 0 CHECK(csv_export_enabled IN (0,1)),
  reports_level TEXT NOT NULL DEFAULT 'none' CHECK(reports_level IN ('none','basic','standard','advanced')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO subscription_plans_new (
  id, code, name, monthly_price_php, annual_price_php, max_members,
  registrations_per_month, storage_mb, api_calls_per_day, features_json,
  max_active_events, max_participants_per_event, max_competition_categories,
  max_judges_per_event, max_certificates, max_saved_templates,
  live_results_enabled, csv_export_enabled, reports_level, is_active, created_at, updated_at
)
SELECT
  id, code, name,
  CASE code WHEN 'standard' THEN 100 WHEN 'premium' THEN 300 ELSE monthly_price_php END,
  CASE code WHEN 'standard' THEN 999 WHEN 'premium' THEN 2999 ELSE annual_price_php END,
  CASE code WHEN 'standard' THEN 10 ELSE max_members END,
  registrations_per_month, storage_mb, api_calls_per_day, features_json,
  CASE code WHEN 'standard' THEN 5 WHEN 'premium' THEN -1 ELSE 0 END,
  CASE code WHEN 'standard' THEN 500 WHEN 'premium' THEN -1 ELSE 0 END,
  CASE code WHEN 'standard' THEN 5 WHEN 'premium' THEN -1 ELSE 0 END,
  CASE code WHEN 'standard' THEN 10 WHEN 'premium' THEN -1 ELSE 0 END,
  CASE code WHEN 'standard' THEN -1 WHEN 'premium' THEN -1 ELSE 0 END,
  CASE code WHEN 'standard' THEN 5 WHEN 'premium' THEN -1 ELSE 0 END,
  CASE WHEN code IN ('standard','premium') THEN 1 ELSE 0 END,
  CASE WHEN code IN ('standard','premium') THEN 1 ELSE 0 END,
  CASE code WHEN 'standard' THEN 'standard' WHEN 'premium' THEN 'advanced' ELSE 'basic' END,
  is_active, created_at, updated_at
FROM subscription_plans;

INSERT INTO subscription_plans_new (
  id, code, name, monthly_price_php, annual_price_php, max_members,
  registrations_per_month, storage_mb, api_calls_per_day, features_json,
  max_active_events, max_participants_per_event, max_competition_categories,
  max_judges_per_event, max_certificates, max_saved_templates,
  live_results_enabled, csv_export_enabled, reports_level, is_active, created_at, updated_at
) VALUES (
  'plan_trial', 'trial', 'Free Trial', 0, 0, 2, 100, 100, 0,
  '["event_management","public_registration","basic_reports"]',
  1, 30, 1, 2, 10, 1, 0, 0, 'basic', 1, datetime('now'), datetime('now')
);

CREATE TABLE organization_subscriptions_new (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES subscription_plans_new(id),
  status TEXT NOT NULL CHECK(status IN ('trialing','active','past_due','canceled','expired','suspended')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK(billing_cycle IN ('monthly','annual')),
  trial_started_at TEXT,
  trial_ends_at TEXT,
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  grace_ends_at TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK(cancel_at_period_end IN (0,1)),
  canceled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO organization_subscriptions_new
SELECT id, organization_id, plan_id, status, billing_cycle, trial_started_at, trial_ends_at,
  current_period_start, current_period_end, grace_ends_at, cancel_at_period_end,
  canceled_at, created_at, updated_at
FROM organization_subscriptions;

CREATE TABLE subscription_invoices_new (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES organization_subscriptions_new(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL,
  billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('monthly','annual')),
  amount_php INTEGER NOT NULL CHECK(amount_php >= 0),
  status TEXT NOT NULL CHECK(status IN ('simulated_paid','void','failed')),
  reference_code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  paid_at TEXT
);
INSERT INTO subscription_invoices_new
SELECT id, organization_id, subscription_id, plan_code, billing_cycle, amount_php,
  status, reference_code, description, issued_at, paid_at
FROM subscription_invoices;

DROP TABLE subscription_invoices;
DROP TABLE organization_subscriptions;
DROP TABLE subscription_plans;

ALTER TABLE subscription_plans_new RENAME TO subscription_plans;
ALTER TABLE organization_subscriptions_new RENAME TO organization_subscriptions;
ALTER TABLE subscription_invoices_new RENAME TO subscription_invoices;

-- Only legacy trial subscriptions are reassigned. Existing active/paid plans are untouched.
UPDATE organization_subscriptions
SET plan_id = 'plan_trial'
WHERE status = 'trialing'
  AND plan_id = 'plan_standard'
  AND trial_started_at IS NOT NULL
  AND trial_ends_at IS NOT NULL;

CREATE INDEX organization_subscriptions_status_idx
  ON organization_subscriptions(status, current_period_end);
CREATE INDEX subscription_invoices_org_date_idx
  ON subscription_invoices(organization_id, issued_at DESC);
