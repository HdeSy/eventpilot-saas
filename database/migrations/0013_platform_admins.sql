-- Explicit platform-level administrator grants.
-- Access is granted by user ID only after an authenticated account exists.
-- Never populate this table from an email address or public signup flow.
CREATE TABLE IF NOT EXISTS platform_admins (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  granted_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS platform_admins_granted_at_idx ON platform_admins(granted_at);
