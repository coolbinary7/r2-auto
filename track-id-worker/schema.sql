CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new', 'in_progress', 'done')),
  release_type TEXT NOT NULL CHECK (release_type IN ('single', 'ep', 'album', 'free')),
  release_title TEXT NOT NULL,
  primary_artist TEXT NOT NULL,
  release_date TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  auto_r2_text TEXT NOT NULL DEFAULT '',
  email_status TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX IF NOT EXISTS submissions_created_at_idx ON submissions(created_at DESC);
CREATE INDEX IF NOT EXISTS submissions_status_idx ON submissions(status, created_at DESC);
