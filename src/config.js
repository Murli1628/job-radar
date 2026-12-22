// Everything tunable lives here or in plain env vars (see wrangler.toml). No secrets in this file.
export const TZ = 'America/Toronto';
export const RUN_HOURS = [8, 16];        // Toronto local hours the pipeline runs
export const MAX_AGE_DAYS = 30;          // skip anything posted longer ago than this
export const DAILY_AI_CAP = 30;          // AI scores per Toronto day (env DAILY_AI_CAP overrides)
export const AI_PER_RUN = 15;            // per scheduled run (env AI_PER_RUN overrides); keeps one run under the Free plan's 50-call limit
export const AI_CONCURRENCY = 5;
export const AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const MIN_SALARY = 55000;         // annual; only applied when a real (not estimated) salary is given. 0 turns it off
export const MAX_DESC = 7000;
export const MAX_NEW_PER_RUN = 120;      // new rows stored per run; the rest are simply found again by the next run

// Call budgets per run. Defaults are sized for the Workers Free plan (50 outbound calls and 50 D1 queries per run).
export const ADZUNA_MAX_CALLS = 20;
export const JOOBLE_MAX_CALLS = 10;
export const JOOBLE_DAILY_LIMIT = 90;    // Jooble free plan allows 100 per day per key (resets 00:00 UTC)

export const KEYWORDS = [
  'AI automation', 'AI specialist', 'solutions engineer', 'business systems analyst', 'workflow automation',
  'GTM engineer', 'AI implementation specialist', 'automation specialist', 'integration specialist',
  'implementation specialist', 'technical onboarding',
];

// km radius for Adzuna (km) and Jooble (allowed: 0,4,8,16,26,40,80)
export const LOCATIONS = [
  { name: 'Toronto / GTA', where: 'Toronto', km: 40 },
  { name: 'Hamilton', where: 'Hamilton', km: 26 },
  { name: 'Kitchener-Waterloo', where: 'Kitchener', km: 40 },
  { name: 'Remote (Canada)', where: 'Canada', remote: true },
];

// Cities that go to the front of the AI queue.
export const PREFERRED_CITIES = /toronto|etobicoke|north york|scarborough/i;

// Pay rules. MIN_SALARY above is the hard minimum (drops a job only when even the TOP of its real range is below it).
export const TARGET_PAY = 80000;         // jobs whose real salary (or top of range) reaches this get the "Target pay" badge and sort first
export const HOURS_PER_YEAR = 2080;      // hourly = annual / 2080 (40 h x 52 weeks)

// Company career boards (public, keyless JSON). One request per company returns all of its jobs, so the
// filters run locally. These entries are PLACEHOLDERS: replace each slug with a real company's board slug
// (the last part of its careers page address). "boards" in SOURCES_ENABLED turns the source on or off.
export const BOARDS_MAX_CALLS = 20;      // companies fetched per run (the list is rotated when it is longer)
export const BOARD_DETAIL_MAX_CALLS = 10; // BambooHR and Rippling job pages fetched per run (their lists have no description)
export const BOARDS = [
  { name: 'Example Ashby Co', ats: 'ashby', slug: 'your-ashby-slug' },
  { name: 'Example Lever Co', ats: 'lever', slug: 'your-lever-slug' },
  { name: 'Example Greenhouse Co', ats: 'greenhouse', slug: 'your-greenhouse-slug' },
  { name: 'Example BambooHR Co', ats: 'bamboohr', slug: 'your-bamboohr-slug' },
  { name: 'Example Rippling Co', ats: 'rippling', slug: 'your-rippling-slug' },
];
