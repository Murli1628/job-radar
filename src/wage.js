// Public wage-data tags and the target-pay badge. Display only: nothing here drops a job.
import { HOURS_PER_YEAR, TARGET_PAY } from './config.js';
import { WAGES, WAGES_CHECKED_ON } from './wages-data.js';

// ---------- salary text -> annual dollars -------------------------------------------------------------
const UNIT_X = { hour: HOURS_PER_YEAR, day: 260, week: 52, month: 12, year: 1 };

function unitOf(text) {
  if (/(per|\/|a|an)\s*(hour|hr|h)\b|hourly|\bhr\b|\/h\b/i.test(text)) return 'hour';
  if (/(per|\/|a)\s*(year|yr|annum)\b|annual|yearly|\bp\.?a\.?\b|\/yr\b/i.test(text)) return 'year';
  if (/(per|\/|a)\s*month|monthly/i.test(text)) return 'month';
  if (/(per|\/|a)\s*week|weekly/i.test(text)) return 'week';
  if (/(per|\/|a)\s*day|daily/i.test(text)) return 'day';
  return null;
}

// "$25 - $30 per hour", "$60,000 - $80,000 a year", "70K-90K", "45000-65000 year", "$32/hr", "80,000 CAD".
// Returns { min, max } in annual dollars, or null when no real figure can be read.
export function parseSalary(text) {
  if (!text) return null;
  if (/\b(up to|maximum|max\.?)\b/i.test(text)) return null; // a ceiling is not a real range: do not guess the low end
  const s = String(text).replace(/,/g, '');
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(k)?\b/gi)].map((m) => ({ v: parseFloat(m[1]) * (m[2] ? 1000 : 1), k: !!m[2] }))
    .filter((n) => n.v > 0);
  if (!nums.length) return null;
  const vals = nums.slice(0, 2).map((n) => n.v);
  let unit = unitOf(s);
  if (!unit) { // no unit written: judge by size
    const top = Math.max(...vals);
    unit = top < 500 ? 'hour' : top >= 10000 ? 'year' : null;
  }
  if (!unit) return null;
  const a = vals.map((v) => Math.round(v * UNIT_X[unit]));
  const min = Math.min(...a), max = Math.max(...a);
  if (min < 10000 || max > 2_000_000) return null; // not a plausible annual salary: ignore rather than guess
  return { min, max };
}

// ---------- region by job city ------------------------------------------------------------------------
export const REGIONS = {
  KW: { label: 'Kitchener–Waterloo–Barrie', re: /(kitchener|waterloo|cambridge|guelph|elora|fergus|wellington|barrie|orangeville|innisfil|collingwood|midland|dufferin)/i },
  HA: { label: 'Hamilton–Niagara', re: /(hamilton|stoney creek|ancaster|dundas|waterdown|flamborough|grimsby|burlington|oakville|milton|halton hills|georgetown|acton|st\.? catharines|niagara|welland|thorold|fort erie|port colborne|brantford|haldimand|norfolk|\bhalton\b)/i },
  TO: { label: 'Toronto Region', re: /(toronto|etobicoke|north york|scarborough|mississauga|brampton|caledon|bolton|vaughan|concord|woodbridge|maple|markham|richmond hill|thornhill|aurora|newmarket|stouffville|king city|georgina|east gwillimbury|uxbridge|pickering|ajax|whitby|oshawa|clarington|bowmanville|courtice|scugog|port perry|\bpeel\b|durham|york region|\bgta\b)/i },
};
const OUTSIDE_ON = /(vancouver|burnaby|surrey|victoria,? bc|calgary|edmonton|winnipeg|saskatoon|regina|halifax|montr[eé]al|qu[eé]bec|, ?(bc|ab|mb|sk|ns|nb|nl|pe|pei|qc)\b|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland|prince edward)/i;
export function regionFor(city) {
  const c = String(city || '');
  if (/remote/i.test(c)) return null;
  for (const k of ['KW', 'HA', 'TO']) if (REGIONS[k].re.test(c)) return k; // Halton towns are Hamilton-Niagara, Peel and Durham are Toronto Region
  return null;
}

// ---------- the tag ----------------------------------------------------------------------------------
const levelOf = (h, low, med) => (h >= med ? 'median' : h >= low ? 'low' : 'below');
const RANK = { below: 0, low: 1, median: 2 };

export function wageInfo(job, ai) {
  const sal = parseSalary(job.salary);
  const out = { salary: sal, targetPay: !!sal && sal.max >= TARGET_PAY, level: 'unknown', text: 'Salary unknown', detail: '', checkedOn: WAGES_CHECKED_ON };
  if (!sal) return out;

  const lowH = sal.min / HOURS_PER_YEAR, topH = sal.max / HOURS_PER_YEAR, midH = (sal.min + sal.max) / 2 / HOURS_PER_YEAR;
  out.hourly = midH; out.hourlyLow = lowH; out.hourlyTop = topH; out.midpoint = Math.round((sal.min + sal.max) / 2);

  if (OUTSIDE_ON.test(String(job.city || '')) && !/\b(ontario|, ?on)\b/i.test(String(job.city))) {
    out.level = 'nodata'; out.text = 'No wage data'; out.detail = 'Outside Ontario: the wage table covers Ontario only'; return out;
  }
  const noc = ai && /^\d{5}$/.test(String(ai.noc ?? '')) ? String(ai.noc) : null;
  const w = noc && WAGES[noc];
  if (!w || !w.ON) {
    out.level = 'nodata'; out.text = 'No wage data';
    out.detail = noc ? `Job Bank has no published Ontario wage for NOC ${noc}` : 'The AI did not assign a NOC';
    return out;
  }
  const key = regionFor(job.city);
  const regionRow = key && w[key];
  const row = regionRow || w.ON;
  const used = regionRow ? REGIONS[key].label : 'Ontario';
  const fallback = key && !regionRow ? ` (no published ${REGIONS[key].label} wage for this NOC, so Ontario is used)` : '';
  const [low, med, , ref] = row;
  out.region = used; out.low = low; out.median = med; out.noc = noc;
  out.level = levelOf(midH, low, med);
  out.text = out.level === 'median' ? `Meets median (${used})` : out.level === 'low' ? `Meets low wage (${used})` : 'Below low wage';
  out.detail = `midpoint $${midH.toFixed(2)}/h vs low $${low.toFixed(2)} · median $${med.toFixed(2)} · ${used} · Job Bank ${ref}, checked ${WAGES_CHECKED_ON}${fallback}`;
  // For a range, show what each end meets (the tag itself is judged on the midpoint).
  if (sal.min !== sal.max) {
    const nm = (l) => (l === 'median' ? 'meets median' : l === 'low' ? 'meets low wage' : 'below low wage');
    out.topNote = `low end $${lowH.toFixed(2)}/h ${nm(levelOf(lowH, low, med))} · top of range $${topH.toFixed(2)}/h ${nm(levelOf(topH, low, med))}`;
  }
  return out;
}

// Target-pay jobs first; otherwise the existing order is kept (stable).
export function sortTargetFirst(rows) {
  return rows.map((r, i) => ({ r, i, t: wageInfo(r, safeJson(r.ai)).targetPay ? 1 : 0 })).sort((a, b) => b.t - a.t || a.i - b.i).map((x) => x.r);
}
export function safeJson(s) { try { return JSON.parse(s || '{}'); } catch { return {}; } }
