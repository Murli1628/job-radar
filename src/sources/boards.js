// Company career boards on Greenhouse, Lever, Ashby, BambooHR and Rippling. Public JSON, no key. Only jobs located in Canada
// (or remote in Canada) are kept; the title, age, deadline and salary rules are the same as for every source.
import { BOARDS, BOARDS_MAX_CALLS, BOARD_DETAIL_MAX_CALLS } from '../config.js';
import { SourceError, collectQueries, strip } from './common.js';
import { dayNumber } from '../time.js';
import { canadaDecision, titleDecision } from '../filters.js';

// A job can list several places: show a Canadian one (it is the one that matters here) when there is one.
const pickCity = (list) => list.find((x) => x && !canadaDecision(x)) ?? list.find(Boolean) ?? '';

export const id = 'boards';
export const configured = () => true;

const decode = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&');
const text = (html) => strip(decode(decode(html)));
const iso = (v) => { const t = typeof v === 'number' ? v : Date.parse(v ?? ''); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const annual = (n, interval) => Math.round(n * (/hour/i.test(interval || '') ? 2080 : /month/i.test(interval || '') ? 12 : /week/i.test(interval || '') ? 52 : 1));
// Only a CAD figure is used as a real salary: a USD or unknown-currency figure is not compared with the CAD minimum.
function pay(min, max, currency, interval) {
  if (!(min > 0) && !(max > 0)) return {};
  if (String(currency || '').toUpperCase() !== 'CAD') return {};
  const lo = annual(min || max, interval), hi = annual(max || min, interval);
  return { salary: lo === hi ? `$${lo.toLocaleString('en-CA')} CAD a year` : `$${lo.toLocaleString('en-CA')} - $${hi.toLocaleString('en-CA')} CAD a year`, salaryAnnual: hi };
}

// Every field the database stores is present (null when unknown), so a board that omits one never breaks the insert.
const base = (b, o) => {
  const { rawId, ...rest } = o;
  return { source: b.ats, company: b.name, salary: null, salaryAnnual: null, posted: null, ...rest, url: rest.url ?? null, apply_url: rest.apply_url ?? rest.url ?? null, key: `${b.ats}:${b.slug}:${rawId}` };
};

// BambooHR pay is free text. A US figure is dropped; only a figure marked CAD is compared with the minimum;
// anything else is kept as written, for display.
function bambooPay(raw) {
  const t = strip(raw).slice(0, 120);
  if (!t || /\busd\b|us\$/i.test(t)) return {};
  if (!/\bcad\b|\bc\$|\bcdn\b/i.test(t)) return { salary: t };
  const hourly = /hour|\/\s*hr\b/i.test(t);
  const n = [...t.replace(/,/g, '').matchAll(/(\d+(?:\.\d+)?)\s*(k\b)?/gi)].map((m) => Number(m[1]) * (m[2] ? 1000 : 1))
    .filter((v) => (hourly ? v >= 10 && v <= 500 : v >= 10000)).slice(0, 2);
  if (!n.length || /\bup to\b|\bmax/i.test(t)) return { salary: t };
  return pay(Math.min(...n), Math.max(...n), 'CAD', hourly ? 'hour' : 'year');
}

// BambooHR splits the place over two fields; locationType "1" means remote.
function bambooPlace(j) {
  const l = j.location || {}, a = j.atsLocation || {};
  const country = l.addressCountry || a.country || '';
  const local = [l.city || a.city, l.state || a.state || a.province].filter(Boolean).join(', ');
  const remote = String(j.locationType) === '1' || j.isRemote === true;
  const city = remote ? ['Remote', country].filter(Boolean).join(', ') : local || country;
  const foreign = country && !/^canada$/i.test(country);
  return { city, locAll: (foreign ? [country] : [local, country, remote && 'Remote']).filter(Boolean).join(' | ') };
}

export const NORMALIZE = {
  // The list has no description or date: both come from the detail call (DETAIL below).
  bamboohr: (b, j) => {
    const url = `https://${b.slug}.bamboohr.com/careers/${encodeURIComponent(j.id)}`;
    return base(b, { rawId: j.id, title: strip(j.jobOpeningName), ...bambooPlace(j), url, description: '' });
  },
  rippling: (b, j) => {
    const all = [...new Set(j.locations.map((x) => String(x || '').trim()).filter(Boolean))];
    return base(b, { rawId: j.id, title: strip(j.name), city: pickCity(all), locAll: all.join(' | '), url: j.url, description: '' });
  },
  greenhouse: (b, j) => {
    const r = (j.pay_input_ranges || []).find((x) => String(x.currency_type).toUpperCase() === 'CAD');
    return base(b, {
      rawId: j.id, title: strip(j.title), city: j.location?.name || '', locAll: j.location?.name || '',
      url: j.absolute_url, apply_url: j.absolute_url, posted: iso(j.first_published || j.updated_at),
      description: text(j.content), ...(r ? pay(r.min_cents / 100, r.max_cents / 100, 'CAD', 'year') : {}),
    });
  },
  lever: (b, j) => {
    const c = j.categories || {}, all = [c.location, ...(c.allLocations || []), j.country].filter(Boolean);
    const sr = j.salaryRange;
    return base(b, {
      rawId: j.id, title: strip(j.text), city: pickCity(all), locAll: all.join(' | ') + (j.workplaceType === 'remote' ? ' | Remote' : ''),
      url: j.hostedUrl, apply_url: j.applyUrl || j.hostedUrl, posted: iso(j.createdAt),
      description: [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text}: ${strip(l.content)}`), j.additionalPlain].filter(Boolean).join('\n'),
      ...(sr ? pay(sr.min, sr.max, sr.currency, sr.interval) : {}),
    });
  },
  ashby: (b, j) => {
    const sal = (j.compensation?.summaryComponents || []).find((c) => /salary/i.test(c.compensationType || ''));
    const pa = j.address?.postalAddress || {};
    const all = [j.location, ...(j.secondaryLocations || []).map((s) => s.location), pa.addressCountry && `${pa.addressLocality || ''} ${pa.addressRegion || ''} ${pa.addressCountry}`, j.isRemote && 'Remote'].filter(Boolean);
    return base(b, {
      rawId: j.id, title: strip(j.title), city: pickCity([j.location, ...(j.secondaryLocations || []).map((s) => s.location)]), locAll: all.join(' | '),
      url: j.jobUrl, apply_url: j.applyUrl || j.jobUrl, posted: iso(j.publishedAt),
      description: j.descriptionPlain || strip(j.descriptionHtml),
      ...(sal ? pay(sal.minValue, sal.maxValue, sal.currencyCode, sal.interval) : {}),
    });
  },
};

const URLS = {
  greenhouse: (s) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s)}/jobs?content=true`,
  lever: (s) => `https://api.lever.co/v0/postings/${encodeURIComponent(s)}?mode=json`,
  ashby: (s) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s)}?includeCompensation=true`,
  bamboohr: (s) => `https://${encodeURIComponent(s)}.bamboohr.com/careers/list`,
  rippling: (s) => `https://api.rippling.com/platform/api/ats/v1/board/${encodeURIComponent(s)}/jobs`,
};

// Rippling lists a job once per location: merge them into one job with all its locations.
function mergeRippling(list) {
  const byId = new Map();
  for (const j of list) {
    if (!j?.uuid) continue;
    const m = byId.get(j.uuid) ?? { id: j.uuid, name: j.name, url: j.url, locations: [] };
    m.locations.push(j.workLocation?.label);
    byId.set(j.uuid, m);
  }
  return [...byId.values()];
}

// One extra call per job, for the boards whose list has no description. Returns the fields to add,
// or null when the posting cannot be read (it is then not stored, and tried again later).
const DETAIL = {
  bamboohr: {
    url: (b, id) => `https://${encodeURIComponent(b.slug)}.bamboohr.com/careers/${encodeURIComponent(id)}/detail`,
    read: (d) => {
      const o = d?.result?.jobOpening;
      if (!o?.description || (o.jobOpeningStatus && o.jobOpeningStatus !== 'Open')) return null;
      return { description: text(o.description), posted: iso(o.datePosted), ...bambooPay(o.compensation) };
    },
  },
  rippling: {
    url: (b, id) => `${URLS.rippling(b.slug)}/${encodeURIComponent(id)}`,
    read: (d) => {
      // The role text goes first: the AI only reads the start of a long description.
      const description = [d?.description?.role, d?.description?.company].map(text).filter(Boolean).join('\n');
      if (!description) return null;
      const r = (d.payRangeDetails || []).find((x) => String(x.currency).toUpperCase() === 'CAD');
      return { description, posted: iso(d.createdOn), ...(r ? pay(r.rangeStart, r.rangeEnd, 'CAD', r.frequency) : {}) };
    },
  },
};
const LIST = {
  greenhouse: (d) => d?.jobs, lever: (d) => (Array.isArray(d) ? d : null), ashby: (d) => d?.jobs,
  bamboohr: (d) => d?.result, rippling: (d) => (Array.isArray(d) ? mergeRippling(d) : null),
};

// Companies for this run: all of them if the budget allows, otherwise a rotating slice.
export function planBoards(max, now, runIdx, boards = BOARDS) {
  if (max >= boards.length) return boards;
  const start = ((dayNumber(now) * 2 + runIdx) * max) % boards.length;
  return Array.from({ length: max }, (_, i) => boards[(start + i) % boards.length]);
}

// Which of these keys are already stored (so their detail is not fetched again).
async function storedKeys(env, keys) {
  const have = new Set();
  for (let i = 0; i < keys.length; i += 90) { // D1 allows 100 bound values per query
    const chunk = keys.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT key FROM jobs WHERE key IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all();
    for (const r of results) have.add(r.key);
  }
  return have;
}

// Jobs that fail the title or Canada rules are passed on as they are (the store step drops and counts them).
// Of the rest, only new ones get a detail call, at most `max` per run; a job without its detail is never stored.
// The starting point moves every run, so postings that are fetched and then rejected (too old) cannot block the others.
async function addDetails(env, jobs, { f, now, runIdx }) {
  const needs = (j) => DETAIL[j.source] && !titleDecision(j.title) && !canadaDecision(j.locAll || j.city);
  const out = jobs.filter((j) => !DETAIL[j.source] || !needs(j));
  const wanted = jobs.filter(needs);
  if (!wanted.length) return { jobs: out, calls: 0, note: null };
  const have = await storedKeys(env, wanted.map((j) => j.key));
  const fresh = wanted.filter((j) => !have.has(j.key));
  const max = Math.max(0, Number(env.BOARD_DETAIL_MAX_CALLS ?? BOARD_DETAIL_MAX_CALLS));
  const start = fresh.length > max ? ((dayNumber(now) * 2 + runIdx) * max) % fresh.length : 0;
  const pick = Array.from({ length: Math.min(max, fresh.length) }, (_, i) => fresh[(start + i) % fresh.length]);
  let calls = 0, failed = 0;
  for (const j of pick) {
    const d = DETAIL[j.source], id = j.key.slice(j.key.lastIndexOf(':') + 1);
    try {
      calls++;
      const res = await f(d.url(j.q, id), { headers: { accept: 'application/json' } });
      if (res.status === 429) { failed++; break; }
      const more = res.ok ? d.read(await res.json()) : null;
      if (more) out.push({ ...j, ...more }); else failed++;
    } catch { failed++; }
  }
  const notes = [failed && `${failed} job detail(s) failed`, fresh.length > pick.length && `${fresh.length - pick.length} job(s) waiting for a detail call`];
  return { jobs: out, calls, note: notes.filter(Boolean).join('; ') || null };
}

export async function collect(env, { f, now, runIdx, boards = BOARDS }) {
  const plan = planBoards(Number(env.BOARDS_MAX_CALLS ?? BOARDS_MAX_CALLS), now, runIdx, boards);
  const listed = await collectQueries(plan, async (b) => {
    const res = await f(URLS[b.ats](b.slug), { headers: { accept: 'application/json' } });
    if (res.status === 429) throw new SourceError(`${b.name}: rate limited (HTTP 429)`, true);
    if (!res.ok) throw new SourceError(`${b.name}: HTTP ${res.status}`);
    const list = LIST[b.ats](await res.json());
    if (!Array.isArray(list)) throw new SourceError(`${b.name}: unexpected response`);
    return list.filter((j) => j && j.id != null).map((j) => NORMALIZE[b.ats](b, j));
  });
  const detailed = await addDetails(env, listed.jobs, { f, now, runIdx });
  return { jobs: detailed.jobs, calls: listed.calls + detailed.calls, note: [listed.note, detailed.note].filter(Boolean).join('; ') || null };
}
