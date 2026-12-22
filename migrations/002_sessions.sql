-- Additive only: login sessions (random token, stored hashed) and failed-login counters. Nothing is changed or deleted.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, pin_fp TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS login_failures (
  id INTEGER PRIMARY KEY AUTOINCREMENT, who TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS login_failures_who ON login_failures(who, at);
