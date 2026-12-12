-- Add an explicit review state for public event registrations.
-- Prior confirmed registrations were auto-confirmed by the old flow; move them to pending for organizer review.
CREATE TABLE event_registrations_new (
  id TEXT PRIMARY KEY NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK(length(full_name) BETWEEN 2 AND 160),
  email TEXT NOT NULL,
  contact_number TEXT NOT NULL DEFAULT '',
  affiliation TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  team_name TEXT NOT NULL DEFAULT '',
  reference_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','rejected','waitlisted')),
  registered_at TEXT NOT NULL,
  UNIQUE(event_id, email)
);
INSERT INTO event_registrations_new
  (id, event_id, full_name, email, contact_number, affiliation, category, team_name, reference_hash, status, registered_at)
SELECT id, event_id, full_name, email, contact_number, affiliation, category, team_name, reference_hash,
  CASE WHEN status = 'cancelled' THEN 'rejected' WHEN status = 'confirmed' THEN 'pending' ELSE status END, registered_at
FROM event_registrations;
DROP TABLE event_registrations;
ALTER TABLE event_registrations_new RENAME TO event_registrations;
CREATE INDEX IF NOT EXISTS event_registrations_event_idx ON event_registrations(event_id, registered_at);
CREATE INDEX IF NOT EXISTS event_registrations_email_idx ON event_registrations(email);
CREATE INDEX IF NOT EXISTS event_registrations_status_idx ON event_registrations(status, registered_at);
