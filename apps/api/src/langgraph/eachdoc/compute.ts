import type { FieldSpec } from '../schemas.js';
import type { DocumentGroup } from './gate.js';
import type { Period } from './schemas.js';

const PER_YEAR: Partial<Record<Period, number>> = { month: 12, quarter: 4, year: 1 };

export interface YearlyLine {
  title: string;
  yearly: number;
}

export interface FieldComputation {
  field: string;
  currency: string;
  /** Highest first. */
  ranking: YearlyLine[];
  total: number;
  /** Documents left out, with the reason. */
  excluded: string[];
}

export function toYearly(amount: number, period: Period): number | null {
  const factor = PER_YEAR[period];
  return factor === undefined ? null : Math.round(amount * factor * 100) / 100;
}

/**
 * Yearly values, a total and a ranking, worked out here and handed to the
 * model as given facts. A document is left out when it has an amendment, a
 * different currency, or an amount that does not recur monthly/quarterly/yearly.
 */
export function computeYearly(
  fields: FieldSpec[],
  groups: DocumentGroup[]
): FieldComputation[] {
  const out: FieldComputation[] = [];
  for (const spec of fields) {
    const lines: (YearlyLine & { currency: string })[] = [];
    const excluded: string[] = [];
    for (const group of groups) {
      const record = group.base.records.find((r) => r.field === spec.name);
      if (!record || record.status !== 'found' || !record.numeric) {
        continue;
      }
      if (group.amendments.length > 0) {
        excluded.push(`${group.base.title} (amended: see its amendment)`);
        continue;
      }
      const yearly = toYearly(record.numeric.amount, record.numeric.period);
      if (yearly === null) {
        excluded.push(`${group.base.title} (not a recurring amount)`);
        continue;
      }
      lines.push({ title: group.base.title, yearly, currency: record.numeric.currency });
    }
    if (lines.length === 0) {
      continue;
    }
    const currency = lines[0]?.currency ?? '';
    const sameCurrency = lines.filter((l) => l.currency === currency);
    for (const l of lines.filter((x) => x.currency !== currency)) {
      excluded.push(`${l.title} (${l.currency || 'no currency'}, not ${currency || 'no currency'})`);
    }
    const ranking = sameCurrency
      .map(({ title, yearly }) => ({ title, yearly }))
      .sort((a, b) => b.yearly - a.yearly || a.title.localeCompare(b.title));
    out.push({
      field: spec.name,
      currency,
      ranking,
      total: Math.round(ranking.reduce((sum, l) => sum + l.yearly, 0) * 100) / 100,
      excluded,
    });
  }
  return out;
}

export function formatComputations(items: FieldComputation[]): string {
  if (items.length === 0) {
    return '';
  }
  return items
    .map((c) =>
      [
        `${c.field} per year${c.currency ? ` (${c.currency})` : ''}, computed exactly:`,
        ...c.ranking.map((l, i) => `  ${i + 1}. ${l.title}: ${l.yearly}`),
        `  Total of these ${c.ranking.length}: ${c.total}`,
        ...(c.excluded.length > 0 ? [`  Left out of the total: ${c.excluded.join('; ')}`] : []),
      ].join('\n')
    )
    .join('\n');
}
