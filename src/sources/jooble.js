import { JOOBLE_MAX_CALLS } from '../config.js';
import { SourceError, collectQueries, planQueries, strip } from './common.js';
import { parseSalary } from '../wage.js';

export const id = 'jooble';
export const configured = (env) => Boolean(env.JOOBLE_KEY);
const RADIUS = [4, 8, 16, 26, 40, 80]; // values Jooble accepts
const radius = (km) => String(RADIUS.find((r) => r >= km) ?? 80);

export function normalize(j) {
  return {
    key: `jooble:${j.id}`, source: 'jooble',
    title: strip(j.title), company: j.company || 'Company not named', city: j.location || '',
    salary: j.salary || null, salaryAnnual: parseSalary(j.salary)?.max ?? null, // free text: read when it is a clear $X-$Y figure, else unknown
    url: j.link || null, apply_url: j.link || null, posted: j.updated || null,
    description: `${strip(j.snippet)}${j.type ? `\nEmployment type: ${j.type}` : ''}`,
  };
}

export async function collect(env, { f, now, runIdx }) {
  // The key is per country: it must come from ca.jooble.org. The base URL is a plain var in case Jooble changes it.
  const base = env.JOOBLE_BASE || 'https://ca.jooble.org/api/';
  const queries = planQueries(Number(env.JOOBLE_MAX_CALLS ?? JOOBLE_MAX_CALLS), now, runIdx);
  return collectQueries(queries, async (q) => {
    const res = await f(base + env.JOOBLE_KEY, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keywords: q.remote ? `${q.keyword} remote` : q.keyword, location: q.remote ? 'Canada' : q.where,
        ...(q.remote ? {} : { radius: radius(q.km) }), page: '1', ResultOnPage: '50',
      }),
    });
    if (res.status === 429) throw new SourceError('jooble daily limit reached (HTTP 429)', true);
    if (res.status === 403) throw new SourceError('jooble rejected the key (HTTP 403)', true);
    if (!res.ok) throw new SourceError(`jooble HTTP ${res.status}`);
    return ((await res.json()).jobs ?? []).filter((j) => j.id && j.title).map(normalize);
  });
}
