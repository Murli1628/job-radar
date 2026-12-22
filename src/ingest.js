import { JOOBLE_DAILY_LIMIT, MAX_DESC, MAX_NEW_PER_RUN } from './config.js';
import { evaluate } from './filters.js';
import { SOURCES, enabledSources } from './sources/index.js';
import { utcDay } from './time.js';

const dupKey = (j) => `${j.title}|${j.company}|${j.city}`.toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim().slice(0, 160);
const DAILY_LIMITS = { jooble: JOOBLE_DAILY_LIMIT };

async function callsToday(env, source, day) {
  const r = await env.DB.prepare('SELECT COALESCE(SUM(calls), 0) AS n FROM source_runs WHERE source = ?1 AND day = ?2').bind(source, day).first();
  return r?.n ?? 0;
}

async function logRun(env, row) {
  await env.DB.prepare('INSERT INTO source_runs (day, source, calls, fetched, inserted, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(row.day, row.source, row.calls, row.fetched, row.inserted, row.note ? String(row.note).slice(0, 500) : null).run();
}

// Filter, then insert only the jobs worth keeping. INSERT OR IGNORE plus the unique dupkey index means
// the same job from two sources (or a repeat fetch) is stored once.
export async function store(env, jobs, now) {
  const seen = new Set(), skipped = {}, rows = [];
  const cap = Number(env.MAX_NEW_PER_RUN ?? MAX_NEW_PER_RUN);
  for (const j of jobs) {
    const dk = dupKey(j);
    if (seen.has(j.key) || seen.has(dk)) continue;
    seen.add(j.key); seen.add(dk);
    const why = evaluate(j, j.q, now, env);
    if (why) { const k = why.replace(/\(.*\)/, '').trim(); skipped[k] = (skipped[k] ?? 0) + 1; continue; }
    if (rows.length < cap) rows.push([j.key, j.title, j.company, j.city, j.salary, j.url, j.apply_url, j.posted, (j.description || '').slice(0, MAX_DESC), j.source, dk]);
    else skipped['over per-run cap, found again next run'] = (skipped['over per-run cap, found again next run'] ?? 0) + 1;
  }
  // Several rows per statement keeps one run well under D1's per-invocation query limit (50 on the Free plan).
  const PER_STMT = 8; // 11 bound values each = 88, under D1's 100-value limit
  let inserted = 0;
  for (let i = 0; i < rows.length; i += PER_STMT) {
    const chunk = rows.slice(i, i + PER_STMT);
    const sql = 'INSERT OR IGNORE INTO jobs (key, title, company, city, salary, url, apply_url, posted, description, source, dupkey, status, created_at) VALUES '
      + chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', datetime('now'))").join(', ');
    inserted += (await env.DB.prepare(sql).bind(...chunk.flat()).run()).meta?.changes ?? 0;
  }
  return { inserted, skipped, kept: rows.length };
}

export async function ingest(env, { now, f, runIdx }) {
  const day = utcDay(now), report = [];
  for (const id of enabledSources(env)) {
    const src = SOURCES[id];
    if (!src) { report.push({ source: id, note: 'unknown source' }); continue; }
    if (!src.configured(env)) {
      await logRun(env, { day, source: id, calls: 0, fetched: 0, inserted: 0, note: 'not configured: secret missing' });
      report.push({ source: id, note: 'not configured' });
      continue;
    }
    const limit = DAILY_LIMITS[id];
    if (limit && (await callsToday(env, id, day)) >= limit) {
      report.push({ source: id, note: 'daily limit reached' });
      continue;
    }
    const { jobs, calls, note } = await src.collect(env, { f, now, runIdx });
    const s = await store(env, jobs, now);
    const detail = `${note ? note + '; ' : ''}skipped ${JSON.stringify(s.skipped)}`;
    await logRun(env, { day, source: id, calls, fetched: jobs.length, inserted: s.inserted, note: detail });
    report.push({ source: id, calls, fetched: jobs.length, kept: s.kept, inserted: s.inserted, skipped: s.skipped, note });
  }
  return report;
}
