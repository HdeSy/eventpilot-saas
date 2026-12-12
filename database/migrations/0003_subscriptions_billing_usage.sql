-- EventPilot SaaS plans, organization subscriptions, simulated billing, and usage.
-- D1 enforces foreign keys by default; PRAGMA foreign_keys cannot be toggled per migration.

CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE CHECK(code IN ('free','standard','premium')),
  name TEXT NOT NULL,
  monthly_price_php INTEGER NOT NULL CHECK(monthly_price_php >= 0),
  annual_price_php INTEGER NOT NULL CHECK(annual_price_php >= 0),
  max_members INTEGER NOT NULL CHECK(max_members = -1 OR max_members >= 1),
  registrations_per_month INTEGER NOT NULL CHECK(registrations_per_month = -1 OR registrations_per_month >= 0),
  storage_mb INTEGER NOT NULL CHECK(storage_mb = -1 OR storage_mb >= 0),
  api_calls_per_day INTEGER NOT NULL CHECK(api_calls_per_day = -1 OR api_calls_per_day >= 0),
  features_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO subscription_plans
(id, code, name, monthly_price_php, annual_price_php, max_members, registrations_per_month, storage_mb, api_calls_per_day, features_json, created_at, updated_at)
VALUES
('plan_free', 'free', 'Free', 0, 0, 3, 100, 100, 0, '["event_management","public_registration","basic_reports"]', datetime('now'), datetime('now')),
('plan_standard', 'standard', 'Standard', 499, 4990, 15, 2000, 2048, 1000, '["event_management","public_registration","qr_attendance","teams","basic_competitions","reports","csv_export"]', datetime('now'), datetime('now')),
('plan_premium', 'premium', 'Premium', 1299, 12990, -1, 20000, 20480, 10000, '["event_management","public_registration","qr_attendance","teams","competitions","judging","results","certificates","advanced_reports","csv_export","priority_support"]', datetime('now'), datetime('now'));

CREATE TABLE IF NOT EXISTS organization_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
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
CREATE INDEX IF NOT EXISTS organization_subscriptions_status_idx ON organization_subscriptions(status, current_period_end);

CREATE TABLE IF NOT EXISTS subscription_invoices (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES organization_subscriptions(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL,
  billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('monthly','annual')),
  amount_php INTEGER NOT NULL CHECK(amount_php >= 0),
  status TEXT NOT NULL CHECK(status IN ('simulated_paid','void','failed')),
  reference_code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS subscription_invoices_org_date_idx ON subscription_invoices(organization_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS usage_counters (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  metric TEXT NOT NULL CHECK(metric IN ('registrations','api_calls','storage_mb','members')),
  period_key TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK(quantity >= 0),
  updated_at TEXT NOT NULL,
  UNIQUE(organization_id, metric, period_key)
);
CREATE INDEX IF NOT EXISTS usage_counters_org_period_idx ON usage_counters(organization_id, period_key);
