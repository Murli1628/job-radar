import * as adzuna from './adzuna.js';
import * as jooble from './jooble.js';
import * as boards from './boards.js';

export const SOURCES = { adzuna, jooble, boards };

// Turn a source off by removing it from SOURCES_ENABLED (plain var in wrangler.toml), no code change needed.
export const enabledSources = (env) => String(env.SOURCES_ENABLED ?? 'jooble,boards').split(',').map((s) => s.trim()).filter(Boolean);
