import { MAX_AGE_DAYS } from './config.js';
import { utcDay } from './time.js';

// Archive, never delete. Only touches rows you have not acted on (user_status = 'To apply'), and only
// the working statuses; 'hold', 'filtered' and already 'archived' rows are left alone.
const WHERE = `user_status = 'To apply' AND status IN ('new','skip','scored','error')
  AND posted IS NOT NULL AND date(substr(posted, 1, 10)) < date(?2, ?1)`;

export const staleCount = (env, now) =>
  env.DB.prepare(`SELECT status, count(*) AS n FROM jobs WHERE ${WHERE} GROUP BY status`).bind(`-${MAX_AGE_DAYS} days`, utcDay(now)).all();

export async function archiveStale(env, now) {
  const r = await env.DB.prepare(`UPDATE jobs SET status = 'archived', note = COALESCE(note, 'archived: posted over ${MAX_AGE_DAYS} days ago') WHERE ${WHERE}`)
    .bind(`-${MAX_AGE_DAYS} days`, utcDay(now)).run();
  return r.meta?.changes ?? 0;
}
