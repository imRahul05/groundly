import type { DocumentGroup } from './gate.js';
import { makeNamer } from './names.js';
import type { DocumentResult, FieldRecord } from './schemas.js';

export const SYNTHESIS_INSTRUCTIONS = `This question covers several documents. After the passages you get a matrix with one block per contract (its amendments are inside its block), and sometimes numbers already computed in code.
- Name each contract exactly as the matrix does (its title and parties), never by file name.
- Account for EVERY contract: answer for it, or cover those that do not matter for the question together in ONE short line that says why, not one line each.
- If the question asks for a table, put every requested row in the table and do not repeat the same rows in a list.
- "not stated" means the document does not say; "could not be read" means the text was unclear or could not be read. Never mix them up, and never fill either with a guess.
- A duration or amount that cannot apply because its parent item is absent (a repayment period when there is no loan) is written "not applicable", not "not stated".
- A linked amendment changes its own contract; it is not an extra contract. Give the base value and the amended value with its date when both exist, or say it is unclear.
- A list marked PARTIAL does not cover every document: work out the uncovered ones from their values, compare all of them, and only then name a highest, lowest, first, last or total.
- Numbers marked "computed exactly" are correct; use them as given and do not calculate them again. A value marked "not computed" is shown as written in the document only.
- Cite with the [n] shown beside each quote.`;

function describeRecord(record: FieldRecord, citeOf: Map<string, number>): string {
  if (record.status === 'not_stated') {
    return `${record.field}: not stated`;
  }
  if (record.status === 'unclear') {
    return `${record.field}: could not be read${record.note ? ` (${record.note})` : ''}`;
  }
  const n = citeOf.get(record.chunkId);
  return [
    `${record.field}: ${record.value}`,
    record.quote ? `quote "${record.quote}"${n ? ` [${n}]` : ''}` : '',
    record.note ? `(${record.note})` : '',
    record.conditions ? `conditions: ${record.conditions}` : '',
    record.effectiveDate ? `effective: ${record.effectiveDate}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
}

function describeDocument(doc: DocumentResult, citeOf: Map<string, number>): string[] {
  return [
    ...(doc.failed ? ['  (this document could not be read)'] : []),
    ...doc.records.map((r) => `  - ${describeRecord(r, citeOf)}`),
  ];
}

export function citedChunkIds(groups: DocumentGroup[]): string[] {
  const ids: string[] = [];
  for (const group of groups) {
    for (const doc of [group.base, ...group.amendments]) {
      for (const record of doc.records) {
        if (record.chunkId && !ids.includes(record.chunkId)) {
          ids.push(record.chunkId);
        }
      }
    }
  }
  return ids;
}

/** The full matrix, with quotes, amendment links and passage numbers. */
export function formatMatrix(
  groups: DocumentGroup[],
  unlinked: string[],
  citeOf: Map<string, number>
): string {
  const displayName = makeNamer(groups.flatMap((g) => [g.base, ...g.amendments]));
  const blocks = groups.map((group) => {
    const lines = [
      `Contract: ${displayName(group.base)}${group.amendments.length > 0 ? ` (with ${group.amendments.length} amendment${group.amendments.length === 1 ? '' : 's'})` : ''}`,
      ...describeDocument(group.base, citeOf),
    ];
    for (const amendment of group.amendments) {
      lines.push(`  Amendment document: ${displayName(amendment)}`);
      for (const change of amendment.amends) {
        lines.push(
          `    amends ${change.targetDocument}: ${change.clause} -> ${change.effect}${change.from ? ` (from ${change.from})` : ''}`
        );
      }
      lines.push(...describeDocument(amendment, citeOf).map((l) => `  ${l}`));
    }
    for (const change of group.base.amends) {
      lines.push(
        `  This document changes ${change.targetDocument}: ${change.clause} -> ${change.effect}${change.from ? ` (from ${change.from})` : ''}`
      );
    }
    return lines.join('\n');
  });
  const tail =
    unlinked.length > 0
      ? `\nAmendments whose contract could not be matched (treated as separate): ${unlinked.join('; ')}`
      : '';
  return `${blocks.join('\n\n')}${tail}`;
}
