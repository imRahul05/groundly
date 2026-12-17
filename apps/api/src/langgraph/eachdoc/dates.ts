import { numbersIn } from './calc.js';

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december',
];

function iso(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
    ? d.toISOString().slice(0, 10)
    : null;
}

/** Every calendar date a text states, as ISO dates (day-first and month-first both allowed). */
export function datesIn(text: string): Set<string> {
  const lower = text.toLowerCase();
  const found = new Set<string>();
  const add = (value: string | null): void => {
    if (value) {
      found.add(value);
    }
  };
  for (const m of lower.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    add(iso(Number(m[1]), Number(m[2]), Number(m[3])));
  }
  for (const m of lower.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) {
    add(iso(Number(m[3]), Number(m[2]), Number(m[1])));
    add(iso(Number(m[3]), Number(m[1]), Number(m[2])));
  }
  const monthPattern = MONTHS.map((n) => `${n}|${n.slice(0, 3)}`).join('|');
  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthPattern})[a-z]*\\.?,?\\s+(\\d{4})\\b`, 'g');
  for (const m of lower.matchAll(dayFirst)) {
    const month = MONTHS.findIndex((n) => (m[2] ?? '').startsWith(n.slice(0, 3)));
    add(iso(Number(m[3]), month + 1, Number(m[1])));
  }
  const monthFirst = new RegExp(`\\b(${monthPattern})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'g');
  for (const m of lower.matchAll(monthFirst)) {
    const month = MONTHS.findIndex((n) => (m[1] ?? '').startsWith(n.slice(0, 3)));
    add(iso(Number(m[3]), month + 1, Number(m[2])));
  }
  return found;
}

/** The last day of a term that starts on `start` and runs for the given months and days. */
export function endOfTerm(start: string, addMonths: number, addDays: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
  if (!m || (addMonths <= 0 && addDays <= 0)) {
    return null;
  }
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);
  const target = monthIndex + Math.max(0, addMonths);
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(year, target, Math.min(day, lastDay)));
  end.setUTCDate(end.getUTCDate() + Math.max(0, addDays) - 1);
  return end.toISOString().slice(0, 10);
}

/** A term's length (months or days) must be a number the document states. */
export function lengthInDocument(length: number, text: string, unit: 'months' | 'days'): boolean {
  const known = numbersIn(text);
  const has = (n: number): boolean => known.some((k) => Math.abs(k - n) < 1e-9);
  if (has(length)) {
    return true;
  }
  // "2 years" for 24 months, "3 weeks" for 21 days.
  return unit === 'months' ? length % 12 === 0 && has(length / 12) : length % 7 === 0 && has(length / 7);
}

/** The end date a worker's start and length give, only if both are in the text. */
export function verifiedEnd(
  dateFrom: string,
  addMonths: number,
  addDays: number,
  text: string
): { ok: true; end: string } | { ok: false; reason: string } {
  if (!datesIn(text).has(dateFrom)) {
    return { ok: false, reason: `the start date ${dateFrom} is not in the document` };
  }
  if (addMonths > 0 && !lengthInDocument(addMonths, text, 'months')) {
    return { ok: false, reason: `the length of ${addMonths} months is not in the document` };
  }
  if (addDays > 0 && !lengthInDocument(addDays, text, 'days')) {
    return { ok: false, reason: `the length of ${addDays} days is not in the document` };
  }
  const end = endOfTerm(dateFrom, addMonths, addDays);
  return end ? { ok: true, end } : { ok: false, reason: 'no length was given' };
}
