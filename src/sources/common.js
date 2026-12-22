import { KEYWORDS, LOCATIONS } from '../config.js';
import { dayNumber } from '../time.js';

export class SourceError extends Error {
  constructor(message, rateLimited = false) { super(message); this.rateLimited = rateLimited; }
}

export const strip = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// Every keyword x location pair. When the budget is smaller than the list, rotate so each run covers
// a different slice and every pair is reached within a day or two.
export function planQueries(maxCalls, now, runIdx) {
  const all = [];
  for (const loc of LOCATIONS) for (const keyword of KEYWORDS) all.push({ keyword, ...loc });
  if (maxCalls >= all.length) return all;
  const start = ((dayNumber(now) * 2 + runIdx) * maxCalls) % all.length;
  return Array.from({ length: maxCalls }, (_, i) => all[(start + i) % all.length]);
}

// Shared loop: run each planned query, stop the source (not the whole run) on a rate limit.
export async function collectQueries(queries, search) {
  const jobs = [];
  let calls = 0, note = null;
  for (const q of queries) {
    try {
      calls++;
      for (const j of await search(q)) jobs.push({ ...j, q });
    } catch (e) {
      note = e instanceof SourceError ? e.message : 'request failed';
      if (e.rateLimited) break;
    }
  }
  return { jobs, calls, note };
}
