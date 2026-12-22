import { TZ } from './config.js';

const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });

export function toronto(ms) {
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), year: Number(p.year) };
}
export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const dayNumber = (ms) => Math.floor(ms / 86_400_000);
