// Builds the Pages Functions version of Job Radar into a separate folder (default ../job-radar-pages).
// It has NO wrangler.toml on purpose: deploying it leaves the Pages project's bindings (DB, AI, PIN) untouched.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv[2] || fileURLToPath(new URL('../../job-radar-pages/', import.meta.url));
rmSync(out + 'src', { recursive: true, force: true }); rmSync(out + 'functions', { recursive: true, force: true }); rmSync(out + 'public', { recursive: true, force: true });
mkdirSync(out + 'functions', { recursive: true }); mkdirSync(out + 'public', { recursive: true });
cpSync(root + 'src', out + 'src', { recursive: true });
writeFileSync(out + 'functions/[[path]].js', `// Pages Functions entry: every request goes through the same handler the Worker uses.
import { handleRequest } from '../src/handler.js';
import { runPipeline } from '../src/index.js';
export const onRequest = (ctx) => handleRequest(ctx.request, ctx.env, { waitUntil: (p) => ctx.waitUntil(p) }, { runPipeline });
`);
writeFileSync(out + 'public/robots.txt', 'User-agent: *\nDisallow: /\n');
console.log('built', out);
