import { nocTeer } from './fit.js';
// Score caps applied on top of the AI's numbers (car, French, years, TEER). Edit to match your own limits. Pure functions.
const CAR = /(own (a )?(reliable )?(vehicle|car)\b|access to (a )?(reliable )?(vehicle|car)|reliable (vehicle|transportation)[^.]{0,30}required|vehicle (is )?required|must have (a )?(vehicle|car))/i;
const FR = /(french|bilingual|bilingue)/i, FRSOFT = /(french|bilingual)[^.]{0,50}(asset|preferred|nice to have|plus|bonus)/i;
function yearsReq(t) { let m, best = null; const re = /(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*(?:\d{1,2})?\s*\+?\s*years?/gi; while ((m = re.exec(t))) { const n = +m[1]; if (n > 0 && n < 16 && (best === null || n < best)) best = n; } return best; }
export function finalScore(a, j) {
  const d = j.description || "";
  const car = CAR.test(d), fr = FR.test(d) && !FRSOFT.test(d), yrs = yearsReq(d);
  let s = Math.max(0, Math.min(30, a.role_match | 0)) + Math.max(0, Math.min(40, a.requirements | 0)) + Math.max(0, Math.min(20, a.level | 0)) + 10;
  if (car) s = Math.min(s, 25); if (fr) s = Math.min(s, 15); if (a.needs_coding) s = Math.min(s, 25);
  if (yrs !== null && yrs >= 5) s = Math.min(s, 35); else if (yrs === 4) s = Math.min(s, 55);
  if (/(senior|\bsr\b|\bmanager\b|\bhead\b)/i.test(j.title) && !/project manager/i.test(j.title)) s = Math.min(s, 45);
  const teer = nocTeer(a.noc); // from the NOC's second digit, never from the AI's own teer field
  a.teer = teer;
  a.fit_ok = teer !== null && teer <= 3 && a.permanent_ft === true && !a.startup;
  if (teer !== null && teer >= 4) s = Math.min(s, 50);
  if (a.permanent_ft === false) s = Math.min(s, 55);
  a.needs_car = car; a.needs_french = fr; a.years_required = yrs;
  return s;
}

