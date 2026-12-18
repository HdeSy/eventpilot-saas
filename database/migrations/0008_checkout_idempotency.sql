-- Prompt 18: per-organization checkout idempotency.
-- Apply this migration before deploying the checkout handler that requires Idempotency-Key.
-- Rollback: DROP TABLE checkout_idempotency; this removes retry history only and does not
-- alter subscriptions or invoices. Do not run rollback while requests are in flight.
CREATE TABLE IF NOT EXISTS checkout_idempotency (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  processing_token TEXT NOT NULL,
  response_json TEXT,
  created_at TEXT NOT NULL,
  processing_expires_at TEXT,
  completed_at TEXT,
  PRIMARY KEY (organization_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS checkout_idempotency_created_idx
  ON checkout_idempotency(created_at);
