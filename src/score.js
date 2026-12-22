import { AI_CONCURRENCY, AI_MODEL, DAILY_AI_CAP, PREFERRED_CITIES } from './config.js';
import { PROFILE, RULES, SCHEMA } from './profile.js';
import { finalScore } from './rules.js';
import { toronto, utcDay } from './time.js';

// Queue order: company-board jobs first (full descriptions, direct from the employer), then preferred
// cities, then newest posted (no date goes last).
const BOARD_SOURCES = new Set(['greenhouse', 'lever', 'ashby', 'bamboohr', 'rippling']);
export function queueOrder(a, b) {
  const rank = (j) => [BOARD_SOURCES.has(j.source) ? 1 : 0, PREFERRED_CITIES.test(j.city || '') ? 1 : 0,
    Date.parse(j.posted) || 0, Date.parse(String(j.created_at || '').replace(' ', 'T')) || 0];
  const x = rank(a), y = rank(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
}

export async function aiUsedToday(env, now) {
  const r = await env.DB.prepare('SELECT scored FROM ai_usage WHERE day = ?1').bind(toronto(now).date).first();
  return r?.scored ?? 0;
}

// Scores at most min(limit, what is left of the daily cap). Jobs over the cap stay status='new' and are
// picked up by the next run; nothing is dropped. Usage is reserved before the AI calls (conservative).
export async function scoreBatch(env, { now, limit }) {
  const cap = Number(env.DAILY_AI_CAP ?? DAILY_AI_CAP);
  const used = await aiUsedToday(env, now);
  const room = Math.max(0, Math.min(cap - used, limit));
  if (!room) return { scored: 0, used, cap, waiting: await waiting(env) };

  // Sort on the small columns first, then read the descriptions of only the jobs picked.
  const queue = (await env.DB.prepare(
    `SELECT key, city, source, posted, created_at FROM jobs
     WHERE status = 'new' AND (posted IS NULL OR date(substr(posted, 1, 10)) >= date(?1, '-30 days'))`).bind(utcDay(now)).all()).results;
  const keys = queue.sort(queueOrder).slice(0, room).map((j) => j.key);
  const picked = keys.length ? (await env.DB.prepare(
    `SELECT key, title, company, city, description, source FROM jobs WHERE key IN (${keys.map(() => '?').join(',')})`).bind(...keys).all()).results : [];
  const results = keys.map((k) => picked.find((j) => j.key === k));
  if (!results.length) return { scored: 0, used, cap, waiting: 0 };

  await env.DB.prepare('INSERT INTO ai_usage (day, scored) VALUES (?1, ?2) ON CONFLICT(day) DO UPDATE SET scored = scored + ?2')
    .bind(toronto(now).date, results.length).run();

  const updates = [];
  let scored = 0, outOfNeurons = false;
  for (let i = 0; i < results.length && !outOfNeurons; i += AI_CONCURRENCY) {
    await Promise.all(results.slice(i, i + AI_CONCURRENCY).map(async (j) => {
      try {
        const excerpt = j.source === 'adzuna' || j.source === 'jooble'
          ? `\nSource: ${j.source}. Only a short excerpt of the posting is available, so do not assume missing details.` : '';
        const out = await env.AI.run(AI_MODEL, {
          messages: [{ role: 'system', content: PROFILE + '\n\n' + RULES },
                     { role: 'user', content: `Job: ${j.title} at ${j.company}, ${j.city}${excerpt}\n\n${(j.description || '').slice(0, 6000)}` }],
          response_format: { type: 'json_schema', json_schema: SCHEMA }, max_tokens: 900 });
        let a = out.response;
        if (typeof a === 'string') a = JSON.parse(a.slice(a.indexOf('{'), a.lastIndexOf('}') + 1));
        updates.push(env.DB.prepare("UPDATE jobs SET status = 'scored', score = ?1, ai = ?2, scored_at = datetime('now') WHERE key = ?3").bind(finalScore(a, j), JSON.stringify(a), j.key));
        scored++;
      } catch (e) {
        if (/4006|neurons|daily free allocation/i.test(String(e))) { outOfNeurons = true; return; } // job stays 'new'
        updates.push(env.DB.prepare("UPDATE jobs SET status = CASE WHEN tries >= 2 THEN 'error' ELSE 'new' END, tries = tries + 1, ai = ?1 WHERE key = ?2")
          .bind(JSON.stringify({ error: String(e).slice(0, 300) }), j.key));
      }
    }));
  }
  if (updates.length) await env.DB.batch(updates);
  return { scored, used: used + results.length, cap, waiting: await waiting(env), outOfNeurons };
}

async function waiting(env) {
  return (await env.DB.prepare("SELECT count(*) AS n FROM jobs WHERE status = 'new'").first())?.n ?? 0;
}
