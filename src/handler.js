// Request handling shared by the Worker (src/index.js) and the Pages Functions build (scripts/build-pages.mjs).
// No PIN in URLs: a PIN form sets a 12-hour session cookie. /run, /status, /login and /logout are POST only
// and must come from this site, so link previews and prefetch can never start a run.
import { DAILY_AI_CAP } from './config.js';
import { FIT_SQL } from './fit.js';
import { aiUsedToday } from './score.js';
import { clearCookie, hasSession, login, logout, setCookie, sameOrigin } from './auth.js';
import { lockPage } from './lock.js';
import { page } from './page.js';

const SECURE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY' };
const reply = (body, init = {}) => new Response(body, { ...init, headers: { ...SECURE, ...(init.headers || {}) } });
const json = (obj, status = 200) => reply(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const go = (to, cookie) => reply(null, { status: 303, headers: { location: to, ...(cookie ? { 'set-cookie': cookie } : {}) } });

export async function handleRequest(req, env, ctx, { runPipeline }) {
  const u = new URL(req.url);
  const post = req.method === 'POST';

  if (u.pathname === '/login') {
    if (!post) return go('/');
    if (!sameOrigin(req)) return reply('Blocked: request did not come from this site.', { status: 403 });
    const form = await req.formData().catch(() => null);
    const r = await login(req, env, form?.get('pin'));
    if (r.ok) return go('/', setCookie(r.token));
    return lockPage(env, { error: r.throttled ? 'throttled' : 'wrong' }, SECURE);
  }

  if (!(await hasSession(req, env))) {
    if (req.method === 'GET' && u.pathname === '/') return lockPage(env, {}, SECURE); // PIN in the address is ignored
    return reply('Not authorised.', { status: 401 });
  }

  if (u.pathname === '/logout') {
    if (!post) return reply('Use the Log out button.', { status: 405, headers: { allow: 'POST' } });
    if (!sameOrigin(req)) return reply('Blocked: request did not come from this site.', { status: 403 });
    await logout(req, env);
    return go('/', clearCookie());
  }
  if (u.pathname === '/run') {
    if (!post) return json({ error: 'Runs start only from the Run now button (POST).' }, 405);
    if (!sameOrigin(req)) return json({ error: 'Blocked: request did not come from this site.' }, 403);
    // Manual run: same pipeline, same daily AI cap. ?ingest=0 scores only.
    ctx.waitUntil(runPipeline(env, { now: Date.now(), force: true, doIngest: u.searchParams.get('ingest') !== '0' }));
    const { results } = await env.DB.prepare('SELECT status, count(*) n FROM jobs GROUP BY status').all();
    return json({ started: true, ai_used_today: await aiUsedToday(env, Date.now()), ai_cap: Number(env.DAILY_AI_CAP ?? DAILY_AI_CAP), jobs_by_status: results });
  }
  if (u.pathname === '/status') {
    if (!post) return reply('Method not allowed.', { status: 405, headers: { allow: 'POST' } });
    if (!sameOrigin(req)) return reply('Blocked: request did not come from this site.', { status: 403 });
    const b = await req.json();
    await env.DB.prepare("UPDATE jobs SET user_status = ?1, applied_on = CASE WHEN ?1 = 'Applied' THEN date('now') ELSE applied_on END WHERE key = ?2").bind(b.status, b.key).run();
    return reply('ok');
  }
  if (u.pathname !== '/' || req.method !== 'GET') return reply('Not found.', { status: 404 });

  const s = u.searchParams.get('s') || 'To apply';
  const ORD = ' ORDER BY score DESC';
  const html = (rows) => reply(page(rows), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  // TEER is always derived from the NOC code (second digit); the AI's own teer field is not used.
  if (s === 'fit') return html((await env.DB.prepare(`SELECT * FROM jobs WHERE status='scored' AND user_status='To apply' AND ${FIT_SQL} AND score >= 55` + ORD + ' LIMIT 200').all()).results);
  if (s === 'all') return html((await env.DB.prepare("SELECT * FROM jobs WHERE status='scored'" + ORD + ' LIMIT 300').all()).results);
  const MAIN = `(score >= 80 OR (json_extract(ai,'$.open_to_all') = 1 AND score >= 60) OR (${FIT_SQL} AND score >= 65))`;
  const main = (await env.DB.prepare(`SELECT * FROM jobs WHERE status='scored' AND user_status = ?1 AND ${MAIN}` + ORD + ' LIMIT 200').bind(s).all()).results;
  if (s !== 'To apply') return html(main);
  // "Worth a look": scored 50-79, not already in the main list. The 80 threshold of the main list is unchanged.
  const worth = (await env.DB.prepare(`SELECT * FROM jobs WHERE status='scored' AND user_status = 'To apply' AND score >= 50 AND score < 80 AND NOT coalesce(${MAIN}, 0)` + ' ORDER BY score DESC LIMIT 100').all()).results;
  return reply(page(main, { worth }), { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
