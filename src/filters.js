import { MAX_AGE_DAYS, MIN_SALARY } from './config.js';
import { toronto } from './time.js';

// Senior-level titles are skipped (including VP and chief).
const SENIOR = /(?<![a-z])(senior|sr|lead(?!\s*gen)|principal|staff|manager|director|head of|vp|vice president|chief)(?![a-z])/i;
const OTHER_DROP = /(nurse|clinical|camp\b|summer|student|co-?op|intern\b|internship|cashier|cook\b|cleaner|driver\b|technician|french|bilingual|bilingue|gestionnaire|directeur|developer|software engineer|data engineer|(devops|backend|back-end|frontend|front-end|full[- ]?stack|machine learning|mechanical|electrical|civil|hardware|firmware|qa|test|security|network|cloud|embedded|site reliability) engineer)/i;
// Engineering and testing roles: they need coding, so they never reach the AI scorer. PROTECT lists the titles that
// look similar but are the target roles (solutions / sales / GTM engineer, implementation, integration specialist ...).
const ENGINEERING = /(\b(test|testing|qa|quality assurance)\b[^,|(]{0,25}(automation|engineer|tester)|\bsdet\b|software development engineer|\bswe\b|(industrial|controls?|plc|scada|building|manufacturing|process|robotic|robotics|network|infrastructure|cloud|container|platforms?)\s+(systems\s+)?automation|automation (engineer|developer|architect|tester)|release engineer|devops|site reliability|\bsre\b|(software|backend|back-end|frontend|front-end|full[- ]?stack|data|platform|cloud|infrastructure|machine learning|ml|research|firmware|embedded|security)\s+engineer)/i;
// Gig-style AI work (model evaluation, rating, annotation, data labelling): contract task work, not the target roles.
const GIG = /(ai (model )?(evaluator|evaluation|rater|tutor|annotator)|\b(evaluator|rater|annotator)\b|data (annotation|labell?ing)|ai data (specialist|annotator|labell?er|collector))/i;
const PROTECT = /((solutions?|sales|gtm|go[- ]to[- ]market)\s+engineer|ai automation\s+(specialist|analyst|consultant)|workflow automation\s+(specialist|analyst|consultant|coordinator)|implementation|integration specialist|business systems analyst)/i;
export const MARKETING = /(marketing|\bseo\b|\bsem\b|\bppc\b|social media|content (writer|creator|strategist)|brand|copywrit|advertis|ad ?ops|campaign|lifecycle|public relations|community manager|influencer)/i;
export const SUPPLY = /(supply chain|logistic|procure|purchas|buyer\b|inventory|warehouse|shipping|freight|dispatch|import\b|export\b|fulfil|transportation|distribution|demand planner|materials planner)/i;
// A title must look like one of the target AI / automation / implementation roles.
const KEEP = /(\bai\b|a\.i\.|artificial intelligence|automation|workflow|solutions? (engineer|consultant|architect|specialist|analyst)|sales engineer|implementation|integration|onboarding|business systems|systems analyst|business analyst|gtm|go[- ]to[- ]market|revenue operations|rev ?ops|no[- ]code|low[- ]code|crm|customer success|technical (account|support|specialist))/i;
const ALLOW = /(toronto|etobicoke|north york|scarborough|york|mississauga|brampton|vaughan|concord|woodbridge|markham|richmond hill|thornhill|oakville|burlington|hamilton|stoney creek|ancaster|dundas|grimsby|milton|kitchener|waterloo|cambridge|guelph|ajax|pickering|whitby|oshawa|newmarket|aurora|georgetown|halton hills|caledon|bolton|greater toronto)/i;

export function titleDecision(title) {
  if (SENIOR.test(title)) return 'senior title';
  if (OTHER_DROP.test(title)) return 'excluded role type';
  if (GIG.test(title)) return 'gig-style AI task work';
  if (ENGINEERING.test(title) && !PROTECT.test(title)) return 'engineering role';
  if (MARKETING.test(title)) return 'marketing role';
  if (SUPPLY.test(title)) return 'supply chain role';
  if (!KEEP.test(title)) return 'not an AI/automation role';
  return null;
}

export function ageDecision(posted, now) {
  const t = Date.parse(posted ?? '');
  if (Number.isNaN(t)) return null; // unknown date: keep, the archive step handles it later if a date appears
  return now - t > MAX_AGE_DAYS * 86_400_000 ? `older than ${MAX_AGE_DAYS} days` : null;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DATE_WORD = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DEADLINE = new RegExp(
  '(?:closing date|application deadline|applications? (?:close|closes|closed|due)|apply by|apply before|deadline|closes?|posting closes|open until)' +
  '\\s*(?:on|is|date)?\\s*[:\\-–]?\\s*(' + DATE_WORD + '\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?|\\d{1,2}\\s+' + DATE_WORD + '(?:,?\\s*\\d{4})?|\\d{4}-\\d{2}-\\d{2})', 'i');

// Returns YYYY-MM-DD or null. A date with no year is read as the next occurrence within the past 60 days or the future.
export function parseLooseDate(s, todayYmd) {
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return s;
  let mon, day, year;
  if ((m = new RegExp('^(' + DATE_WORD + ')\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?$', 'i').exec(s))) { mon = m[1]; day = +m[2]; year = m[3] && +m[3]; }
  else if ((m = new RegExp('^(\\d{1,2})\\s+(' + DATE_WORD + ')(?:,?\\s*(\\d{4}))?$', 'i').exec(s))) { day = +m[1]; mon = m[2]; year = m[3] && +m[3]; }
  else return null;
  const mo = MONTHS[mon.slice(0, 3).toLowerCase()];
  if (!mo || day < 1 || day > 31) return null;
  const cy = +todayYmd.slice(0, 4);
  const mk = (y) => `${y}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (year) return mk(year);
  const same = mk(cy);
  const daysPast = (Date.parse(todayYmd) - Date.parse(same)) / 86_400_000;
  return daysPast > 60 ? mk(cy + 1) : same; // "closes Jan 5" read in December means next January
}

export function deadlineDecision(text, now) {
  const m = DEADLINE.exec(text ?? '');
  if (!m) return null;
  const today = toronto(now).date;
  const d = parseLooseDate(m[1].trim(), today);
  return d && d < today ? `past deadline (${d})` : null;
}

// Company boards: keep Canada (any province) and remote jobs that say Canada. Bare "Remote" or other countries are dropped.
const CANADA = /(canada|, ?(on|bc|ab|mb|sk|ns|nb|nl|pe|pei|qc)\b|\b(ontario|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland|quebec|qu[eé]bec)\b|toronto|mississauga|brampton|markham|vaughan|oakville|burlington|hamilton|kitchener|waterloo|guelph|ottawa|kingston|vancouver|burnaby|calgary|edmonton|winnipeg|halifax|montr[eé]al)/i;
export const canadaDecision = (text) => (CANADA.test(String(text || '')) ? null : 'outside Canada');

export function placeDecision(job, q) {
  if (q && q.ats) return canadaDecision(job.locAll || job.city);
  const text = `${job.city} ${job.title} ${job.description}`;
  if (q && q.remote) return /remote|work from home|anywhere in canada/i.test(text) ? null : 'not remote';
  if (!job.city) return null;
  return ALLOW.test(job.city) ? null : 'outside target area';
}

export function salaryDecision(job, min = MIN_SALARY) {
  if (!min || !job.salaryAnnual) return null;
  return job.salaryAnnual < min ? `salary under ${min}` : null;
}

// First reason wins. null = keep the job.
export function evaluate(job, q, now, env = {}) {
  const min = env.MIN_SALARY !== undefined ? Number(env.MIN_SALARY) : MIN_SALARY;
  return titleDecision(job.title) || ageDecision(job.posted, now) || deadlineDecision(job.description, now)
    || placeDecision(job, q) || salaryDecision(job, min);
}
