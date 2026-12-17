import { normaliseForQuote } from '../eachdoc/verify.js';
import type { GateResult } from '../eachdoc/gate.js';

/**
 * What the user should look at before the answer is written: items no
 * document could settle, and amendments that contradict the base document.
 * Code only.
 */
export function reviewItems(gate: GateResult): string[] {
  const items: string[] = [];
  for (const group of gate.groups) {
    for (const record of group.base.records) {
      if (record.status === 'unclear') {
        items.push(
          `${group.base.title}: "${record.field}" could not be read${record.note ? ` (${record.note})` : ''}.`
        );
      }
      for (const amendment of group.amendments) {
        const change = amendment.records.find(
          (r) => r.field === record.field && r.status === 'found'
        );
        if (
          change &&
          record.status === 'found' &&
          normaliseForQuote(change.value) !== normaliseForQuote(record.value)
        ) {
          items.push(
            `${group.base.title}: "${record.field}" is "${record.value}" but ${amendment.title} says "${change.value}".`
          );
        }
      }
    }
    for (const amendment of group.amendments) {
      for (const record of amendment.records) {
        if (record.status === 'unclear') {
          items.push(
            `${amendment.title}: "${record.field}" could not be read${record.note ? ` (${record.note})` : ''}.`
          );
        }
      }
    }
  }
  for (const title of gate.unlinked) {
    items.push(`${title} changes another document, but that document was not found.`);
  }
  return items;
}
