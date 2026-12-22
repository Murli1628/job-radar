-- Additive only: new columns, one unique index, two new tables. Nothing is deleted or rewritten.
-- Run once. (SQLite cannot "ADD COLUMN IF NOT EXISTS", so a second run fails harmlessly on the first ALTER.)
ALTER TABLE jobs ADD COLUMN source TEXT;
ALTER TABLE jobs ADD COLUMN note TEXT;
ALTER TABLE jobs ADD COLUMN dupkey TEXT;
-- Same title + company + city from two sources is stored once. Old rows have dupkey NULL and are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS jobs_dupkey ON jobs(dupkey) WHERE dupkey IS NOT NULL;
CREATE TABLE IF NOT EXISTS ai_usage (day TEXT PRIMARY KEY, scored INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS source_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ran_at TEXT DEFAULT (datetime('now')), day TEXT, source TEXT,
  calls INTEGER, fetched INTEGER, inserted INTEGER, note TEXT);
