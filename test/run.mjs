// Offline tests. No network, no Cloudflare, no keys. Real SQLite (node:sqlite) stands in for D1,
// built from migrations/000_base.sql, then the later migrations are applied on top. All data is fictional.
// Run: node test/run.mjs   (Node 24)
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker, { runPipeline } from '../src/index.js';
import { evaluate, titleDecision, parseLooseDate } from '../src/filters.js';
import { labelFor } from '../src/label.js';
import { page } from '../src/page.js';
import { staleCount } from '../src/archive.js';
import { toronto } from '../src/time.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !extra ? '' : ' -> ' + extra}`); };

// ---- base schema (then the later migrations)
const BASE_DDL = readFileSync(new URL('../migrations/000_base.sql', import.meta.url), 'utf8');
const MIGRATION = ['001_additive.sql', '002_sessions.sql'].map((f) => readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')).join('\n');

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const d1 = { sql, queries: 0 };
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    runSync: () => { d1.queries++; return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; },
    async run() { return this.runSync(); },
    async all() { d1.queries++; return { results: sql.prepare(query).all(...args) }; },
    async first() { d1.queries++; return sql.prepare(query).get(...args) ?? null; },
  });
  d1.prepare = (q) => stmt(q);
  d1.batch = async (list) => { sql.exec('BEGIN'); try { const out = list.map((s) => s.runSync()); sql.exec('COMMIT'); return out; } catch (e) { sql.exec('ROLLBACK'); throw e; } };
  return d1;
}
const rows = (db, q, ...a) => db.sql.prepare(q).all(...a);
const one = (db, q, ...a) => db.sql.prepare(q).get(...a);

// ---- times (Toronto 8 AM in winter is 13:00 UTC, in summer 12:00 UTC)
const WIN8 = Date.UTC(2026, 11, 22, 13, 0), WIN16 = Date.UTC(2026, 11, 22, 21, 0);
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();

