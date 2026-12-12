-- EventPilot core event management and public registration.
-- D1 enforces foreign keys by default; no PRAGMA foreign_keys toggle is required.

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 160),
  slug TEXT NOT NULL CHECK(length(slug) BETWEEN 3 AND 80),
  description TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL CHECK(event_type IN ('seminar','conference','academic','sports','competition','training','government','cultural','organizational','other')),
  venue TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  registration_opens_at TEXT,
  registration_closes_at TEXT,
  capacity INTEGER CHECK(capacity IS NULL OR capacity > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','cancelled','completed')),
  created_by TEXT NOT NULL REFERENCES user(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(slug),
  CHECK(ends_at > starts_at),
  CHECK(registration_closes_at IS NULL OR registration_opens_at IS NULL OR registration_closes_at > registration_opens_at)
);
CREATE INDEX IF NOT EXISTS events_org_date_idx ON events(organization_id, starts_at);
CREATE INDEX IF NOT EXISTS events_public_idx ON events(status, slug);

CREATE TABLE IF NOT EXISTS event_registrations (
  id TEXT PRIMARY KEY NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK(length(full_name) BETWEEN 2 AND 160),
  email TEXT NOT NULL,
  contact_number TEXT NOT NULL DEFAULT '',
  affiliation TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  team_name TEXT NOT NULL DEFAULT '',
  reference_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled','waitlisted')),
  registered_at TEXT NOT NULL,
  UNIQUE(event_id, email)
);
CREATE INDEX IF NOT EXISTS event_registrations_event_idx ON event_registrations(event_id, registered_at);
CREATE INDEX IF NOT EXISTS event_registrations_email_idx ON event_registrations(email);
