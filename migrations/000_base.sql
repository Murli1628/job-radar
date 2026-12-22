-- Base table. Run once on a new database, before 001 and 002.
CREATE TABLE IF NOT EXISTS jobs (
  key TEXT PRIMARY KEY, track_hint TEXT, title TEXT, company TEXT, city TEXT, salary TEXT, url TEXT, apply_url TEXT,
  posted TEXT, description TEXT, status TEXT DEFAULT 'new', tries INTEGER DEFAULT 0, score INTEGER, ai TEXT,
  user_status TEXT DEFAULT 'To apply', applied_on TEXT, created_at TEXT, scored_at TEXT);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, score);
