import { FIT_SQL } from './fit.js';

export async function lockPage(env, { error } = {}, extraHeaders = {}) {
  let n = { total: 0, scored: 0, fit: 0 };
  try {
    const r = await env.DB.prepare("SELECT count(*) total, sum(status='scored') scored, sum("+FIT_SQL+") fit FROM jobs").first();
    n = { total: r.total || 0, scored: r.scored || 0, fit: r.fit || 0 };
  } catch (e) {}
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Job Radar · private dashboard</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#0d1b2a;color:#e8eef5;padding:24px}
.bg{position:fixed;inset:0;overflow:hidden;z-index:0}.bg i{position:absolute;left:50%;top:50%;border:1px solid rgba(94,234,212,.18);border-radius:50%;transform:translate(-50%,-50%)}
.bg i:nth-child(1){width:360px;height:360px}.bg i:nth-child(2){width:620px;height:620px}.bg i:nth-child(3){width:900px;height:900px}
.sweep{position:absolute;left:50%;top:50%;width:450px;height:450px;transform-origin:0 0;background:conic-gradient(from 0deg,rgba(94,234,212,.22),transparent 40deg);animation:spin 6s linear infinite;border-radius:0 0 450px 0}
@keyframes spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.sweep{animation:none}}
.card{position:relative;z-index:1;width:100%;max-width:420px;background:#13263b;border:1px solid #24405e;border-radius:20px;padding:32px 28px;box-shadow:0 20px 60px rgba(0,0,0,.4)}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#5eead4;box-shadow:0 0 12px #5eead4;margin-right:10px;vertical-align:middle}
h1{margin:0;font-size:28px;letter-spacing:-.01em}p{color:#a9b9cc;line-height:1.5;margin:10px 0 0;font-size:15px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:22px 0}
.stats div{background:#0d1b2a;border:1px solid #24405e;border-radius:12px;padding:12px 8px;text-align:center}
.stats b{display:block;font-size:22px;color:#5eead4}.stats span{font-size:12px;color:#a9b9cc}
form{display:flex;gap:8px;margin-top:6px}input{flex:1;min-width:0;padding:12px 14px;border-radius:10px;border:1px solid #24405e;background:#0d1b2a;color:#e8eef5;font-size:16px}
input:focus,button:focus{outline:2px solid #5eead4;outline-offset:2px}
button{padding:12px 18px;border:0;border-radius:10px;background:#5eead4;color:#0d1b2a;font-weight:700;font-size:15px;cursor:pointer}
.err{color:#fca5a5;font-size:14px;margin-top:10px}
</style></head><body><div class="bg" aria-hidden="true"><i></i><i></i><i></i><div class="sweep"></div></div>
<main class="card"><h1><span class="dot"></span>Job Radar</h1>
<p>An AI job-search pipeline. It collects postings, screens them with rules, and scores each one against a candidate profile.</p>
<div class="stats"><div><b>${n.total}</b><span>postings collected</span></div><div><b>${n.scored}</b><span>scored by AI</span></div><div><b>${n.fit}</b><span>matched my criteria</span></div></div>
<p style="margin:0 0 12px">This dashboard holds live applications, so it's private.</p>
<form method="post" action="/login"><label for="pin" style="position:absolute;left:-9999px">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" placeholder="Enter PIN" required autofocus><button type="submit">Open</button></form>
${error === 'throttled' ? '<div class="err" role="alert">Too many tries. Wait 15 minutes and try again.</div>' : error ? '<div class="err" role="alert">That PIN didn\u2019t work. Try again.</div>' : ''}
</main></body></html>`;
  return new Response(html, { status: error === 'throttled' ? 429 : 401, headers: { ...extraHeaders, "content-type": "text/html; charset=utf-8" } });
}
