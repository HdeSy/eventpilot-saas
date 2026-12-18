-- QR ticket check-in records. The registration reference remains hashed at rest;
-- it is disclosed as a QR payload only by the public ticket endpoint after confirmation.
CREATE TABLE IF NOT EXISTS event_attendance (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  registration_id TEXT NOT NULL UNIQUE REFERENCES event_registrations(id) ON DELETE CASCADE,
  checked_in_by TEXT NOT NULL REFERENCES user(id),
  checked_in_at TEXT NOT NULL,
  CHECK(length(id) > 0)
);

CREATE INDEX IF NOT EXISTS event_attendance_event_time_idx
  ON event_attendance(organization_id, event_id, checked_in_at DESC);
CREATE INDEX IF NOT EXISTS event_attendance_actor_idx
  ON event_attendance(checked_in_by, checked_in_at DESC);
