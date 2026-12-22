# Job Radar

Collects job postings twice a day, drops the ones that can't fit with plain rules, scores the rest with AI under a daily cap, and shows them on a private dashboard.

> Portfolio project with sample data, not client work. The candidate profile, the sample postings and the company board list are fictional. Built with Claude Code.

## What it does

- Pulls postings from a job aggregator and from company career boards.
- Filters them by title, age, deadline, location and pay before any AI call.
- Stores each job once, even when two sources list it.
- Scores the survivors against a candidate profile on Cloudflare Workers AI.
- Shows a dashboard with a shortlist, a "Worth a look" list, application status, public wage-data tags, and a short cover-letter opening and recruiter note to copy.

It does not apply to jobs or send messages. You do that yourself.

## How it works

```mermaid
flowchart TD
    A[Cron: 8 AM and 4 PM Toronto<br/>or the Run now button] --> B[Archive untouched jobs<br/>posted over 30 days ago]
    B --> C[Fetch: Jooble and company boards]
    C --> D{Passes the rule filters?}
    D -- no --> E[Count the reason, do not store]
    D -- yes --> F[Store once in D1]
    F --> G{Room under the daily AI cap?}
    G -- no --> H[Wait as new for a later run]
    G -- yes --> I[Workers AI scores the job]
    I --> J[Score caps applied in code]
    J --> K[Private dashboard]
    H --> G
```

## Sources

| Source | How | Key needed |
|---|---|---|
| Jooble | Search API, keyword and location pairs rotated across runs. Returns short excerpts only. | `JOOBLE_KEY` |
| Greenhouse | Public board JSON | No |
| Lever | Public postings JSON | No |
| Ashby | Public posting API | No |
| BambooHR | The JSON behind the company's careers page, plus one detail call per new job | No |
| Rippling | Board API, plus one detail call per new job | No |

An Adzuna adapter is included and off by default.

**The company list in `src/config.js` (`BOARDS`) is placeholders.** Replace each slug with a real company's board slug. Until you do, those five requests fail and are noted in the run log. Check each source's terms of use before you rely on it.

## Filters (before any AI call)

In `src/filters.js`, the first matching reason wins:

1. Senior, lead, manager, director and similar titles.
2. Other role types (internships, developer and trade roles, and more).
3. Gig-style AI task work (evaluator, rater, annotator, data labelling).
4. Engineering and testing roles that need code. Solutions, sales and GTM engineer and implementation titles are protected.
5. Marketing and supply chain roles.
6. Titles that don't look like an AI, automation or implementation role.
7. Posted more than 30 days ago, or past a stated deadline.
8. Outside the target area (company boards: outside Canada).
9. A real salary whose top is under 55,000 a year. Unknown pay is kept.

## AI scoring under a daily cap

- Model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` on Workers AI, with a JSON schema for the answer.
- At most 15 jobs per run and 30 per Toronto day (`AI_PER_RUN`, `DAILY_AI_CAP`).
- Queue order: company-board jobs first (full descriptions), then preferred cities, then newest.
- Jobs over the cap stay `new` and are picked up later. If the Workers AI allowance runs out, they also stay `new`.
- The model's points are not the final word: `src/rules.js` caps the score for things such as a required car, required French, coding as a core duty, too many years of experience, a senior title or a non-permanent job.
- The prompt and the sample profile are in `src/profile.js`. **Replace the profile with your own.**

## Public wage-data tags

Each job with a readable salary is compared with the public Job Bank hourly wages for its occupation code (NOC, chosen by the AI) in Ontario and three Ontario regions. The tag reads "Meets median", "Meets low wage", "Below low wage", "Salary unknown" or "No wage data". It is judged on the midpoint of the posted range, and it never hides a job.

`src/wages-data.js` contains information from [Job Bank](https://www.jobbank.gc.ca) (Statistics Canada Labour Force Survey), reference period 2024-2025, checked 2026-12-22. It is a snapshot; `scripts/build-wages-data.mjs` rebuilds it from JSON files you prepare.

Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).

## Login design

- One PIN, stored as a secret. It is never read from the address bar.
- `POST /login` sets a `__Host-` cookie (HttpOnly, Secure, SameSite=Strict, 12 hours) holding a random token. Only the token's SHA-256 hash is stored.
- Changing the PIN signs everyone out.
- `/run`, `/status` and `/logout` are POST only and must come from the same site, so link previews and prefetch cannot start a run.
- 5 wrong PINs from one address lock that address out for 15 minutes.
- The signed-out page shows counts only.

## Run it

Tests are offline: no keys, no network, no install. They use Node's built-in SQLite (tested on Node 24).

```bash
node test/run.mjs
```

Local dashboard (the AI binding needs `npx wrangler login`, and AI calls count against your account):

```bash
cp .dev.vars.example .dev.vars        # then set PIN (and JOOBLE_KEY if you have one)
for f in migrations/*.sql; do npx wrangler d1 execute job-radar --local --file "$f" -y; done
npx wrangler dev
```

Use Chrome or Firefox for the local sign-in, because the cookie is marked Secure.

## Deploy

```bash
npx wrangler login
npx wrangler d1 create job-radar      # put the id in wrangler.toml
for f in migrations/*.sql; do npx wrangler d1 execute job-radar --remote --file "$f" -y; done
npx wrangler deploy
npx wrangler secret put PIN           # use a long one
npx wrangler secret put JOOBLE_KEY
```

Run each migration once on a new database. Then pick where the dashboard lives:

- **On the Worker (simplest):** set `workers_dev = true` in `wrangler.toml` and deploy again.
- **On Cloudflare Pages:** keep the Worker for the schedule only. `npm run build:pages` writes a Pages Functions copy to `../job-radar-pages`. Deploy it from that folder with `npx wrangler pages deploy public --project-name job-radar`, then add the `DB` (D1) and `AI` bindings and the `PIN` and `JOOBLE_KEY` secrets to the Pages project in the Cloudflare dashboard and deploy once more.

## Known limits

- Built for one person: one PIN, one profile, no accounts.
- Canada only. Wage tags cover Ontario only.
- The filters are keyword rules. They will drop some good jobs and keep some bad ones.
- Jooble gives short excerpts, so its scores rest on less information. Open the posting before you apply.
- The occupation code and the scores come from a language model and can be wrong. Treat wage tags as a hint.
- Call budgets are sized for the Workers Free plan. Adding many boards or raising the AI limits can hit request, query or CPU limits.
- Career board endpoints can change without notice, especially the BambooHR one.
- On Pages, **Run now** works in the background with a time limit, so a large run may be cut short. The scheduled run is separate.
- The lockout counts by address, so it slows guessing but does not stop a guesser with many addresses. Use a long PIN.
