import { labelFor } from './label.js';
import { nocTeer, isTargetFit } from './fit.js';
import { safeJson, sortTargetFirst, wageInfo } from './wage.js';

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const money = n => "$" + Math.round(n).toLocaleString("en-CA");
function payHtml(r, a) {
  const w = wageInfo(r, a);
  const chips = (w.targetPay ? '<span class="chip tp">Target pay</span>' : "") + `<span class="chip lv-${w.level}">${esc(w.text)}</span>`;
  if (!w.salary) return `<div>${chips}</div>`;
  const range = w.salary.min === w.salary.max ? money(w.salary.min) : money(w.salary.min) + "–" + money(w.salary.max);
  const note = w.topNote ? " · " + w.topNote : "";
  return `<div>${chips}</div><div class="wd">${esc(range)} a year · ${esc((w.level === "nodata" ? "midpoint $" + w.hourly.toFixed(2) + "/h · " : "") + w.detail)}${esc(note)}</div>`;
}

const BOARD_SRC = ["greenhouse", "lever", "ashby", "bamboohr", "rippling"];
function footer(rows) {
  const src = new Set(rows.map(r => r.source).filter(Boolean));
  const none = !src.size; // empty list: still credit the sources that are switched on
  const parts = [];
  if (none || src.has("jooble")) parts.push('<a href="https://ca.jooble.org" target="_blank" rel="noopener">Jooble</a>');
  if (src.has("adzuna")) parts.push('<a href="https://www.adzuna.ca" target="_blank" rel="noopener">Adzuna</a>');
  if (none || BOARD_SRC.some(s => src.has(s))) parts.push("company career pages (Greenhouse, Lever, Ashby, BambooHR and Rippling)");
  const excerpt = src.has("jooble") || src.has("adzuna") ? " Aggregator descriptions are short excerpts, so open the posting before you apply." : "";
  return `<p class="m" style="padding:0 22px 22px">Jobs from ${parts.join(" and ")}.${excerpt}</p>`;
}

