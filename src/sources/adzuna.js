import { ADZUNA_MAX_CALLS, MAX_AGE_DAYS } from '../config.js';
import { SourceError, collectQueries, planQueries, strip } from './common.js';

export const id = 'adzuna';
export const configured = (env) => Boolean(env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY);

export function normalize(r) {
  const predicted = String(r.salary_is_predicted) === '1';
  const min = !predicted && r.salary_min ? Math.round(r.salary_min) : null;
  const max = !predicted && r.salary_max ? Math.round(r.salary_max) : null;
  return {
    key: `adzuna:${r.id}`, source: 'adzuna',
    title: strip(r.title), company: r.company?.display_name || 'Company not named', city: r.location?.display_name || '',
    salary: min || max ? `${min ?? ''}-${max ?? ''} year` : null, salaryAnnual: max || min || null,
    url: r.redirect_url || null, apply_url: r.redirect_url || null, posted: r.created || null,
    description: strip(r.description),
  };
}

export async function collect(env, { f, now, runIdx }) {
  const queries = planQueries(Number(env.ADZUNA_MAX_CALLS ?? ADZUNA_MAX_CALLS), now, runIdx);
  return collectQueries(queries, async (q) => {
    const p = new URLSearchParams({
      app_id: env.ADZUNA_APP_ID, app_key: env.ADZUNA_APP_KEY, results_per_page: '50',
      what: q.remote ? `${q.keyword} remote` : q.keyword, max_days_old: String(MAX_AGE_DAYS), sort_by: 'date',
    });
    if (!q.remote) { p.set('where', q.where); p.set('distance', String(q.km)); }
    const res = await f(`https://api.adzuna.com/v1/api/jobs/ca/search/1?${p}`, { headers: { Accept: 'application/json' } });
    // Error text never includes the URL: it contains the app key.
    if (res.status === 429) throw new SourceError('adzuna rate limited (HTTP 429)', true);
    if (res.status === 401 || res.status === 403) throw new SourceError(`adzuna rejected the key (HTTP ${res.status})`, true);
    if (!res.ok) throw new SourceError(`adzuna HTTP ${res.status}`);
    return ((await res.json()).results ?? []).filter((r) => r.id && r.title).map(normalize);
  });
}
