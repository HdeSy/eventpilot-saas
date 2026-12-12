-- Security controls: hashed request buckets for edge API rate limiting.
CREATE TABLE IF NOT EXISTS request_rate_limits (
  key_hash TEXT PRIMARY KEY NOT NULL,
  request_count INTEGER NOT NULL CHECK(request_count >= 0),
  window_started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS request_rate_limits_expiry_idx ON request_rate_limits(expires_at);
