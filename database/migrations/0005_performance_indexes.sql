-- EventPilot query indexes for common dashboard and reporting access paths.
CREATE INDEX IF NOT EXISTS events_org_status_starts_idx ON events(organization_id, status, starts_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS registrations_event_status_date_idx ON event_registrations(event_id, status, registered_at DESC);
CREATE INDEX IF NOT EXISTS usage_counters_org_metric_period_idx ON usage_counters(organization_id, metric, period_key DESC);
CREATE INDEX IF NOT EXISTS invitations_org_expiry_idx ON organization_invitations(organization_id, expires_at, accepted_at);