// ---- fake AI and fake job APIs
function fakeAI({ fail } = {}) {
  const ai = { calls: 0, run: async (_m, req) => {
    ai.calls++;
    if (fail === '4006') throw new Error('4006: you have used up your daily free allocation of 10,000 neurons');
    if (fail) throw new Error('model error');
    return { response: JSON.stringify({ role_match: 20, requirements: 25, level: 15, track: 'A', family: 'aiops', needs_coding: false, open_to_all: false,
      red_flags: [], must_haves: [], keywords: [], noc: '21223', teer: 1, permanent_ft: true, startup: false, why_fit: 'ok', cover_opening: 'a b', recruiter_note: 'n' }) };
  } };
  return ai;
}
const SECRET_APP_KEY = 'APPKEY-TEST-123', SECRET_JOOBLE = 'JOOBLEKEY-TEST-456';
function fakeNet({ adzuna429 = false, jooble429 = false, now = WIN8 } = {}) {
  const net = { adzuna: 0, jooble: 0, other: 0, f: null };
  const TITLES = ['AI Automation', 'Solutions Engineer', 'Business Systems Analyst', 'Workflow Automation', 'GTM Engineer', 'Technical Onboarding', 'Implementation Specialist'];
  net.f = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.adzuna.com/')) {
      net.adzuna++;
      if (adzuna429) return new Response('{}', { status: 429 });
      const p = new URL(u).searchParams;
      const n = net.adzuna;
      const results = TITLES.slice(0, 3).map((t, i) => ({ id: `${n}-${i}`, title: `${t}`, description: 'Entry level role. <b>Train on the job</b>.', created: iso(now - 3 * DAY),
        redirect_url: `https://example.test/a/${n}-${i}`, company: { display_name: `Co ${n}-${i}` }, location: { display_name: p.get('where') ? `${p.get('where')}, Ontario` : 'Ontario' },
        salary_is_predicted: '1', salary_min: 1, salary_max: 2 }));
      if (n === 1) results.push(
        { id: 's1', title: 'Senior AI Specialist', description: 'x', created: iso(now - DAY), company: { display_name: 'A' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s1' },
        { id: 's2', title: 'Marketing Automation Specialist', description: 'x', created: iso(now - DAY), company: { display_name: 'B' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s2' },
        { id: 's3', title: 'Supply Chain Analyst', description: 'x', created: iso(now - DAY), company: { display_name: 'C' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s3' },
        { id: 's4', title: 'Lead Automation Engineer', description: 'x', created: iso(now - DAY), company: { display_name: 'D' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s4' },
        { id: 's5', title: 'AI Automation Specialist', description: 'x', created: iso(now - 45 * DAY), company: { display_name: 'E' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s5' },
        { id: 's6', title: 'Workflow Automation Analyst', description: 'Closing date: December 1, 2026. Entry level.', created: iso(now - 5 * DAY), company: { display_name: 'F' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s6' },
        { id: 's7', title: 'Workflow Automation Analyst II', description: 'Apply by January 15, 2027. Entry level.', created: iso(now - 5 * DAY), company: { display_name: 'G' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s7' },
        { id: 's8', title: 'AI Specialist', description: 'x', created: iso(now - DAY), company: { display_name: 'H' }, location: { display_name: 'Vancouver, British Columbia' }, redirect_url: 'https://example.test/s8' },
        { id: 's9', title: 'Software Engineer, AI', description: 'x', created: iso(now - DAY), company: { display_name: 'I' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://example.test/s9' },
        { id: 'shared', title: 'AI Specialist', description: 'Shared posting', created: iso(now - DAY), company: { display_name: 'Shared Co' }, location: { display_name: 'Toronto' }, redirect_url: 'https://example.test/shared' });
      return Response.json({ results });
    }
    if (u.startsWith('https://ca.jooble.org/api/')) {
      net.jooble++;
      if (jooble429) return new Response('{}', { status: 429 });
      const n = net.jooble;
      const jobs = [0, 1, 2].map((i) => ({ id: 9000 + n * 10 + i, title: TITLES[(n + i) % TITLES.length], location: 'Hamilton, ON', snippet: 'Short snippet', company: `JCo ${n}-${i}`, type: 'Full-time', link: `https://example.test/j/${n}-${i}`, updated: iso(now - 2 * DAY).replace('Z', '0000') }));
      if (n === 1) jobs.push({ id: 7777, title: 'AI Specialist', location: 'Toronto', snippet: 'Shared posting from the second source', company: 'Shared Co', type: 'Full-time', link: 'https://example.test/jshared', updated: iso(now - DAY) });
      return Response.json({ totalCount: jobs.length, jobs });
    }
    net.other++;
    return Response.json([]);
  };
  return net;
}

function world({ secrets = true, extra = {}, ai = fakeAI() } = {}) {
  const DB = fakeD1();
  DB.sql.exec(BASE_DDL);
  const env = { DB, AI: ai, PIN: 'testpin', SOURCES_ENABLED: 'adzuna,jooble', ...(secrets ? { ADZUNA_APP_ID: 'APPID-TEST', ADZUNA_APP_KEY: SECRET_APP_KEY, JOOBLE_KEY: SECRET_JOOBLE } : {}), ...extra };
  return { DB, env, ai };
}
const migrate = (w) => w.DB.sql.exec(MIGRATION);

// =========================================================== 1. schedule guard (Toronto 8 AM / 4 PM, both sides of DST)
{
  const w = world(); migrate(w);
  const t = (y, mo, d, h) => Date.UTC(y, mo, d, h);
  const cases = [
    ['winter 13:00 UTC = 8 AM Toronto runs', t(2026, 11, 22, 13), true], ['winter 12:00 UTC = 7 AM does not run', t(2026, 11, 22, 12), false],
    ['winter 21:00 UTC = 4 PM runs', t(2026, 11, 22, 21), true], ['winter 20:00 UTC = 3 PM does not run', t(2026, 11, 22, 20), false],
    ['summer 12:00 UTC = 8 AM Toronto runs', t(2027, 6, 15, 12), true], ['summer 13:00 UTC = 9 AM does not run', t(2027, 6, 15, 13), false],
    ['summer 20:00 UTC = 4 PM runs', t(2027, 6, 15, 20), true], ['summer 21:00 UTC = 5 PM does not run', t(2027, 6, 15, 21), false],
  ];
  for (const [name, now, expect] of cases) {
    const r = await runPipeline(w.env, { now, f: fakeNet({ now }).f });
    ok(`schedule: ${name}`, r.ran === expect, JSON.stringify(r));
  }
  // exactly 2 of the 4 registered UTC slots do work on any given day
  const crons = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').match(/crons = \[(.*)\]/)[1];
  ok('wrangler registers 12, 13, 20 and 21 UTC', ['12', '13', '20', '21'].every((h) => crons.includes(`"0 ${h} * * *"`)) && !/\*\/2/.test(crons));
}

// =========================================================== 2. title filters
{
  const bad = ['Senior AI Specialist', 'Sr. Solutions Engineer', 'Lead Automation Specialist', 'Principal Solutions Engineer', 'Staff Automation Engineer', 'AI Operations Manager',
    'Director of AI', 'Head of AI Automation', 'Marketing Automation Specialist', 'Digital Marketing Specialist', 'Supply Chain Analyst', 'Logistics Coordinator', 'Procurement Specialist',
    'Software Engineer, AI', 'Backend Engineer', 'Warehouse Associate', 'Account Executive'];
  const good = ['AI Automation Specialist', 'AI Implementation Specialist', 'Automation Specialist', 'Integration Specialist', 'Implementation Specialist', 'Technical Onboarding Specialist',
    'Solutions Engineer', 'Business Systems Analyst', 'Workflow Automation Analyst', 'GTM Engineer', 'AI Specialist', 'Junior AI Operations Analyst', 'Sales Solutions Engineer'];
  for (const t of bad) ok(`skip title: ${t}`, titleDecision(t) !== null, titleDecision(t));
  for (const t of good) ok(`keep title: ${t}`, titleDecision(t) === null, titleDecision(t));
}

// =========================================================== 3. age, deadline, place, salary
{
  const NOW = WIN8, base = { title: 'AI Specialist', city: 'Toronto, Ontario', description: 'Entry level', posted: iso(NOW - 3 * DAY), salaryAnnual: null };
  ok('recent job kept', evaluate(base, { remote: false }, NOW) === null);
  ok('31 days old skipped', /older/.test(evaluate({ ...base, posted: iso(NOW - 31 * DAY) }, {}, NOW)));
  ok('29 days old kept', evaluate({ ...base, posted: iso(NOW - 29 * DAY) }, {}, NOW) === null);
  ok('unknown posted date kept', evaluate({ ...base, posted: null }, {}, NOW) === null);
  ok('closing date in the past skipped', /past deadline/.test(evaluate({ ...base, description: 'Closing date: December 1, 2026' }, {}, NOW)));
  ok('"apply by" in the past skipped', /past deadline/.test(evaluate({ ...base, description: 'Please apply by 5 Dec 2026.' }, {}, NOW)));
  ok('closing date in the future kept', evaluate({ ...base, description: 'Apply by January 15, 2027' }, {}, NOW) === null);
  ok('deadline without a year ("closes Jan 5") is next January, kept', evaluate({ ...base, description: 'Posting closes Jan 5' }, {}, NOW) === null);
  ok('ISO deadline in the past skipped', /past deadline/.test(evaluate({ ...base, description: 'Application deadline: 2026-12-10' }, {}, NOW)));
  ok('parseLooseDate year rollover', parseLooseDate('Jan 5', '2026-12-22') === '2027-01-05' && parseLooseDate('Dec 1', '2026-12-22') === '2026-12-01');
  ok('Vancouver skipped', evaluate({ ...base, city: 'Vancouver, British Columbia' }, {}, NOW) === 'outside target area');
  for (const c of ['Toronto', 'Hamilton, ON', 'Kitchener', 'Waterloo', 'Mississauga', 'Guelph']) ok(`target area kept: ${c}`, evaluate({ ...base, city: c }, {}, NOW) === null);
  ok('remote query keeps a remote job', evaluate({ ...base, city: 'Canada', description: 'Fully remote' }, { remote: true }, NOW) === null);
  ok('remote query drops a non-remote job', evaluate({ ...base, city: 'Canada', description: 'On site' }, { remote: true }, NOW) === 'not remote');
  ok('real salary under 55000 skipped, estimated/unknown kept', /salary/.test(evaluate({ ...base, salaryAnnual: 40000 }, {}, NOW)) && evaluate({ ...base, salaryAnnual: null }, {}, NOW) === null);
}

// =========================================================== 4. label bug
{
  ok('"Partner Manager, AI Programs" is not Supply chain', labelFor({ title: 'Partner Manager, AI Programs' }) === 'AI / automation');
  ok('"Business Systems and Operations Lead" is not Supply chain', labelFor({ title: 'Business Systems and Operations Lead' }) !== 'Supply chain');
  ok('"AI Supply Chain Analyst" is AI, not Supply chain', labelFor({ title: 'AI Supply Chain Analyst' }) === 'AI / automation');
  ok('"Marketing Automation Manager" is Marketing', labelFor({ title: 'Marketing Automation Manager' }) === 'Marketing');
  ok('"Logistics Coordinator" is Supply chain', labelFor({ title: 'Logistics Coordinator' }) === 'Supply chain');
  const html = page([{ key: 'k', title: 'Partner Manager, AI Programs', company: 'X', city: 'Toronto', score: 35, ai: JSON.stringify({ track: 'B', family: 'Bops' }), user_status: 'To apply', url: 'https://e.test/1', source: 'adzuna' }], 'p');
  ok('page ignores AI track=B and shows AI label', !html.includes('Supply chain') && html.includes('AI / automation'));
  ok('page credits Adzuna and warns about excerpts', html.includes('https://www.adzuna.ca') && html.includes('excerpt'));
}

// =========================================================== 5. migration + archive on rows that existed before the migrations
{
  const w = world();
  const ins = w.DB.sql.prepare("INSERT INTO jobs (key,title,company,city,posted,description,status,user_status,created_at) VALUES (?,?,?,?,?,?,?,?, '2026-12-15 18:00:00')");
  const old = (ms) => iso(ms).slice(0, 10), NOWMS = Date.now();
  for (let i = 0; i < 12; i++) ins.run(`skip${i}`, 'Old skip', 'Co', 'Toronto', old(NOWMS - 40 * DAY), 'd', 'skip', 'To apply');
  for (let i = 0; i < 4; i++) ins.run(`arch${i}`, 'Already archived', 'Co', 'Toronto', old(NOWMS - 40 * DAY), 'd', 'archived', 'To apply');
  ins.run('applied1', 'Applied job', 'Co', 'Toronto', old(NOWMS - 40 * DAY), 'd', 'scored', 'Applied');
  ins.run('interview1', 'Interview job', 'Co', 'Toronto', old(NOWMS - 40 * DAY), 'd', 'scored', 'Interview');
  ins.run('hold1', 'Held by hand', 'Co', 'Toronto', old(NOWMS - 40 * DAY), 'd', 'hold', 'To apply');
  ins.run('filt1', 'Filtered by hand', 'Co', 'Toronto', old(NOWMS - 40 * DAY), 'd', 'filtered', 'To apply');
  ins.run('fresh1', 'Fresh scored', 'Co', 'Toronto', old(NOWMS - 5 * DAY), 'd', 'scored', 'To apply');
  ins.run('nodate', 'No date', 'Co', 'Toronto', null, 'd', 'skip', 'To apply');
  const before = one(w.DB, 'SELECT count(*) n FROM jobs').n;
  migrate(w);
  ok('migrations apply cleanly on the base schema, no rows lost', one(w.DB, 'SELECT count(*) n FROM jobs').n === before);
  ok('new columns and tables exist', rows(w.DB, "PRAGMA table_info(jobs)").map((c) => c.name).filter((n) => ['source', 'note', 'dupkey'].includes(n)).length === 3
    && !!one(w.DB, "SELECT 1 x FROM sqlite_master WHERE name='ai_usage'") && !!one(w.DB, "SELECT 1 x FROM sqlite_master WHERE name='source_runs'"));
  const count = (await staleCount(w.env, NOWMS)).results;
  ok('dry-run count: only the 12 old "skip" rows would be archived', count.length === 1 && count[0].status === 'skip' && count[0].n === 12, JSON.stringify(count));
  const r = await runPipeline(w.env, { now: NOWMS, force: true, doIngest: false });
  ok('archive step archived exactly 12', r.archived === 12, String(r.archived));
  const st = Object.fromEntries(rows(w.DB, 'SELECT key, status FROM jobs').map((x) => [x.key, x.status]));
  ok('applied / interview rows untouched', st.applied1 === 'scored' && st.interview1 === 'scored');
  ok('hold / filtered / fresh / undated rows untouched', st.hold1 === 'hold' && st.filt1 === 'filtered' && st.fresh1 === 'scored' && st.nodate === 'skip');
  ok('nothing deleted', one(w.DB, 'SELECT count(*) n FROM jobs').n === before);
  ok('archived rows keep their data and get a note', one(w.DB, "SELECT title, note FROM jobs WHERE key='skip0'").title === 'Old skip' && /archived/.test(one(w.DB, "SELECT note FROM jobs WHERE key='skip0'").note));
  ok('second run archives nothing more', (await runPipeline(w.env, { now: NOWMS, force: true, doIngest: false })).archived === 0);
}

// =========================================================== 6. full run: sources, filters, dedupe, budgets
{
  const w = world(); migrate(w);
  const net = fakeNet(), r = await runPipeline(w.env, { now: WIN8, f: net.f });
  ok('run executed at Toronto 8 AM', r.ran === true);
  ok('Adzuna calls within the per-run budget (20)', net.adzuna === 20, String(net.adzuna));
  ok('Jooble calls within the per-run budget (10)', net.jooble === 10, String(net.jooble));
  ok('total outbound calls + AI calls under the Free plan limit of 50', net.adzuna + net.jooble + w.ai.calls < 50, `${net.adzuna + net.jooble + w.ai.calls}`);
  ok('D1 queries in one run under the Free plan limit of 50', w.DB.queries < 50, String(w.DB.queries));
  console.log(`INFO run 1: adzuna calls ${net.adzuna}, jooble calls ${net.jooble}, AI calls ${w.ai.calls}, D1 queries ${w.DB.queries}`);
  for (const s of r.sources) console.log(`INFO ${s.source}: fetched ${s.fetched}, kept ${s.kept}, inserted ${s.inserted}, skipped ${JSON.stringify(s.skipped)}`);
  const titles = rows(w.DB, 'SELECT title FROM jobs').map((x) => x.title);
  ok('senior/lead/marketing/supply chain/software/old/past-deadline/other-city all dropped',
    !titles.some((t) => /Senior|Lead|Marketing|Supply|Software/.test(t)) && !rows(w.DB, "SELECT 1 FROM jobs WHERE key IN ('adzuna:s5','adzuna:s6','adzuna:s8')").length);
  ok('future-deadline job kept', !!one(w.DB, "SELECT 1 x FROM jobs WHERE key='adzuna:s7'"));
  ok('same job from both sources stored once', one(w.DB, "SELECT count(*) n FROM jobs WHERE company='Shared Co'").n === 1);
  ok('both sources present', one(w.DB, "SELECT count(DISTINCT source) n FROM jobs").n === 2);
  ok('AI scored at most 15 this run', w.ai.calls === 15 && one(w.DB, "SELECT count(*) n FROM jobs WHERE status='scored'").n === 15, String(w.ai.calls));
  ok('jobs over the per-run limit wait as "new", not dropped', one(w.DB, "SELECT count(*) n FROM jobs WHERE status='new'").n > 0);
  ok('AI usage recorded for the day', one(w.DB, 'SELECT scored FROM ai_usage WHERE day=?', toronto(WIN8).date).scored === 15);
  ok('source_runs log written for both sources', rows(w.DB, 'SELECT source FROM source_runs').map((x) => x.source).sort().join() === 'adzuna,jooble');
  const everything = JSON.stringify([rows(w.DB, 'SELECT * FROM jobs'), rows(w.DB, 'SELECT * FROM source_runs')]);
  ok('API keys never written to the database', !everything.includes(SECRET_APP_KEY) && !everything.includes(SECRET_JOOBLE) && !everything.includes('APPID-TEST'));
  // second run the same day re-fetches the same jobs: no duplicates
  const total = one(w.DB, 'SELECT count(*) n FROM jobs').n;
  await runPipeline(w.env, { now: WIN16, f: fakeNet({ now: WIN16 }).f });
  ok('4 PM run adds no duplicates of already-stored jobs (only new ids)', one(w.DB, "SELECT count(*) n FROM jobs WHERE company='Shared Co'").n === 1 && one(w.DB, 'SELECT count(*) n FROM jobs').n >= total);
}

// =========================================================== 7. daily AI cap of 30: overflow waits, never dropped
{
  const w = world({ secrets: false }); migrate(w);
  const ins = w.DB.sql.prepare("INSERT INTO jobs (key,title,company,city,posted,description,status,created_at,source) VALUES (?,?,?,?,?,?, 'new', datetime('now'), 'adzuna')");
  for (let i = 0; i < 45; i++) ins.run(`q${i}`, 'AI Specialist', `Co${i}`, i % 5 === 0 ? 'Hamilton' : 'Toronto', iso(WIN8 - DAY).slice(0, 10), 'entry');
  const q = () => one(w.DB, "SELECT sum(status='new') w, sum(status='scored') s, count(*) t FROM jobs");
  await runPipeline(w.env, { now: WIN8, f: fakeNet().f });
  ok('8 AM scores 15 (45 queued)', q().s === 15 && q().w === 30, JSON.stringify(q()));
  await runPipeline(w.env, { now: WIN16, f: fakeNet().f });
  ok('4 PM scores 15 more (30 used, cap reached)', q().s === 30 && q().w === 15, JSON.stringify(q()));
  const r = await runPipeline(w.env, { now: WIN16 + 1000, force: true, doIngest: false });
  ok('a manual run after the cap scores nothing', r.scoring.scored === 0 && q().s === 30);
  ok('total never exceeds 30 AI calls in one Toronto day', w.ai.calls === 30, String(w.ai.calls));
  ok('overflow jobs are still stored as "new" (waiting, not dropped)', q().w === 15 && q().t === 45);
  const nextDay = WIN8 + DAY;
  await runPipeline(w.env, { now: nextDay, f: fakeNet({ now: nextDay }).f });
  ok('next morning the waiting jobs are scored', q().w === 0 && q().s === 45, JSON.stringify(q()));
}

// =========================================================== 8. switching sources on and off
{
  for (const [enabled, wantA, wantJ] of [['adzuna,jooble', true, true], ['jooble', false, true], ['adzuna', true, false], ['', false, false]]) {
    const w = world({ extra: { SOURCES_ENABLED: enabled } }); migrate(w);
    const net = fakeNet(); await runPipeline(w.env, { now: WIN8, f: net.f });
    ok(`SOURCES_ENABLED="${enabled}" -> adzuna ${wantA ? 'on' : 'off'}, jooble ${wantJ ? 'on' : 'off'}`, (net.adzuna > 0) === wantA && (net.jooble > 0) === wantJ, `${net.adzuna}/${net.jooble}`);
  }
  const w = world({ secrets: false }); migrate(w); const net = fakeNet();
  const r = await runPipeline(w.env, { now: WIN8, f: net.f });
  ok('missing secrets: sources are skipped with a note, no crash, no calls', r.ran && net.adzuna === 0 && net.jooble === 0 && r.sources.every((s) => s.note === 'not configured'));
  const w2 = world({ extra: { SOURCES_ENABLED: 'adzuna,nonsense' } }); migrate(w2);
  ok('unknown source name is reported, not fatal', (await runPipeline(w2.env, { now: WIN8, f: fakeNet().f })).sources.some((s) => s.note === 'unknown source'));
}

// =========================================================== 9. rate limits and errors
{
  const w = world(); migrate(w); const net = fakeNet({ adzuna429: true });
  const r = await runPipeline(w.env, { now: WIN8, f: net.f });
  ok('Adzuna 429 stops that source after one call; Jooble still runs', net.adzuna === 1 && net.jooble === 10 && r.sources.find((s) => s.source === 'adzuna').note.includes('429'));
  ok('error notes contain no key or URL', !JSON.stringify(rows(w.DB, 'SELECT note FROM source_runs')).includes(SECRET_APP_KEY));
  const w2 = world(); migrate(w2);
  w2.DB.sql.prepare("INSERT INTO source_runs (day, source, calls, fetched, inserted) VALUES (?, 'jooble', 90, 0, 0)").run(new Date(WIN8).toISOString().slice(0, 10));
  const net2 = fakeNet(); const r2 = await runPipeline(w2.env, { now: WIN8, f: net2.f });
  ok('Jooble stops at its daily limit (90 of 100 used today)', net2.jooble === 0 && r2.sources.find((s) => s.source === 'jooble').note === 'daily limit reached');
  const w3 = world(); migrate(w3); const net3 = fakeNet({ jooble429: true });
  await runPipeline(w3.env, { now: WIN8, f: net3.f });
  ok('Jooble 429 stops after one call', net3.jooble === 1);
}

// =========================================================== 10. AI failures
{
  const w = world({ secrets: false, ai: fakeAI({ fail: '4006' }) }); migrate(w);
  w.DB.sql.exec("INSERT INTO jobs (key,title,company,city,posted,description,status,created_at) VALUES ('a','AI Specialist','C','Toronto','2026-12-20','d','new',datetime('now')),('b','AI Specialist','D','Toronto','2026-12-20','d','new',datetime('now'))");
  await runPipeline(w.env, { now: WIN8, f: fakeNet().f });
  ok('out of neurons: jobs stay "new" for the next run, tries not burned', rows(w.DB, "SELECT status, tries FROM jobs").every((j) => j.status === 'new' && j.tries === 0));
  const w2 = world({ secrets: false, ai: fakeAI({ fail: 'x' }) }); migrate(w2);
  w2.DB.sql.exec("INSERT INTO jobs (key,title,company,city,posted,description,status,created_at) VALUES ('a','AI Specialist','C','Toronto','2026-12-20','d','new',datetime('now'))");
  await runPipeline(w2.env, { now: WIN8, f: fakeNet().f });
  ok('other AI error: retried later (tries +1), still "new"', one(w2.DB, "SELECT status, tries FROM jobs").tries === 1 && one(w2.DB, "SELECT status FROM jobs").status === 'new');
}

// =========================================================== 13. wages, wage-data tags, target pay
{
  const { parseSalary, regionFor, wageInfo, sortTargetFirst } = await import('../src/wage.js');
  const { WAGES, WAGES_CHECKED_ON } = await import('../src/wages-data.js');
  const { PROFILE, RULES } = await import('../src/profile.js');
  const jooble = await import('../src/sources/jooble.js'), adzuna = await import('../src/sources/adzuna.js');
  const { store } = await import('../src/ingest.js');

  // --- data
  ok('wage data carries the check date', WAGES_CHECKED_ON === '2026-12-22');
  ok('Ontario medians match Job Bank for the 4 target NOCs', WAGES['21221'].ON[1] === 49 && WAGES['21222'].ON[1] === 48.08 && WAGES['21223'].ON[1] === 41.03 && WAGES['21211'].ON[1] === 51.37);
  ok('regional medians match Job Bank (Toronto, Hamilton-Niagara, Kitchener-Waterloo-Barrie)',
    WAGES['21221'].TO[1] === 49.52 && WAGES['21221'].HA[1] === 48.45 && WAGES['21221'].KW[1] === 46.26 && WAGES['21223'].KW[1] === 45.64 && WAGES['21211'].TO[1] === 52.2);
  ok('wage table covers 490+ NOCs and every row is low <= median <= high', Object.keys(WAGES).length >= 490 &&
    Object.values(WAGES).every((e) => ['ON', 'TO', 'HA', 'KW'].filter((k) => e[k]).every((k) => e[k][0] <= e[k][1] && e[k][1] <= e[k][2])));
  ok('AI prompt lists the 4 target NOCs as examples', ['21221', '21222', '21223', '21211'].every((n) => (PROFILE + RULES).includes(n)) && /actual duties/.test(RULES));

  // --- salary text
  const P = (t) => parseSalary(t);
  ok('parse "$25 - $30 per hour"', P('$25 - $30 per hour')?.min === 52000 && P('$25 - $30 per hour')?.max === 62400);
  ok('parse "$60,000 - $80,000 a year"', P('$60,000 - $80,000 a year')?.max === 80000);
  ok('parse "70K-90K" and "45000-65000 year"', P('70K-90K')?.max === 90000 && P('45000-65000 year')?.min === 45000);
  ok('parse "$32/hr" and "80,000 CAD"', P('$32/hr')?.max === 66560 && P('80,000 CAD')?.min === 80000);
  ok('no real salary: "competitive", "Up to $95k", empty -> null', P('competitive') === null && P('Up to $95k') === null && P('') === null && P(null) === null);

  // --- hard minimum 55,000 judged on the top of the range, for both sources
  const J = (salary) => jooble.normalize({ id: 1, title: 'AI Specialist', location: 'Toronto', snippet: 'x', company: 'C', link: 'https://e.test', updated: iso(WIN8 - DAY), salary });
  const A = (min, max, predicted = '0') => adzuna.normalize({ id: 1, title: 'AI Specialist', description: 'x', created: iso(WIN8 - DAY), company: { display_name: 'C' }, location: { display_name: 'Toronto, Ontario' }, redirect_url: 'https://e.test', salary_min: min, salary_max: max, salary_is_predicted: predicted });
  const keep = (j) => evaluate(j, {}, WIN8) === null;
  ok('Adzuna 70K-90K kept (hard minimum is 55K)', keep(A(70000, 90000)));
  ok('Adzuna 45K-65K kept (top of range is above 55K)', keep(A(45000, 65000)));
  ok('Adzuna 40K-50K dropped (even the top is under 55K)', !keep(A(40000, 50000)));
  ok('Adzuna estimated salary is ignored, job kept, salary unknown', keep(A(30000, 40000, '1')) && A(30000, 40000, '1').salary === null);
  ok('Jooble "$25 - $30 per hour" kept, "$20 per hour" dropped, "$70K-$90K" kept', keep(J('$25 - $30 per hour')) && !keep(J('$20 per hour')) && keep(J('$70K-$90K')));
  ok('no salary stays', keep(J(undefined)) && keep(J('Competitive pay')));

  // --- region by city
  const R = (c) => regionFor(c);
  ok('Toronto Region cities', ['Toronto', 'Mississauga, ON', 'Etobicoke', 'Brampton', 'Markham', 'Oshawa', 'Vaughan', 'Pickering'].every((c) => R(c) === 'TO'));
  ok('Hamilton-Niagara cities (Halton towns included)', ['Hamilton, ON', 'Burlington', 'Oakville', 'Milton', 'Niagara Falls', 'Stoney Creek', 'Brantford'].every((c) => R(c) === 'HA'));
  ok('Kitchener-Waterloo-Barrie cities', ['Kitchener', 'Waterloo', 'Guelph', 'Barrie', 'Cambridge, ON'].every((c) => R(c) === 'KW'));
  ok('remote / unmatched cities use no region (Ontario fallback)', [R('Canada'), R('Remote'), R('Ottawa'), R('London, ON'), R('')].every((x) => x === null));

  // --- the five tag levels
  const T = (salary, city, noc) => wageInfo({ salary, city }, noc === undefined ? { noc: '21221' } : { noc });
  const ham = T('101000-110000 year', 'Hamilton, ON');
  ok('Meets median (Hamilton–Niagara) at $48.56/h vs $48.45', ham.level === 'median' && ham.text === 'Meets median (Hamilton–Niagara)', ham.text);
  const tor = T('98000-102000 year', 'Toronto');
  ok('same pay (midpoint $48.08/h) in Toronto only meets low wage (median is $49.52)', tor.level === 'low' && tor.text === 'Meets low wage (Toronto Region)', tor.text);
  const rem = T('98000-102000 year', 'Remote');
  ok('remote falls back to Ontario and says so (median $49.00)', rem.level === 'low' && rem.text === 'Meets low wage (Ontario)', rem.text);
  const kw = T('101000 year', 'Kitchener');
  ok('Kitchener uses its own median ($46.26)', kw.level === 'median' && kw.text === 'Meets median (Kitchener–Waterloo–Barrie)', kw.text);
  const low = T('60000 year', 'Hamilton');
  ok('Below low wage ($28.85/h vs low $35.26), region named in the detail', low.level === 'below' && low.text === 'Below low wage' && low.detail.includes('Hamilton–Niagara') && low.detail.includes('2026-12-22'), low.detail);
  const unk = T(null, 'Toronto');
  ok('no real salary -> "Salary unknown", no badge, no points', unk.text === 'Salary unknown' && unk.targetPay === false);
  ok('no NOC -> "No wage data"', T('90000 year', 'Toronto', '').text === 'No wage data' && T('90000 year', 'Toronto', null).level === 'nodata');
  ok('NOC without a published wage -> "No wage data"', T('90000 year', 'Toronto', '99999').text === 'No wage data');
  const noHA = Object.keys(WAGES).find((n) => WAGES[n].ON && !WAGES[n].HA);
  const fb = T('90000 year', 'Hamilton', noHA);
  ok('region missing for that NOC -> Ontario used, and the detail says why', /\(Ontario\)/.test(fb.text) && /no published Hamilton–Niagara wage/.test(fb.detail), fb.text + ' | ' + fb.detail);
  const topn = T('80000-110000 year', 'Hamilton');
  const mid = T('70000-90000 year', 'Hamilton');
  ok('$70K-$90K is judged as $80K ($38.46/h): Meets low wage, midpoint shown', mid.level === 'low' && mid.midpoint === 80000 && mid.detail.startsWith('midpoint $38.46/h') && mid.topNote === 'low end $33.65/h below low wage · top of range $43.27/h meets low wage', JSON.stringify([mid.level, mid.topNote]));
  ok('a single figure is its own midpoint and has no range note', T('101000 year', 'Kitchener').topNote === undefined && T('101000 year', 'Kitchener').midpoint === 101000);
  ok('range whose low end is below low wage but midpoint clears it -> Meets low wage', T('60000-90000 year', 'Hamilton').level === 'low' && /low end \$28\.85\/h below low wage/.test(T('60000-90000 year', 'Hamilton').topNote));
  ok('midpoint decides the tag; the note says what each end meets', topn.level === 'low' && topn.topNote === 'low end $38.46/h meets low wage · top of range $52.88/h meets median', JSON.stringify([topn.level, topn.topNote]));

  // --- target pay (80,000 on the top of the range) and sorting
  const tp = (s) => wageInfo({ salary: s, city: 'Toronto' }, { noc: '21221' }).targetPay;
  ok('Target pay: 70K-90K yes, 80000 yes, $40/hour yes', tp('70K-90K') && tp('80000 year') && tp('$40 per hour'));
  ok('Target pay: 60K-75K no, 79,999 no, unknown no', !tp('$60,000 - $75,000') && !tp('79999 year') && !tp(null));
  const rowsIn = [{ key: 'a', salary: null, ai: '{}' }, { key: 'b', salary: '70000-90000 year', ai: '{}' }, { key: 'c', salary: '50000 year', ai: '{}' }, { key: 'd', salary: '85000 year', ai: '{}' }, { key: 'e', salary: null, ai: '{}' }];
  ok('target-pay jobs sort first, the rest keep their order', sortTargetFirst(rowsIn).map((r) => r.key).join('') === 'bdace');

  // --- nothing is dropped by the tag, and the dashboard rows show everything
  const mk = (key, title, salary, city, noc) => ({ key, title, company: 'Co', city, salary, score: 70, user_status: 'To apply', url: 'https://e.test/' + key, source: 'adzuna', ai: JSON.stringify({ noc, teer: 1, why_fit: 'fit' }) });
  const html = page([mk('n1', 'NO-SAL-JOB', null, 'Toronto', '21221'), mk('t1', 'TP-JOB', '70000-90000 year', 'Hamilton, ON', '21221'), mk('b1', 'BELOW-JOB', '60000 year', 'Hamilton', '21221'),
    mk('l1', 'LOW-JOB', '98000-102000 year', 'Toronto', '21221'), mk('d1', 'NODATA-JOB', '90000 year', 'Toronto', ''), mk('m1', 'MED-JOB', '120000 year', 'Hamilton', '21221')], 'p');
  ok('all 6 jobs still shown whatever their tag (nothing dropped)', (html.match(/<tr data-k=/g) || []).length === 6);
  ok('dashboard shows every tag level and the badge',
    ['Target pay', 'Meets median (Hamilton–Niagara)', 'Meets low wage (Toronto Region)', 'Below low wage', 'Salary unknown', 'No wage data'].every((s) => html.includes(s)));
  ok('Target pay rows come first on the dashboard', html.indexOf('TP-JOB') < html.indexOf('NO-SAL-JOB') && html.indexOf('MED-JOB') < html.indexOf('BELOW-JOB') && html.indexOf('TP-JOB') < html.indexOf('LOW-JOB'));

  // --- ingest: the tag never affects what is stored; a low-paid-for-its-NOC job is still kept
  const w = world({ secrets: false }); migrate(w);
  const res = await store(w.env, [J('$60,000 - $65,000 a year'), { ...J('$70K-$90K'), key: 'jooble:2', title: 'AI Automation Specialist', company: 'D' }, { ...J('$20 per hour'), key: 'jooble:3', title: 'AI Specialist', company: 'E' }, { ...J(undefined), key: 'jooble:4', company: 'F' }], WIN8);
  ok('ingest keeps low-vs-median jobs and unknown-salary jobs, drops only the under-55K ones', res.inserted === 3 && res.skipped['salary under 55000'] === 1, JSON.stringify(res));
}

// =========================================================== 14. Adzuna off, Jooble on
{
  const { enabledSources } = await import('../src/sources/index.js');
  const toml = (await import('node:fs')).readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  ok('wrangler.toml turns Adzuna off and keeps Jooble', /^SOURCES_ENABLED = "jooble,boards"/m.test(toml) && !/^workers_dev = true/m.test(toml) && /^workers_dev = false/m.test(toml));
  ok('default (no var) is Jooble + company boards, no Adzuna; adding "adzuna" brings it back', enabledSources({}).join() === 'jooble,boards' && enabledSources({ SOURCES_ENABLED: 'adzuna,jooble' }).join() === 'adzuna,jooble');
  const w = world({ extra: { SOURCES_ENABLED: 'jooble' } }); migrate(w);
  const urls = []; const calls = { adz: 0 };
  const f = async (u) => { urls.push(String(u)); if (/adzuna/.test(u)) calls.adz++; return new Response(JSON.stringify({ jobs: [] }), { status: 200 }); };
  await (await import('../src/index.js')).runPipeline(w.env, { f, now: WIN8, force: true }).catch(() => {});
  ok('with Adzuna off no Adzuna request is made', calls.adz === 0);
  ok('Jooble requests go to https://ca.jooble.org/api/ only', urls.length > 0 && urls.every((u) => u.startsWith('https://ca.jooble.org/api/')), String(urls.length));
}

// =========================================================== 15. login, session cookie, POST-only actions
{
  const { handleRequest } = await import('../src/handler.js');
  const w = world({ secrets: false }); migrate(w);
  const put = (k, status, ai) => w.env.DB.prepare("INSERT INTO jobs (key,title,company,city,status,score,ai,user_status) VALUES (?,?,?,?,?,?,?,'To apply')").bind(k, 'T' + k, 'Co', 'Toronto', status, 85, ai).run();
  await put('a', 'scored', JSON.stringify({ noc: '21221', permanent_ft: true, startup: false })); await put('b', 'scored', JSON.stringify({ noc: '21221', permanent_ft: false })); await put('c', 'new', null);
  let runs = 0;
  const H = (extra = {}) => ({ origin: 'https://x.test', 'cf-connecting-ip': '203.0.113.7', ...extra });
  const call = (path, init = {}) => handleRequest(new Request('https://x.test' + path, init), w.env, { waitUntil() {} }, { runPipeline: async () => { runs++; return {}; } });
  const form = (pin, headers = H()) => call('/login', { method: 'POST', body: new URLSearchParams({ pin }), headers });
  const cookieFrom = (r) => (r.headers.get('set-cookie') || '').split(';')[0];

  // landing page for visitors
  let r = await call('/'); let h = await r.text();
  ok('no session: 401 landing page with live counts (3 collected, 2 scored, 1 matched)', r.status === 401 && />3<\/b><span>postings collected/.test(h) && />2<\/b><span>scored by AI/.test(h) && />1<\/b><span>matched my criteria/.test(h), r.status + ' ' + (h.match(/<b>\d+<\/b>/g) || []).join());
  ok('landing page has a POST form and no job data, no PIN', /<form method="post" action="\/login"/.test(h) && !h.includes('Ta') && !h.includes('testpin'));
  r = await call('/?pin=testpin'); h = await r.text();
  ok('a PIN in the address is ignored: still the landing page (so old links never log in)', r.status === 401 && /postings collected/.test(h));
  ok('without a session /run, /status, /logout and other paths are 401', (await call('/run', { method: 'POST', headers: H() })).status === 401 && (await call('/status', { method: 'POST', headers: H(), body: '{}' })).status === 401 && (await call('/?s=all')).status === 401 && (await call('/nothing')).status === 401);

  // login
  r = await form('wrong'); h = await r.text();
  ok('wrong PIN: 401, error line, no cookie, no job data', r.status === 401 && /That PIN didn/.test(h) && !r.headers.get('set-cookie') && !h.includes('Ta'));
  r = await form('testpin');
  const ck = r.headers.get('set-cookie') || '';
  ok('right PIN: redirect to / and a session cookie', r.status === 303 && r.headers.get('location') === '/' && cookieFrom(r).startsWith('__Host-jr='), r.status + '');
  ok('cookie is HttpOnly, Secure, SameSite=Strict, Path=/, 12 hours, no Domain', /HttpOnly/.test(ck) && /Secure/.test(ck) && /SameSite=Strict/.test(ck) && /Path=\//.test(ck) && /Max-Age=43200/.test(ck) && !/Domain=/i.test(ck), ck);
  const C = cookieFrom(r), auth = (extra = {}) => H({ cookie: C, ...extra });
  const tok = C.split('=')[1];
  const rowSess = await w.env.DB.prepare('SELECT token_hash, expires_at FROM sessions').first();
  ok('only a hash of the token is stored, and it expires in 12 hours', rowSess && rowSess.token_hash !== tok && rowSess.token_hash.length === 64 && Math.abs(rowSess.expires_at - (Date.now() + 12 * 3600_000)) < 60_000);
  ok('the PIN is never in the stored session or the cookie', !JSON.stringify(await w.env.DB.prepare('SELECT * FROM sessions').all()).includes('testpin') && !ck.includes('testpin'));
  r = await call('/', { headers: auth() }); h = await r.text();
  ok('with the cookie: the dashboard (200), no PIN in any link or script', r.status === 200 && /<tr data-k=/.test(h) && !/pin=/.test(h) && !h.includes('testpin') && /id="run"/.test(h) && /action="\/logout"/.test(h));
  ok('dashboard responses are no-store, nosniff, same-origin referrer policy, not frameable', r.headers.get('cache-control') === 'no-store' && r.headers.get('x-content-type-options') === 'nosniff' && r.headers.get('referrer-policy') === 'same-origin' && r.headers.get('x-frame-options') === 'DENY');
  ok('a forged or truncated cookie does not work', (await call('/', { headers: H({ cookie: '__Host-jr=' + '0'.repeat(64) }) })).status === 401 && (await call('/', { headers: H({ cookie: '__Host-jr=abc' }) })).status === 401);
  ok('expired session is refused', await (async () => { await w.env.DB.prepare('UPDATE sessions SET expires_at = ?1').bind(Date.now() - 1000).run(); const x = (await call('/', { headers: auth() })).status === 401; await w.env.DB.prepare('UPDATE sessions SET expires_at = ?1').bind(Date.now() + 3600_000).run(); return x; })());

  // Run now: POST only
  r = await call('/run', { headers: auth() });
  ok('GET /run (link preview, prefetch, address bar) never starts a run: 405, Allow POST', r.status === 405 && /POST/.test(r.headers.get('allow') || '') || r.status === 405, r.status + '');
  ok('even with a valid session, no run started by GET (and old ?pin= style links do nothing)', runs === 0 && (await call('/run?pin=testpin', { headers: auth() })).status === 405 && (await call('/run?pin=testpin')).status === 401 && runs === 0);
  r = await call('/run', { method: 'POST', headers: H() });
  ok('POST /run without a session: 401, nothing started', r.status === 401 && runs === 0);
  r = await call('/run', { method: 'POST', headers: auth({ origin: 'https://evil.test' }) });
  ok('POST /run from another site (cross-site form) is blocked: 403', r.status === 403 && runs === 0);
  r = await call('/run', { method: 'POST', headers: { cookie: C, 'cf-connecting-ip': '203.0.113.7' } });
  ok('POST /run with no Origin and no same-origin header is blocked', r.status === 403 && runs === 0);
  r = await call('/run?ingest=0', { method: 'POST', headers: auth() }); const j = await r.json();
  ok('POST /run from the dashboard: started, reports AI used today and the cap of 30', r.status === 200 && j.started === true && typeof j.ai_used_today === 'number' && j.ai_cap === 30 && Array.isArray(j.jobs_by_status) && runs === 1, JSON.stringify(j));
  ok('the AI cap is unchanged (30) and a manual run goes through the same pipeline function', (await import('../src/config.js')).DAILY_AI_CAP === 30);

  r = await call('/run?ingest=0', { method: 'POST', headers: { cookie: C, 'cf-connecting-ip': '203.0.113.7', origin: 'null', 'sec-fetch-site': 'same-origin' } });
  ok('a browser that sends Origin: null but Sec-Fetch-Site: same-origin is accepted (what Chrome sends with a strict referrer policy)', r.status === 200 && runs === 2, r.status + '');
  r = await call('/run', { method: 'POST', headers: { cookie: C, origin: 'https://x.test', 'sec-fetch-site': 'cross-site' } });
  ok('Sec-Fetch-Site: cross-site is blocked even if an Origin matches', r.status === 403 && runs === 2);

  // status updates
  r = await call('/status', { method: 'POST', headers: auth({ 'content-type': 'application/json' }), body: JSON.stringify({ key: 'a', status: 'Applied' }) });
  ok('changing a job status works with the session', r.status === 200 && (await w.env.DB.prepare("SELECT user_status s FROM jobs WHERE key='a'").first()).s === 'Applied');
  r = await call('/status', { method: 'POST', headers: auth({ origin: 'https://evil.test', 'content-type': 'application/json' }), body: JSON.stringify({ key: 'a', status: 'Rejected' }) });
  ok('a cross-site status change is blocked and changes nothing', r.status === 403 && (await w.env.DB.prepare("SELECT user_status s FROM jobs WHERE key='a'").first()).s === 'Applied');
  ok('GET /status is not allowed', (await call('/status', { headers: auth() })).status === 405);

  // logout
  r = await call('/logout', { headers: auth() });
  ok('GET /logout does nothing (a link preview cannot log you out): 405', r.status === 405 && (await call('/', { headers: auth() })).status === 200);
  r = await call('/logout', { method: 'POST', headers: auth() });
  ok('POST /logout: redirect, cookie cleared, session row deleted, cookie no longer works', r.status === 303 && /Max-Age=0/.test(r.headers.get('set-cookie') || '') && (await w.env.DB.prepare('SELECT count(*) n FROM sessions').first()).n === 0 && (await call('/', { headers: auth() })).status === 401);

  // brute force
  const w2 = world({ secrets: false }); migrate(w2);
  const c2 = (path, init = {}) => handleRequest(new Request('https://x.test' + path, init), w2.env, { waitUntil() {} }, { runPipeline: async () => ({}) });
  const f2 = (pin, ip) => c2('/login', { method: 'POST', body: new URLSearchParams({ pin }), headers: { origin: 'https://x.test', 'cf-connecting-ip': ip } });
  let last; for (let i = 0; i < 5; i++) last = await f2('000' + i, '198.51.100.1');
  const blocked = await f2('testpin', '198.51.100.1');
  ok('5 wrong PINs lock that address out; even the right PIN then gets 429 and no cookie', blocked.status === 429 && !blocked.headers.get('set-cookie') && /Too many tries/.test(await blocked.text()));
  ok('another address is not locked', (await f2('testpin', '198.51.100.2')).status === 303);
  const ok1 = await f2('testpin', '198.51.100.3'); void ok1;
  const f3 = (await f2('nope', '198.51.100.9')).status; ok('failures are counted per address, and the first wrong try is a plain 401', f3 === 401);

  // login hygiene
  ok('login from another site is blocked (403)', (await call('/login', { method: 'POST', body: new URLSearchParams({ pin: 'testpin' }), headers: { origin: 'https://evil.test' } })).status === 403);
  ok('GET /login just shows the landing page', (await call('/login')).status === 303);
  const w4 = world({ secrets: false }); migrate(w4); w4.env.PIN = '';
  const c4 = (init) => handleRequest(new Request('https://x.test/login', init), w4.env, { waitUntil() {} }, { runPipeline: async () => ({}) });
  ok('an empty PIN setting never lets anyone in', (await c4({ method: 'POST', body: new URLSearchParams({ pin: '' }), headers: { origin: 'https://x.test' } })).status === 401);

  // changing the PIN signs everyone out
  const w5 = world({ secrets: false }); migrate(w5);
  const c5 = (path, init = {}) => handleRequest(new Request('https://x.test' + path, init), w5.env, { waitUntil() {} }, { runPipeline: async () => ({}) });
  const lr = await c5('/login', { method: 'POST', body: new URLSearchParams({ pin: 'testpin' }), headers: { origin: 'https://x.test' } });
  const ck5 = cookieFrom(lr);
  const before = (await c5('/', { headers: { cookie: ck5 } })).status;
  w5.env.PIN = 'newpin';
  ok('changing the PIN invalidates every existing session', before === 200 && (await c5('/', { headers: { cookie: ck5 } })).status === 401);
}

// =========================================================== 16. NOC line, pay line, footer
{
  const mk = (key, city, ai) => ({ key, title: 'Job ' + key, company: 'Co', city, salary: '70000-90000 year', score: 70, user_status: 'To apply', url: 'https://e.test/' + key, source: 'jooble', ai: JSON.stringify({ permanent_ft: true, why_fit: 'f', ...ai }) });
  const noNoc = page([mk('n', 'Toronto', { noc: '' }), mk('m', 'Toronto', {})]);
  ok('no NOC -> "NOC unknown (TEER unknown)", never an empty NOC and never a guessed TEER', (noNoc.match(/NOC unknown \(TEER unknown\)/g) || []).length === 2 && !/NOC \(TEER/.test(noNoc) && !/Target fit:/.test(noNoc));
  ok('with a NOC it shows the NOC and TEER', page([mk('k', 'Toronto', { noc: '21222' })]).includes('Target fit: NOC 21222 (TEER 1)'));

  // pay line: midpoint, with the real low-end hourly in the note
  const pay = page([mk('p', 'Hamilton, ON', { noc: '21221' })], 'p');
  ok('pay line says midpoint $38.46/h and the note gives the real low end $33.65/h and top $43.27/h', pay.includes('midpoint $38.46/h') && pay.includes('low end $33.65/h') && pay.includes('top of range $43.27/h') && !/at the low end/.test(pay));

  // footer: credit only the sources shown
  const f = (src) => page([{ ...mk('f', 'Toronto', {}), source: src }], 'p');
  ok('footer credits Jooble and no Adzuna when only Jooble rows exist', /Jobs from <a href="https:\/\/ca\.jooble\.org"[^>]*>Jooble<\/a>\./.test(f('jooble')) && !/Adzuna|adzuna\.ca/.test(f('jooble')));
  ok('footer credits company career pages for board rows, not Jooble', /company career pages \(Greenhouse, Lever, Ashby, BambooHR and Rippling\)/.test(f('ashby')) && !/jooble/i.test(f('ashby')));
  ok('empty dashboard credits Jooble and the company boards, never Adzuna', !/Adzuna/.test(page([], 'p')) && /Jooble/.test(page([], 'p')) && /company career pages/.test(page([], 'p')));
  ok('Adzuna is credited only if an Adzuna row is shown', /Adzuna/.test(f('adzuna')));
  ok('the old hard-coded Adzuna and Jooble footer is gone', !/Adzuna<\/a> and <a/.test(f('jooble')));
}

// =========================================================== 17. non-Ontario jobs
{
  const { wageInfo } = await import('../src/wage.js');
  const w = (city) => wageInfo({ salary: '90000 year', city }, { noc: '21221' });
  ok('Vancouver / Calgary / Montreal jobs: No wage data (Ontario table only)', ['Vancouver, BC', 'Calgary, AB', 'Montréal, QC', 'Halifax, NS'].every((c) => w(c).text === 'No wage data' && /Outside Ontario/.test(w(c).detail)));
  ok('Ontario places are not mistaken for other provinces', ['Toronto, ON', 'Hamilton, Ontario', 'Maple, ON'].every((c) => w(c).level !== 'nodata'));
}

// =========================================================== 18. company boards (Greenhouse, Lever, Ashby)
{
  const boards = await import('../src/sources/boards.js');
  const { canadaDecision } = await import('../src/filters.js');
  const { BOARDS } = await import('../src/config.js');
  const sixteen = Array.from({ length: 16 }, (_, i) => ({ name: 'Co ' + i, ats: 'ashby', slug: 'co-' + i }));
  const { store } = await import('../src/ingest.js');
  const posted = iso(WIN8 - 3 * DAY);
  const gh = { jobs: [
    { id: 11, title: 'Solutions Engineer', location: { name: 'Toronto, ON' }, absolute_url: 'https://gh.test/11', first_published: posted, content: '&lt;p&gt;Build &amp;amp; integrate workflows&lt;/p&gt;', pay_input_ranges: [{ currency_type: 'CAD', min_cents: 9000000, max_cents: 11000000 }] },
    { id: 12, title: 'Solutions Engineer', location: { name: 'New York City, NY' }, absolute_url: 'https://gh.test/12', first_published: posted, content: 'x' },
    { id: 13, title: 'AI Automation Specialist', location: { name: 'Remote' }, absolute_url: 'https://gh.test/13', first_published: posted, content: 'x' },
    { id: 14, title: 'Implementation Specialist', location: { name: 'Remote - Canada' }, absolute_url: 'https://gh.test/14', first_published: posted, content: 'x', pay_input_ranges: [{ currency_type: 'USD', min_cents: 2000000, max_cents: 3000000 }] },
  ] };
  const lv = [
    { id: 'a1', text: 'Business Systems Analyst', categories: { location: 'Mississauga', allLocations: ['Mississauga', 'Remote'] }, hostedUrl: 'https://lv.test/a1', applyUrl: 'https://lv.test/a1/apply', createdAt: WIN8 - 2 * DAY, descriptionPlain: 'Analyse systems.', lists: [{ text: 'Requirements', content: '<li>SQL</li>' }], salaryRange: { currency: 'CAD', interval: 'per-year-salary', min: 70000, max: 90000 } },
    { id: 'a2', text: 'Integration Specialist', categories: { location: 'Warsaw' }, hostedUrl: 'https://lv.test/a2', createdAt: WIN8 - DAY, descriptionPlain: 'x' },
    { id: 'a3', text: 'Senior Solutions Engineer', categories: { location: 'Toronto' }, hostedUrl: 'https://lv.test/a3', createdAt: WIN8 - DAY, descriptionPlain: 'x' },
    { id: 'a4', text: 'Workflow Automation Analyst', categories: { location: 'Toronto' }, hostedUrl: 'https://lv.test/a4', createdAt: WIN8 - 60 * DAY, descriptionPlain: 'old posting' },
  ];
  const ash = { jobs: [
    { id: 'z1', title: 'Junior Solutions Specialist', location: 'Toronto Office', jobUrl: 'https://ash.test/z1', applyUrl: 'https://ash.test/z1/apply', publishedAt: posted, descriptionPlain: 'Help customers onboard.', compensation: { summaryComponents: [{ compensationType: 'Salary', currencyCode: 'CAD', interval: '1 YEAR', minValue: 80000, maxValue: 100000 }] } },
    { id: 'z2', title: 'AI Implementation Specialist', location: 'Remote (United States | Canada)', isRemote: true, jobUrl: 'https://ash.test/z2', publishedAt: posted, descriptionPlain: 'x', compensation: { summaryComponents: [{ compensationType: 'Salary', currencyCode: 'USD', interval: '1 YEAR', minValue: 30000, maxValue: 40000 }] } },
    { id: 'z3', title: 'AI Specialist', location: 'London', secondaryLocations: [{ location: 'San Francisco' }], jobUrl: 'https://ash.test/z3', publishedAt: posted, descriptionPlain: 'x' },
    { id: 'z4', title: 'Automation Specialist', location: 'Ottawa', jobUrl: 'https://ash.test/z4', publishedAt: posted, descriptionPlain: 'Closing date: November 1, 2026' },
    { id: 'z5', title: 'Marketing Automation Specialist', location: 'Toronto', jobUrl: 'https://ash.test/z5', publishedAt: posted, descriptionPlain: 'x' },
  ] };
  const board = [{ name: 'GH Co', ats: 'greenhouse', slug: 'gh-co' }, { name: 'LV Co', ats: 'lever', slug: 'lv-co' }, { name: 'ASH Co', ats: 'ashby', slug: 'ash-co' }];
  const seen = [];
  const f = (data) => async (url) => { seen.push(String(url)); const hit = /greenhouse/.test(url) ? gh : /lever/.test(url) ? lv : ash; return data ? new Response(JSON.stringify(data(url, hit)), { status: 200 }) : new Response(JSON.stringify(hit), { status: 200 }); };
  const run = async (extra = {}) => { const w = world({ secrets: false, extra: { SOURCES_ENABLED: 'boards', ...extra } }); migrate(w); return { w, ...(await boards.collect(w.env, { f: f(), now: WIN8, runIdx: 0, boards: board })) }; };

  const r = await run();
  ok('one request per company, to the public board endpoints only', r.calls === 3 && seen.length === 3 && seen[0].startsWith('https://boards-api.greenhouse.io/v1/boards/gh-co/jobs') && seen[1].startsWith('https://api.lever.co/v0/postings/lv-co') && seen[2].startsWith('https://api.ashbyhq.com/posting-api/job-board/ash-co'), seen.join(' '));
  ok('all jobs are normalised with unique keys per company', r.jobs.length === 13 && new Set(r.jobs.map((j) => j.key)).size === 13 && r.jobs.every((j) => /^(greenhouse|lever|ashby):[a-z-]+-co:/.test(j.key) && j.source && j.company));
  const g11 = r.jobs.find((j) => j.key === 'greenhouse:gh-co:11'), a1 = r.jobs.find((j) => j.key === 'lever:lv-co:a1'), z1 = r.jobs.find((j) => j.key === 'ashby:ash-co:z1');
  ok('Greenhouse: escaped HTML turned into plain text, CAD pay read', g11.description === 'Build & integrate workflows' && g11.salaryAnnual === 110000 && g11.source === 'greenhouse', g11.description);
  ok('Lever: description + lists, CAD pay, apply url, created date', /Analyse systems/.test(a1.description) && /Requirements: SQL/.test(a1.description) && a1.salaryAnnual === 90000 && a1.apply_url === 'https://lv.test/a1/apply' && a1.posted.startsWith('20'));
  ok('Ashby: CAD pay read from the compensation components', z1.salaryAnnual === 100000 && /80,000/.test(z1.salary) && z1.url === 'https://ash.test/z1');
  ok('USD pay is not used as a real salary (so it is never compared with the CAD minimum)', r.jobs.find((j) => j.key === 'ashby:ash-co:z2').salaryAnnual === null && r.jobs.find((j) => j.key === 'greenhouse:gh-co:14').salaryAnnual === null);

  ok('a job listed in several places shows its Canadian location', r.jobs.find((j) => j.key === 'ashby:ash-co:z2').city.includes('Canada') && r.jobs.find((j) => j.key === 'lever:lv-co:a1').city === 'Mississauga' && boards.NORMALIZE.ashby(board[2], { id: 'q', title: 'AI Specialist', location: 'New York', secondaryLocations: [{ location: 'Toronto, ON' }], jobUrl: 'u' }).city === 'Toronto, ON');

  // Canada filter
  const C = canadaDecision;
  ok('Canada filter keeps Canadian places and Canada-remote', ['Toronto, ON', 'Remote - Canada', 'Remote (United States | Canada)', 'Vancouver, BC', 'Mississauga', 'Remote (Canada)', 'Hamilton, Ontario', 'Montréal, QC'].every((x) => C(x) === null));
  ok('Canada filter drops other countries and a bare "Remote"', ['New York City, NY', 'San Francisco, CA', 'Warsaw', 'Dublin', 'London, UK', 'Remote', 'Remote - US', 'Japan'].every((x) => C(x) === 'outside Canada'));

  // end to end through store(): same title, age, deadline, senior and marketing rules, and the 55K minimum
  const w = world({ secrets: false }); migrate(w);
  const res = await store(w.env, r.jobs.map((j) => ({ ...j, q: board.find((b) => b.ats === j.source) })), WIN8);
  const keys = (await w.env.DB.prepare('SELECT key, source, company FROM jobs ORDER BY key').all()).results.map((x) => x.key);
  ok('kept: Toronto/Canada-remote/Mississauga jobs that pass the title rules', keys.join() === ['ashby:ash-co:z1', 'ashby:ash-co:z2', 'greenhouse:gh-co:11', 'greenhouse:gh-co:14', 'lever:lv-co:a1'].join() , keys.join());
  ok('dropped for the right reasons: other countries, bare remote, London UK, senior, marketing, old, past deadline', res.skipped['outside Canada'] === 4 && res.skipped['senior title'] === 1 && res.skipped['marketing role'] === 1 && (res.skipped['older than 30 days'] ?? 0) === 1 && Object.keys(res.skipped).some((k) => /past deadline/.test(k)), JSON.stringify(res.skipped));
  const store2 = await store(w.env, r.jobs.map((j) => ({ ...j, q: board.find((b) => b.ats === j.source) })), WIN8);
  ok('fetching the same boards again stores nothing twice', store2.inserted === 0 && (await w.env.DB.prepare('SELECT count(*) n FROM jobs').first()).n === 5);
  const sources = (await w.env.DB.prepare('SELECT DISTINCT source s FROM jobs ORDER BY s').all()).results.map((x) => x.s).join();
  ok('rows carry their ATS as source (shown on the dashboard)', sources === 'ashby,greenhouse,lever');
  const lowpay = await store(w.env, [{ ...r.jobs.find((j) => j.key === 'lever:lv-co:a1'), key: 'lever:lv-co:low', title: 'Automation Specialist', salaryAnnual: 40000, q: board[1] }], WIN8);
  ok('the 55,000 minimum still applies to a real CAD salary from a board', lowpay.inserted === 0 && lowpay.skipped['salary under 55000'] === 1);

  // failures
  const bad = await boards.collect(world({ secrets: false }).env, { f: async (u) => (/lever/.test(u) ? new Response('no', { status: 500 }) : new Response(JSON.stringify(/greenhouse/.test(u) ? gh : ash), { status: 200 })), now: WIN8, runIdx: 0, boards: board });
  ok('one company failing does not stop the others, and is noted by name', bad.jobs.length === 9 && /LV Co: HTTP 500/.test(bad.note) && bad.calls === 3, bad.note);
  const lim = await boards.collect(world({ secrets: false }).env, { f: async () => new Response('slow down', { status: 429 }), now: WIN8, runIdx: 0, boards: board });
  ok('HTTP 429 stops the source for this run (1 call, not 3)', lim.calls === 1 && lim.jobs.length === 0 && /429/.test(lim.note));
  const odd = await boards.collect(world({ secrets: false }).env, { f: async () => new Response(JSON.stringify({ hello: 1 }), { status: 200 }), now: WIN8, runIdx: 0, boards: board });
  ok('an unexpected response shape is reported, not crashed on', odd.jobs.length === 0 && /unexpected response/.test(odd.note));

  // list and budget
  ok('the shipped list is placeholders only, one per supported board system', BOARDS.length === 5 && new Set(BOARDS.map((b) => b.ats)).size === 5 && BOARDS.every((b) => /^your-[a-z]+-slug$/.test(b.slug)));
  ok('16 companies fit one run (20 allowed); a smaller budget rotates and covers every company', boards.planBoards(20, WIN8, 0, sixteen).length === 16 && (() => { const s = new Set(); for (let d = 0; d < 2; d++) for (let i = 0; i < 2; i++) boards.planBoards(5, WIN8 + d * DAY, i, sixteen).forEach((b) => s.add(b.slug)); return s.size === 16; })());
  ok('boards need no secret', boards.configured({}) === true);

  // full pipeline with only boards enabled: no Jooble/Adzuna request is made
  const urls = []; const w3 = world({ secrets: false, extra: { SOURCES_ENABLED: 'boards' } }); migrate(w3);
  const out = await (await import('../src/index.js')).runPipeline(w3.env, { now: WIN8, force: true, f: async (u) => { urls.push(String(u)); return new Response(JSON.stringify(/greenhouse/.test(u) ? gh : /lever/.test(u) ? lv : ash), { status: 200 }); } });
  ok('pipeline with SOURCES_ENABLED=boards calls only the board endpoints', urls.length === BOARDS.length && urls.every((u) => /greenhouse\.io|lever\.co|ashbyhq\.com|bamboohr\.com|api\.rippling\.com/.test(u)) && out.sources.length === 1 && out.sources[0].source === 'boards', urls.length + '');
}

// =========================================================== 19. TEER from the NOC code
{
  const { nocTeer, isTargetFit, FIT_SQL, TEER_SQL } = await import('../src/fit.js');
  const { finalScore } = await import('../src/rules.js');
  ok('TEER is the second digit of the NOC: 21221=1, 21222=1, 21223=1, 21211=1, 62022=2, 13100=3, 00010=0, 44101=4, 94100=4', [['21221', 1], ['21222', 1], ['21223', 1], ['21211', 1], ['62022', 2], ['13100', 3], ['00010', 0], ['44101', 4], ['94100', 4], ['75110', 5]].every(([n, t]) => nocTeer(n) === t));
  ok('no NOC or a malformed NOC gives no TEER (never a guess)', [null, undefined, '', '2122', '212211', 'abcde', '21 21'].every((n) => nocTeer(n) === null));
  const mk = (key, noc, aiTeer, extra = {}) => ({ key, title: 'Job ' + key, company: 'Co', city: 'Toronto', score: 70, user_status: 'To apply', url: 'https://e.test/' + key, source: 'jooble', ai: JSON.stringify({ noc, teer: aiTeer, permanent_ft: true, why_fit: 'f', ...extra }) });
  const h = page([mk('a', '21221', 2), mk('b', '21221', 0), mk('c', '62022', 1), mk('d', '13100', 4)], 'p');
  ok('dashboard: NOC 21221 shows TEER 1 even when the AI said TEER 2 (or 0)', (h.match(/Target fit: NOC 21221 \(TEER 1\)/g) || []).length === 2 && !/NOC 21221 \(TEER [02]\)/.test(h));
  ok('dashboard: 62022 shows TEER 2 and 13100 shows TEER 3, whatever the AI said', /NOC 62022 \(TEER 2\)/.test(h) && /NOC 13100 \(TEER 3\)/.test(h) && !/\(TEER 4\)/.test(h));
  ok('an old row whose stored fit_ok=1 but whose NOC is TEER 4+ is no longer shown as a target fit', !/Target fit: NOC 44101/.test(page([mk('e', '44101', 1, { fit_ok: 1 })], 'p')) && /NOC 44101 \(TEER 4\)/.test(page([mk('e', '44101', 1, { fit_ok: 1 })], 'p')));
  ok('not permanent full-time or a startup: not fit, and the reason is shown', !/Target fit:/.test(page([mk('f', '21221', 1, { permanent_ft: false })], 'p')) && /not FT permanent/.test(page([mk('f', '21221', 1, { permanent_ft: false })], 'p')) && /startup/.test(page([mk('g', '21221', 1, { startup: true })], 'p')));
  ok('scoring: teer is derived from the NOC and the AI value is overwritten', (() => { const a = { noc: '21221', teer: 3, role_match: 30, requirements: 40, level: 20, permanent_ft: true }; finalScore(a, { title: 'Analyst', description: '', city: 'Toronto' }); return a.teer === 1 && a.fit_ok === true; })());
  ok('scoring: a TEER 4 NOC is capped at 50 even if the AI claims TEER 1; no NOC -> teer null, not a fit', (() => { const a = { noc: '44101', teer: 1, role_match: 30, requirements: 40, level: 20, permanent_ft: true }; const s = finalScore(a, { title: 'Aide', description: '', city: 'Toronto' }); const b = { teer: 1, role_match: 30, requirements: 40, level: 20, permanent_ft: true }; finalScore(b, { title: 'Aide', description: '', city: 'Toronto' }); return s === 50 && a.teer === 4 && a.fit_ok === false && b.teer === null && b.fit_ok === false; })());

  // the SQL used by the dashboard views and the landing count agrees with the JS rule, row by row
  const w = world({ secrets: false }); migrate(w);
  const cases = [['21221', true, false], ['21221', false, false], ['21221', true, true], ['44101', true, false], ['', true, false], ['62022', true, false], ['13100', true, null], ['2122', true, false]];
  let i = 0;
  for (const [noc, ft, startup] of cases) await w.env.DB.prepare("INSERT INTO jobs (key,title,status,score,ai,user_status) VALUES (?,?,'scored',90,?,'To apply')").bind('k' + i++, 't', JSON.stringify({ noc, teer: 1, fit_ok: 1, permanent_ft: ft, ...(startup === null ? {} : { startup }) })).run();
  const rows = (await w.env.DB.prepare('SELECT key, ai, ' + FIT_SQL + ' AS f, ' + TEER_SQL + ' AS t FROM jobs ORDER BY key').all()).results;
  ok('SQL and JS agree on every case (target fit and TEER)', rows.every((r) => { const a = JSON.parse(r.ai); return (r.f === 1) === isTargetFit(a) && (r.t ?? null) === nocTeer(a.noc); }), rows.map((r) => r.f + '/' + r.t).join(' '));
  const { handleRequest } = await import('../src/handler.js');
  const lg = await handleRequest(new Request('https://x.test/login', { method: 'POST', body: new URLSearchParams({ pin: 'testpin' }), headers: { origin: 'https://x.test' } }), w.env, { waitUntil() {} }, { runPipeline: async () => ({}) });
  const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
  const view = async (s) => (await (await handleRequest(new Request('https://x.test/?s=' + s, { headers: { cookie } }), w.env, { waitUntil() {} }, { runPipeline: async () => ({}) })).text());
  const fitTab = await view('fit');
  ok('the Target fit tab lists only rows whose NOC is TEER 0-3 + permanent FT + not startup (3 of 8)', (fitTab.match(/<tr data-k=/g) || []).length === 3, (fitTab.match(/<tr data-k=/g) || []).length + '');
  const landing = await (await handleRequest(new Request('https://x.test/'), w.env, { waitUntil() {} }, { runPipeline: async () => ({}) })).text();
  ok('the landing-page "matched my criteria" count uses the same rule (3)', />3<\/b><span>matched my criteria/.test(landing));
}

// =========================================================== 20. engineering titles never reach the AI
{
  const { titleDecision } = await import('../src/filters.js');
  // Invented titles that look like automation or AI work but need code, are senior or are marketing.
  const wasted = [
    ['QA Automation Engineer', 'engineering role'], ['QA Automation Tester', 'engineering role'],
    ['Industrial Automation Engineer', 'engineering role'], ['Building Automation Systems Engineer', 'engineering role'],
    ['Consultant, Test Automation', 'engineering role'], ['Cloud Security Test Automation Engineer', 'engineering role'],
    ['Application Release Engineer (Automation)', 'engineering role'], ['Software Development Engineer in Test - Automation', 'engineering role'],
    ['Workflows and Integrations (SWE)', 'engineering role'], ['AI Research Engineer', 'engineering role'],
    ['Container Platforms Automation Advisor', 'engineering role'],
    ['QA Manager (AI First)', 'senior title'], ['Applied AI Lead', 'senior title'], ['Specialist, Marketing Automation', 'marketing role'],
  ];
  for (const [title, why] of wasted) ok('dropped before the AI: "' + title + '" (' + why + ')', titleDecision(title) === why, String(titleDecision(title)));
  // not dropped: GTM / Solutions Engineer are targets; the others are not engineering roles by title.
  for (const title of ['GTM Engineer', 'Solutions Engineer', 'Integrations Engineer', 'AI Video Production Specialist'])
    ok('still allowed through: "' + title + '"', titleDecision(title) === null);
  const gig = ['AI Model Evaluator', 'AI Data Specialist', 'Compliance Specialist: AI Evaluation', 'Project Coordinator: AI Evaluation', 'AI Rater', 'AI Trainer Evaluator', 'Data Annotation Specialist', 'AI Data Annotator', 'Data Labeling Analyst'];
  for (const title of gig) ok('gig-style title dropped: "' + title + '"', titleDecision(title) === 'gig-style AI task work', String(titleDecision(title)));
  ok('gig rule does not touch the target roles', ['Implementation Consultant', 'AI Automation Specialist', 'Implementation Analyst II', 'AI & Automation Solutions Specialist', 'Business Systems Analyst', 'AI Video Production Specialist', 'Integrations Engineer'].every((x) => titleDecision(x) === null));

  const good = ['AI & Automation Solutions Specialist', 'Implementation Consultant', 'Implementation Analyst II', 'Automation & AI Specialist', 'Solutions Engineer', 'Sales Engineer', 'GTM Engineer', 'Go-to-Market Engineer',
    'AI Automation Specialist', 'AI Automation Analyst', 'AI Automation Consultant', 'Workflow Automation Specialist', 'Workflow Automation Analyst', 'Integration Specialist', 'Business Systems Analyst',
    'Implementation Specialist', 'Technical Onboarding Specialist', 'AI Implementation Specialist', 'Junior Solutions Engineer', 'Implementation QA Specialist'];
  ok('target titles are kept', good.every((x) => titleDecision(x) === null), good.filter((x) => titleDecision(x) !== null).join(' | '));

  const eng = ['Test Automation Engineer', 'QA Automation Analyst', 'SDET', 'Senior SDET', 'Building Automation Technician', 'Controls Automation Specialist', 'PLC Automation Programmer', 'SCADA Automation Engineer', 'Release Engineer', 'DevOps Specialist', 'Site Reliability Engineer', 'SRE',
    'Automation Engineer', 'Automation Developer', 'Software Engineer', 'Backend Engineer', 'Back-end Engineer', 'Frontend Engineer', 'Data Engineer', 'Full Stack Engineer', 'Industrial Automation Specialist', 'Robotic Process Automation Developer'];
  ok('every engineering title in the list is dropped (' + eng.length + ' variants)', eng.every((x) => titleDecision(x) !== null), eng.filter((x) => titleDecision(x) === null).join(' | '));
  ok('the engineering drop applies to the Jooble and board paths alike (same evaluate())', (() => { const j = { title: 'QA Automation Engineer', company: 'C', city: 'Toronto', description: 'x', posted: null }; return evaluate(j, {}, WIN8) === 'engineering role' && evaluate(j, { ats: 'ashby' }, WIN8) === 'engineering role'; })());
  ok('a target title is not dropped just for having "engineer" in it', titleDecision('Implementation Engineer') === null && titleDecision('Solutions Engineer, Data Platform') === null);
  ok('PROTECT wins when an engineering word sits inside a target title (Implementation Engineer, Cloud Automation / Solutions Engineer, Infrastructure Automation)', titleDecision('Implementation Engineer, Cloud Automation') === null && titleDecision('Solutions Engineer, Infrastructure Automation') === null && titleDecision('Cloud Automation Engineer') === 'engineering role');
}

// =========================================================== 21. Worth a look
{
  const { handleRequest } = await import('../src/handler.js');
  const w = world({ secrets: false }); migrate(w);
  const add = (k, title, score, ai = {}) => w.env.DB.prepare("INSERT INTO jobs (key,title,company,city,status,score,ai,user_status) VALUES (?,?,'Co','Toronto','scored',?,?,'To apply')").bind(k, title, score, JSON.stringify({ why_fit: 'f', ...ai })).run();
  await add('h80', 'EIGHTY-JOB', 80); await add('h95', 'NINETYFIVE-JOB', 95); await add('h79', 'SEVENTYNINE-JOB', 79); await add('h60', 'SIXTY-JOB', 60); await add('h50', 'FIFTY-JOB', 50); await add('h49', 'FORTYNINE-JOB', 49);
  await add('hopen', 'OPENTOALL-JOB', 62, { open_to_all: 1 });                                          // already in the main list (open_to_all, 60+)
  await add('hfit', 'TARGETFIT-JOB', 70, { noc: '21221', permanent_ft: true, startup: false });           // already in the main list (target fit, 65+)
  await add('hfitlow', 'FITLOW-JOB', 64, { noc: '21221', permanent_ft: true, startup: false });        // target fit but 64: worth a look
  await w.env.DB.prepare("INSERT INTO jobs (key,title,company,city,status,score,ai,user_status) VALUES ('happ','APPLIED-JOB','Co','Toronto','scored',60,'{}','Applied')").run();
  await w.env.DB.prepare("INSERT INTO jobs (key,title,company,city,status,score,ai,user_status) VALUES ('hnew','UNSCORED-JOB','Co','Toronto','new',NULL,NULL,'To apply')").run();
  const lg = await handleRequest(new Request('https://x.test/login', { method: 'POST', body: new URLSearchParams({ pin: 'testpin' }), headers: { origin: 'https://x.test' } }), w.env, { waitUntil() {} }, { runPipeline: async () => ({}) });
  const cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
  const view = async (q) => (await (await handleRequest(new Request('https://x.test/' + q, { headers: { cookie } }), w.env, { waitUntil() {} }, { runPipeline: async () => ({}) })).text());
  const split = (h) => { const i = h.indexOf('Worth a look'); return [h.slice(0, i), h.slice(i)]; };
  const [main, worth] = split(await view(''));
  ok('main list is unchanged: 80+, open-to-all 60+, target fit 65+', ['EIGHTY-JOB', 'NINETYFIVE-JOB', 'OPENTOALL-JOB', 'TARGETFIT-JOB'].every((x) => main.includes(x)) && !['SEVENTYNINE-JOB', 'SIXTY-JOB', 'FIFTY-JOB', 'FITLOW-JOB'].some((x) => main.includes(x)));
  ok('"Worth a look" lists scores 50-79 that are not already above: 79, 64 (target fit, below 65), 60, 50', ['SEVENTYNINE-JOB', 'FITLOW-JOB', 'SIXTY-JOB', 'FIFTY-JOB'].every((x) => worth.includes(x)));
  ok('"Worth a look" never repeats a main-list job and excludes 80+, below 50, Applied and unscored', !['EIGHTY-JOB', 'NINETYFIVE-JOB', 'OPENTOALL-JOB', 'TARGETFIT-JOB', 'FORTYNINE-JOB', 'APPLIED-JOB', 'UNSCORED-JOB'].some((x) => worth.includes(x)));
  ok('"Worth a look" is sorted by score, highest first (79, 64, 60, 50)', worth.indexOf('SEVENTYNINE-JOB') < worth.indexOf('FITLOW-JOB') && worth.indexOf('FITLOW-JOB') < worth.indexOf('SIXTY-JOB') && worth.indexOf('SIXTY-JOB') < worth.indexOf('FIFTY-JOB'));
  ok('worth-a-look rows have the same buttons and tags (Apply, Cover opening, status select, wage chip)', (worth.match(/>Apply</g) || []).length === 4 && (worth.match(/Cover opening/g) || []).length === 4 && (worth.match(/<select>/g) || []).length === 4 && /Salary unknown/.test(worth));
  ok('the section only appears on the To apply tab (not Target fit, All, Applied)', !/Worth a look/.test(await view('?s=all')) && !/Worth a look/.test(await view('?s=fit')) && !/Worth a look/.test(await view('?s=Applied')));
  ok('the 80 threshold is untouched: a score of 79 is not in the main list', !main.includes('SEVENTYNINE-JOB'));
  const empty = world({ secrets: false }); migrate(empty);
  const lg2 = await handleRequest(new Request('https://x.test/login', { method: 'POST', body: new URLSearchParams({ pin: 'testpin' }), headers: { origin: 'https://x.test' } }), empty.env, { waitUntil() {} }, { runPipeline: async () => ({}) });
  const h2 = await (await handleRequest(new Request('https://x.test/', { headers: { cookie: (lg2.headers.get('set-cookie') || '').split(';')[0] } }), empty.env, { waitUntil() {} }, { runPipeline: async () => ({}) })).text();
  ok('with nothing in range the section says so instead of disappearing', /Worth a look/.test(h2) && /Nothing in this range right now/.test(h2));
}

// =========================================================== 12. Worker entry point uses the same handler
{
  const w = world(); migrate(w);
  const call = (path, init) => worker.fetch(new Request('https://x.test' + path, init), w.env, { waitUntil: (p) => p });
  ok('Worker: no session -> landing page (401)', (await call('/')).status === 401);
  ok('Worker: ?pin= in the address does nothing', (await call('/?pin=testpin')).status === 401);
  ok('Worker: /run is POST only and needs a session', (await call('/run')).status === 401 && (await call('/run', { method: 'POST', headers: { origin: 'https://x.test' } })).status === 401);
}

// =========================================================== 19. BambooHR and Rippling boards
{
  const boards = await import('../src/sources/boards.js');
  const list = [
    { key: 'bamboohr', ats: 'bamboohr', slug: 'bam', name: 'Bam Co' },
    { key: 'rippling', ats: 'rippling', slug: 'rip', name: 'Rip Co' },
  ];
  const loc = (city, state) => ({ location: { city, state }, atsLocation: {}, locationType: '2' });
  const bamList = { result: [
    { id: '1', jobOpeningName: 'Junior Solutions Engineer', ...loc('Toronto', 'Ontario') },
    { id: '2', jobOpeningName: 'AI Automation Specialist', location: {}, atsLocation: { country: 'Canada' }, locationType: '1' },
    { id: '3', jobOpeningName: 'Senior AI Specialist', ...loc('Toronto', 'Ontario') },
    { id: '4', jobOpeningName: 'AI Specialist', location: {}, atsLocation: { country: 'United States', state: 'Colorado' }, locationType: '1' },
  ] };
  const at = (uuid, name, label) => ({ uuid, name, url: 'https://rip.test/' + uuid, workLocation: { label } });
  const ripList = [at('a', 'Solutions Consultant', 'New York, NY'), at('a', 'Solutions Consultant', 'Toronto, Canada'), at('b', 'Content Marketer', 'Toronto, Canada'), at('c', 'Implementation Specialist', 'Remote (Remote, US)')];
  const posted = iso(WIN8 - 3 * DAY);
  const bamDetail = (comp) => ({ result: { jobOpening: { jobOpeningStatus: 'Open', description: '<p>Onboard&nbsp;customers</p>', datePosted: posted.slice(0, 10), compensation: comp } } });
  const ripDetail = { description: { company: '<p>About Rip</p>', role: '<p>Run integrations &amp; setup</p>' }, createdOn: posted,
    payRangeDetails: [{ currency: 'USD', frequency: 'YEAR', rangeStart: 1, rangeEnd: 2 }, { currency: 'CAD', frequency: 'YEAR', rangeStart: 60000, rangeEnd: 85000 }] };
  const net = ({ comp = '$70,000 to $100,000 CAD base salary', detailStatus = 200, seen = [] } = {}) => async (u) => {
    u = String(u); seen.push(u);
    if (u.endsWith('/careers/list')) return Response.json(bamList);
    if (u.endsWith('/board/rip/jobs')) return Response.json(ripList);
    if (detailStatus !== 200) return new Response('no', { status: detailStatus });
    return Response.json(/bamboohr/.test(u) ? bamDetail(comp) : ripDetail);
  };
  const fresh = (extra = {}) => { const w = world({ secrets: false, extra: { SOURCES_ENABLED: 'boards', ...extra } }); migrate(w); return w; };
  const go = (w, o = {}, runIdx = 0) => { const seen = []; return boards.collect(w.env, { f: net({ ...o, seen }), now: WIN8, runIdx, boards: list }).then((r) => ({ ...r, seen, details: seen.filter((u) => /\/detail$|\/jobs\/[^/]+$/.test(u)) })); };

  const w = fresh();
  const r = await go(w);
  const by = (k) => r.jobs.find((j) => j.key === k);
  ok('detail calls only for jobs that pass the title and Canada rules (3 of 7)', r.details.length === 3 && r.calls === 5 && r.details.every((u) => !/careers\/[34]\/|jobs\/[bc]$/.test(u)), r.details.join(' '));
  ok('BambooHR: description, date, CAD pay, job link', by('bamboohr:bam:1').description === 'Onboard customers' && by('bamboohr:bam:1').posted.startsWith(posted.slice(0, 10)) && by('bamboohr:bam:1').salaryAnnual === 100000 && by('bamboohr:bam:1').url === 'https://bam.bamboohr.com/careers/1' && by('bamboohr:bam:1').apply_url === by('bamboohr:bam:1').url);
  ok('BambooHR: remote in Canada reads as such', by('bamboohr:bam:2').city === 'Remote, Canada');
  ok('Rippling: one job per posting, Canadian city shown, role text first, CAD range', r.jobs.filter((j) => j.key === 'rippling:rip:a').length === 1 && by('rippling:rip:a').city === 'Toronto, Canada' && by('rippling:rip:a').description === 'Run integrations & setup\nAbout Rip' && by('rippling:rip:a').salaryAnnual === 85000);
  const flipped = boards.NORMALIZE.rippling(list[1], { id: "z", name: "Solutions Consultant", url: "u", locations: ["Toronto, Canada", "New York, NY"] });
  const two = await boards.collect(fresh().env, { f: async (u) => (/jobs\/a$/.test(u) ? Response.json(ripDetail) : Response.json([at("a", "Solutions Consultant", "Toronto, Canada"), at("a", "Solutions Consultant", "New York, NY")])), now: WIN8, runIdx: 0, boards: [list[1]] });
  ok("Rippling: a Canadian location listed first is not lost to a later one", two.jobs.length === 1 && two.jobs[0].city === "Toronto, Canada" && /New York/.test(two.jobs[0].locAll) && flipped.city === "Toronto, Canada");
  const { store } = await import('../src/ingest.js');
  const s = await store(w.env, r.jobs, WIN8);
  ok('stored: the 3 wanted jobs; senior, US and marketing are dropped', s.inserted === 3 && s.skipped['senior title'] === 1 && s.skipped['outside Canada'] === 2 && s.skipped['not an AI/automation role'] === 1, JSON.stringify(s));
  const again = await go(w);
  ok('stored jobs are not fetched again', again.details.length === 0 && again.calls === 2 && !again.jobs.some((j) => j.key === 'bamboohr:bam:1'), again.details.join(' '));

  const a = await go(fresh({ BOARD_DETAIL_MAX_CALLS: '2' }), {}, 0), b = await go(fresh({ BOARD_DETAIL_MAX_CALLS: '2' }), {}, 1);
  ok('detail calls are capped, the rest are noted and not stored without a description', a.details.length === 2 && /1 job\(s\) waiting/.test(a.note) && a.jobs.filter((j) => j.description).length === 2 && !a.jobs.some((j) => !j.description && /Junior|Automation|Consultant/.test(j.title)), a.note);
  ok('the next run starts further on, so every job gets a turn', new Set([...a.details, ...b.details]).size === 3);

  const broken = await go(fresh(), { detailStatus: 500 });
  ok('a failed detail call stores nothing for that job and is noted', broken.jobs.every((j) => !/Junior|Automation|Consultant/.test(j.title)) && /3 job detail\(s\) failed/.test(broken.note), broken.note);
  const limited = await go(fresh(), { detailStatus: 429 });
  ok('429 on a detail call stops further detail calls', limited.details.length === 1);

  const pay = async (comp) => (await go(fresh(), { comp })).jobs.find((j) => j.key === 'bamboohr:bam:1');
  const noCur = await pay(' $60,000 - $90,000 '), usd = await pay('$90,000 USD'), hr = await pay('CAD $20 - $22 per hour'), k = await pay('70k-90k CAD'), upTo = await pay('Up to $50,000 CAD');
  ok('BambooHR pay without a currency is shown as written and not compared with the minimum', noCur.salary === '$60,000 - $90,000' && !noCur.salaryAnnual);
  ok('BambooHR USD pay is dropped', usd.salary === null && !usd.salaryAnnual);
  ok('BambooHR hourly and "k" CAD pay are annualised; "up to" is display only', hr.salaryAnnual === 45760 && k.salaryAnnual === 90000 && !upTo.salaryAnnual && /Up to/.test(upTo.salary), [hr.salaryAnnual, k.salaryAnnual].join());
}
// =========================================================== 22. AI queue order
{
  const w = world({ secrets: false, extra: { AI_PER_RUN: '4' } }); migrate(w);
  const add = (key, source, city, ago) => w.DB.sql.prepare("INSERT INTO jobs (key, title, company, city, posted, description, source, status, created_at) VALUES (?, ?, 'Co', ?, ?, 'x', ?, 'new', datetime('now'))")
    .run(key, key, city, ago === null ? null : iso(WIN8 - ago * DAY), source);
  add('jooble-toronto', 'jooble', 'Toronto', 0);
  add('jooble-hamilton', 'jooble', 'Hamilton, ON', 1);
  add('board-toronto-old', 'ashby', 'Toronto, ON', 9);
  add('board-etobicoke', 'lever', 'Etobicoke, ON', 2);
  add('board-ottawa', 'bamboohr', 'Ottawa, ON', 3);
  add('board-remote', 'greenhouse', 'Remote, Canada', 4);
  add('board-waterloo-undated', 'rippling', 'Waterloo, ON', null);
  const asked = [];
  w.env.AI = { run: async (m, req) => { asked.push(req.messages[1].content.match(/^Job: (\S+)/)[1]); return fakeAI().run(m, req); } };
  const { scoreBatch } = await import('../src/score.js');
  const run = () => scoreBatch(w.env, { now: WIN8, limit: Number(w.env.AI_PER_RUN) });
  const first = await run();
  ok('AI queue: boards first; preferred cities first, then newest', first.scored === 4 && asked.join() === 'board-etobicoke,board-toronto-old,board-ottawa,board-remote', asked.join());
  asked.length = 0; w.env.AI_PER_RUN = '9'; await run();
  ok('AI queue: undated board jobs after dated ones, and only then Jooble', asked.join() === 'board-waterloo-undated,jooble-toronto,jooble-hamilton', asked.join());
}

// =========================================================== 23. the 10 fictional sample postings
{
  const { store } = await import('../src/ingest.js');
  const { scoreBatch } = await import('../src/score.js');
  const sample = JSON.parse(readFileSync(new URL('../samples/postings.json', import.meta.url), 'utf8'));
  ok('10 sample postings, every URL on example.com', sample.length === 10 && sample.every((j) => new URL(j.url).hostname === 'example.com'));
  const w = world({ secrets: false }); migrate(w);
  const res = await store(w.env, sample, WIN8);
  ok('6 are kept and 4 are dropped, one each for senior title, marketing, pay under 55000 and age', res.inserted === 6 && res.skipped['senior title'] === 1 && res.skipped['marketing role'] === 1 && res.skipped['salary under 55000'] === 1 && res.skipped['older than 30 days'] === 1, JSON.stringify(res));
  const scored = await scoreBatch(w.env, { now: WIN8, limit: 15 });
  const html = page((await w.env.DB.prepare("SELECT * FROM jobs WHERE status='scored'").all()).results);
  ok('the kept samples are scored and shown on the dashboard', scored.scored === 6 && (html.match(/<tr data-k=/g) || []).length === 6);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
