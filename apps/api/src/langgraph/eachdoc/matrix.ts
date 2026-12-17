import type { DocumentGroup } from './gate.js';
import type { DocumentResult, FieldRecord } from './schemas.js';

export const SYNTHESIS_INSTRUCTIONS = `This question covers several documents. After the passages you get a matrix with one block per contract (its amendments are inside its block), and sometimes numbers already computed in code.
- Account for EVERY contract in the matrix: answer for it, or say in one line why it does not matter for the question.
- "not stated" means the document does not say; "could not be read" means the text was unclear or could not be read. Never mix them up, and never fill either with a guess.
- A linked amendment changes its own contract; it is not an extra contract. Say which value applies and from when, or that it is unclear.
- Numbers marked "computed exactly" are correct; use them as given and do not calculate them again.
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
  const blocks = groups.map((group) => {
    const lines = [
      `Contract: ${group.base.title}${group.amendments.length > 0 ? ` (with ${group.amendments.length} amendment${group.amendments.length === 1 ? '' : 's'})` : ''}`,
      ...describeDocument(group.base, citeOf),
    ];
    for (const amendment of group.amendments) {
      lines.push(`  Amendment document: ${amendment.title}`);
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