export function page(rows, { worth = null } = {}) {
  const renderRows = list => sortTargetFirst(list).map(r => {
    let a = {}; try { a = JSON.parse(r.ai || "{}"); } catch {}
    // TEER comes from the NOC's second digit, never from the AI's field; fit is recomputed too, so old rows are right.
    const teer = nocTeer(a.noc), fit = isTargetFit(a), nocTxt = teer === null ? "unknown" : a.noc, teerTxt = teer === null ? "unknown" : teer;
    const nocLine = fit ? `Target fit: NOC ${nocTxt} (TEER ${teerTxt})` : (teer !== null ? `NOC ${a.noc} (TEER ${teerTxt})${a.permanent_ft === false ? " · not FT permanent" : ""}${a.startup ? " · startup" : ""}` : "NOC unknown (TEER unknown)");
    const flags = [a.needs_car && "car", a.needs_french && "French", a.needs_coding && "coding", a.years_required > 3 && `${a.years_required}+ yrs`].filter(Boolean).concat(a.red_flags || []).slice(0, 4);
    const cls = r.score >= 70 ? "hi" : r.score >= 50 ? "mid" : "lo";
    return `<tr data-k="${esc(r.key)}"><td><b class="sc ${cls}">${r.score ?? "…"}</b></td>
<td><b>${esc(r.title)}</b><div class="m">${esc(r.company)} · ${esc(r.city)}${r.salary ? " · " + esc(r.salary) : ""}</div><div class="w">${esc(a.why_fit || "")}</div>${payHtml(r, a)}<div class="o${fit ? " ok" : ""}">${esc(nocLine)}</div>${flags.length ? `<div class="f">⚠ ${esc(flags.join(" · "))}</div>` : ""}</td>
<td class="t">${esc(labelFor(r))}${r.source ? `<div class="m">${esc(r.source)}${r.source === "adzuna" || r.source === "jooble" ? " · excerpt only" : ""}</div>` : ""}</td>
<td><a class="b" href="${esc(r.apply_url || r.url)}" target="_blank" rel="noopener">Apply</a><a class="b g" href="${esc(r.url)}" target="_blank" rel="noopener">Posting</a></td>
<td><button data-c="${esc(a.cover_opening || "")}">Cover opening</button><button data-c="${esc(a.recruiter_note || "")}">Recruiter note</button></td>
<td><select>${["To apply","Applied","Interview","Rejected","Skipped"].map(s => `<option${s === r.user_status ? " selected" : ""}>${s}</option>`).join("")}</select></td></tr>`;
  }).join("");
  const tr = renderRows(rows);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Job Radar</title>
<style>body{font:15px/1.45 system-ui,sans-serif;margin:0;background:#f7f5fb;color:#221a30}header{padding:18px 22px;background:#2b1b3d;color:#fff}h1{margin:0;font-size:20px}
.wrap{padding:16px 22px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden}td{padding:10px 12px;border-bottom:1px solid #eee;vertical-align:top}
.sc{display:inline-block;min-width:38px;text-align:center;padding:4px 0;border-radius:8px}.hi{background:#c9f2dc}.mid{background:#ffe7b8}.lo{background:#f3d6d6}
.m{color:#6b5f7b;font-size:13px}.w{font-size:13px;margin-top:4px}.f{color:#9a4a00;font-size:13px;margin-top:4px}.t{font-size:13px;color:#6b5f7b}.o{font-size:12px;margin-top:4px;color:#6b5f7b}.o.ok{color:#11683e;font-weight:600}
.b{display:inline-block;margin:0 6px 6px 0;padding:6px 10px;border-radius:8px;background:#4b2fb8;color:#fff;text-decoration:none;font-size:13px}.g{background:#e7e1f0;color:#2b1b3d}
button{display:block;margin:0 0 6px;padding:6px 10px;border:1px solid #ddd;border-radius:8px;background:#fff;cursor:pointer;font-size:13px}select{padding:5px;border-radius:8px}
.chip{display:inline-block;font-size:12px;border-radius:999px;padding:2px 9px;margin:4px 6px 0 0;font-weight:600}.tp{background:#ffe08a;color:#5c4300}.lv-median{background:#c9f2dc;color:#0b5a34}.lv-low{background:#e3f1d0;color:#3d5a10}.lv-below{background:#f9d9d9;color:#8a1f1f}.lv-unknown,.lv-nodata{background:#ece8f2;color:#5b4f6b}.wd{font-size:12px;color:#6b5f7b;margin-top:3px}
h2.wl{margin:8px 22px 0;font-size:17px}nav a{color:#fff;margin-right:14px;font-size:14px}.tools{display:flex;align-items:center;gap:12px;margin-top:10px;color:#d9ccf0;font-size:13px}.tools button{display:inline-block;margin:0;background:#4b2fb8;color:#fff;border:0}.tools form{margin:0}.tools .lk{background:none;color:#d9ccf0;text-decoration:underline;padding:6px 2px}</style></head><body><header><h1>Job Radar</h1><nav><a href="/">To apply</a><a href="/?s=fit">Target fit</a><a href="/?s=Applied">Applied</a><a href="/?s=all">All</a></nav><div class="tools"><button id="run" type="button">Run now</button><span id="runmsg" role="status"></span><form method="post" action="/logout"><button class="lk" type="submit">Log out</button></form></div></header>
<div class="wrap"><table>${tr || "<tr><td>No jobs yet.</td></tr>"}</table></div>
${worth === null ? "" : `<h2 class="wl">Worth a look <span class="m">· score 50–79, below the main list</span></h2><div class="wrap"><table id="worth">${renderRows(worth) || "<tr><td>Nothing in this range right now.</td></tr>"}</table></div>`}
${footer(rows)}
<script>document.querySelectorAll("button[data-c]").forEach(b=>b.onclick=()=>{navigator.clipboard.writeText(b.dataset.c);b.textContent="Copied"});
document.getElementById("run").onclick=async()=>{const b=document.getElementById("run"),m=document.getElementById("runmsg");b.disabled=true;m.textContent="Starting…";try{const r=await fetch("/run",{method:"POST"});const j=await r.json();m.textContent=r.ok?"Started. AI scores used today: "+j.ai_used_today+" of "+j.ai_cap+". Reload in a minute.":(j.error||"Could not start.")}catch(e){m.textContent="Could not start."}b.disabled=false};
document.querySelectorAll("select").forEach(s=>s.onchange=()=>fetch("/status",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({key:s.closest("tr").dataset.k,status:s.value})}));</script></body></html>`;
}

