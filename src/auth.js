// PIN login with a server-side session. The PIN is never put in a URL. The cookie holds a random token;
// only its SHA-256 hash is stored. Changing the PIN signs everyone out (sessions remember a PIN fingerprint).
export const COOKIE = '__Host-jr';
export const SESSION_HOURS = 12;
export const MAX_FAILS = 5, FAIL_WINDOW_MIN = 15;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const fingerprint = (env) => sha('job-radar-pin|' + env.PIN).then((h) => h.slice(0, 24));
async function sameSecret(a, b) { // compares hashes, so length and timing reveal nothing
  const [x, y] = await Promise.all([sha(String(a)), sha(String(b))]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
const cookieOf = (req, name) => {
  for (const part of String(req.headers.get('cookie') || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); }
  return null;
};
export const setCookie = (token, maxAge = SESSION_HOURS * 3600) => `${COOKIE}=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;
export const clearCookie = () => setCookie('', 0);

// A POST must come from this site. Browsers say so in Sec-Fetch-Site (a page on another site cannot forge it);
// older clients fall back to the Origin header. (Origin can be "null" when the referrer policy is strict, so
// Sec-Fetch-Site is checked first.)
export function sameOrigin(req) {
  const site = req.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const o = req.headers.get('origin');
  if (o) { try { return new URL(o).host === new URL(req.url).host; } catch { return false; } }
  return false;
}

export async function hasSession(req, env, now = Date.now()) {
  const tok = cookieOf(req, COOKIE);
  if (!env.PIN || !tok || !/^[0-9a-f]{64}$/.test(tok)) return false;
  const row = await env.DB.prepare('SELECT pin_fp FROM sessions WHERE token_hash = ?1 AND expires_at > ?2').bind(await sha(tok), now).first();
  return !!row && row.pin_fp === (await fingerprint(env));
}

// Returns { ok: true, token } | { ok: false, throttled }.
export async function login(req, env, pin, now = Date.now()) {
  if (!env.PIN) return { ok: false, throttled: false };
  const who = (await sha('ip|' + (req.headers.get('cf-connecting-ip') || 'unknown'))).slice(0, 16);
  const since = now - FAIL_WINDOW_MIN * 60_000;
  const n = (await env.DB.prepare('SELECT count(*) n FROM login_failures WHERE who = ?1 AND at > ?2').bind(who, since).first())?.n ?? 0;
  if (n >= MAX_FAILS) return { ok: false, throttled: true };
  if (!pin || !(await sameSecret(pin, env.PIN))) {
    await env.DB.prepare('INSERT INTO login_failures (who, at) VALUES (?1, ?2)').bind(who, now).run();
    return { ok: false, throttled: n + 1 >= MAX_FAILS };
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = hex(bytes);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM login_failures WHERE at <= ?1 OR who = ?2').bind(since, who),
    env.DB.prepare('INSERT INTO sessions (token_hash, pin_fp, expires_at) VALUES (?1, ?2, ?3)').bind(await sha(token), await fingerprint(env), now + SESSION_HOURS * 3_600_000),
  ]);
  return { ok: true, token };
}

export async function logout(req, env) {
  const tok = cookieOf(req, COOKIE);
  if (tok && /^[0-9a-f]{64}$/.test(tok)) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(await sha(tok)).run();
}
