// Job Radar: finds junior automation and AI roles in Canada, scores them with Workers AI,
// and serves a private dashboard. Runs twice a day (8 AM and 4 PM Toronto).
import { AI_PER_RUN, RUN_HOURS } from './config.js';
import { archiveStale } from './archive.js';
import { ingest } from './ingest.js';
import { handleRequest } from './handler.js';
import { scoreBatch } from './score.js';
import { toronto } from './time.js';

export async function runPipeline(env, { now, force = false, doIngest = true, f = (...a) => fetch(...a) }) {
  const t = toronto(now);
  // Cron fires in UTC. We register the 12/13 and 20/21 UTC slots and only work when Toronto time is 8 or 16,
  // so the schedule stays correct on both sides of daylight saving time.
  if (!force && !RUN_HOURS.includes(t.hour)) return { ran: false, reason: `Toronto hour ${t.hour} is not a run hour` };
  const archived = await archiveStale(env, now);
  const sources = doIngest ? await ingest(env, { now, f, runIdx: t.hour < 12 ? 0 : 1 }) : [];
  const scoring = await scoreBatch(env, { now, limit: Number(env.AI_PER_RUN ?? AI_PER_RUN) });
  return { ran: true, archived, sources, scoring };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPipeline(env, { now: event.scheduledTime ?? Date.now() }).then((r) => console.log('job-radar run', JSON.stringify(r))));
  },
  fetch: (req, env, ctx) => handleRequest(req, env, ctx, { runPipeline }),
};
