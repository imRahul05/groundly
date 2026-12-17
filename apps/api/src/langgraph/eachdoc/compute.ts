import type { FieldSpec } from '../schemas.js';
import type { DocumentGroup } from './gate.js';
import { makeNamer } from './names.js';
import type { DocumentResult, FieldRecord } from './schemas.js';

export interface ValueLine {
  name: string;
  value: number;
}

export interface AmendedLine {
  name: string;
  base: number;
  amended: number;
  /** When the amended value applies; empty if the amendment does not say. */
  from: string;
}

export interface FieldComputation {
  field: string;
  unit: string;
  /** Highest first. Base values; amendments are not applied here. */
  ranking: ValueLine[];
  total: number;
  /** Only contracts whose amendment gives its own value for this field. */
  amended: AmendedLine[];
  /** Highest first, with every amendment applied. */
  amendedRanking: ValueLine[];
  amendedTotal: number;
  /** Earliest first, for date fields. */
  dates: { name: string; date: string }[];
  /** Documents left out, with the reason. */
  excluded: string[];
  /** Documents that state the field but have no computed value, with their text. */
  uncovered: { name: string; value: string }[];
  /** How many documents state the field (found or unclear). */
  statedCount: number;
}

const round = (n: number): number => Math.round(n * 100) / 100;
const byValue = (a: ValueLine, b: ValueLine): number =>
  b.value - a.value || a.name.localeCompare(b.name);

function recordFor(doc: DocumentResult, field: string): FieldRecord | undefined {
  return doc.records.find((r) => r.field === field);
}

function whyLeftOut(record: FieldRecord | undefined): string {
  if (!record || record.status === 'unclear') {
    return 'could not be read';
  }
  if (record.status === 'not_stated') {
    return 'not stated';
  }
  return record.note || 'its value is not one number or date';
}

/**
 * Ranks and totals every field whose documents share a unit (the field's
 * requested unit), worked out here from checked calculations and handed to
 * the model as given facts. An amendment that gives its own value is shown on
 * a second line with the total with it applied; one that is silent on the
 * field changes nothing.
 */
export function computeFields(fields: FieldSpec[], groups: DocumentGroup[]): FieldComputation[] {
  const out: FieldComputation[] = [];
  const displayName = makeNamer(groups.flatMap((g) => [g.base, ...g.amendments]));
  for (const spec of fields) {
    const uncovered: { name: string; value: string }[] = [];
    const lines: ValueLine[] = [];
    const amended: AmendedLine[] = [];
    const applied: ValueLine[] = [];
    const dates: { name: string; date: string }[] = [];
    const excluded: string[] = [];
    for (const group of groups) {
      const name = displayName(group.base);
      const record = recordFor(group.base, spec.name);
      if (record?.status === 'found' && record.computed !== null) {
        lines.push({ name, value: record.computed });
        let value = record.computed;
        const changes = group.amendments
          .map((a) => ({ a, r: recordFor(a, spec.name) }))
          .filter((x) => x.r?.status === 'found');
        const last = changes[changes.length - 1];
        if (last?.r) {
          if (last.r.computed !== null) {
            value = last.r.computed;
            amended.push({
              name,
              base: record.computed,
              amended: value,
              from: last.r.effectiveDate || last.a.amends[0]?.from || '',
            });
          } else {
            excluded.push(`${name}: its amendment changes this, but not to a number`);
          }
        }
        applied.push({ name, value });
      } else if (record?.status === 'found' && record.isoDate) {
        dates.push({ name, date: record.isoDate });
      } else if (record?.status === 'found') {
        uncovered.push({ name, value: [record.value || record.quote, record.note].filter(Boolean).join(' ') });
      } else if (record?.status === 'unclear') {
        uncovered.push({ name, value: 'could not be read' });
      } else {
        excluded.push(`${name}: ${whyLeftOut(record)}`);
      }
    }
    if (lines.length === 0 && dates.length === 0 && uncovered.length === 0) {
      continue;
    }
    out.push({
      field: spec.name,
      unit: spec.unit,
      ranking: [...lines].sort(byValue),
      total: round(lines.reduce((sum, l) => sum + l.value, 0)),
      amended,
      amendedRanking: [...applied].sort(byValue),
      amendedTotal: round(applied.reduce((sum, l) => sum + l.value, 0)),
      dates: [...dates].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)),
      excluded,
      uncovered,
      statedCount: lines.length + dates.length + uncovered.length,
    });
  }
  return out;
}

export function formatComputations(items: FieldComputation[]): string {
  return items
    .map((c) => {
      const partial = c.uncovered.length > 0;
      const unit = c.unit ? ` (${c.unit})` : '';
      const covered = c.ranking.length + c.dates.length;
      const lines = [
        partial
          ? `${c.field}${unit}: PARTIAL, covers ${covered} of ${c.statedCount} documents that state it. Do NOT name a highest, lowest, first, last or a total from this list alone.`
          : `${c.field}${unit}, computed exactly:`,
      ];
      if (c.ranking.length > 0) {
        lines.push(
          ...c.ranking.map((l, i) => `  ${i + 1}. ${l.name}: ${l.value}`),
          ...(partial ? [] : [`  Total of these ${c.ranking.length}: ${c.total}`])
        );
      }
      if (c.amended.length > 0) {
        lines.push(
          '  With amendments applied:',
          ...c.amended.map(
            (a) => `    ${a.name}: ${a.base} -> ${a.amended}${a.from ? ` (from ${a.from})` : ''}`
          ),
          ...c.amendedRanking.map((l, i) => `    ${i + 1}. ${l.name}: ${l.value}`),
          ...(partial ? [] : [`    Total with amendments applied: ${c.amendedTotal}`])
        );
      }
      if (c.dates.length > 0) {
        lines.push('  Dates, earliest first:', ...c.dates.map((d) => `    ${d.name}: ${d.date}`));
      }
      if (partial) {
        lines.push(
          `  Not covered (work each out from its value, then compare all ${c.statedCount} before naming a highest, lowest, first, last or a total):`,
          ...c.uncovered.map((u) => `    ${u.name}: ${u.value}`)
        );
      }
      if (c.excluded.length > 0) {
        lines.push(`  Left out: ${c.excluded.join('; ')}`);
      }
      return lines.join('\n');
    })
    .join('\n');
}
