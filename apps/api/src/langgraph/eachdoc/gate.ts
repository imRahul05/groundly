import type { FieldSpec } from '../schemas.js';
import type { DocumentInfo } from '../ports.js';
import type { DocumentResult, FieldRecord } from './schemas.js';

export interface DocumentGroup {
  base: DocumentResult;
  /** Amendments and side letters of this document, shown together with it. */
  amendments: DocumentResult[];
}

export interface GateResult {
  /** Contracts: one per base document; linked amendments are not counted. */
  groups: DocumentGroup[];
  /** Amendments whose base document could not be found; they stand alone. */
  unlinked: string[];
  /** Fields that had to be filled in by code because no record came back. */
  filledByGate: number;
}

function normaliseTitle(title: string): string {
  return title.toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function mentions(target: string, title: string): boolean {
  const a = normaliseTitle(target);
  const b = normaliseTitle(title);
  return a.length > 2 && b.length > 2 && (a.includes(b) || b.includes(a));
}

/**
 * Checks every document has a record for every field (filling a gap with
 * "unclear", never leaving it empty) and links each amendment or side letter
 * to the document it changes.
 */
export function gateResults(
  documents: DocumentInfo[],
  fields: FieldSpec[],
  results: DocumentResult[]
): GateResult {
  let filledByGate = 0;
  const byDocument = new Map(results.map((r) => [r.documentId, r]));
  const complete = documents.map((doc): DocumentResult => {
    const found = byDocument.get(doc.documentId);
    const existing = found?.records ?? [];
    const records = fields.map((f): FieldRecord => {
      const record = existing.find((r) => r.field === f.name);
      if (record) {
        return record;
      }
      filledByGate += 1;
      return {
        field: f.name,
        status: 'unclear',
        value: '',
        quote: '',
        chunkId: '',
        conditions: '',
        effectiveDate: '',
        numeric: null,
        note: 'no record came back for this document',
      };
    });
    return {
      documentId: doc.documentId,
      title: doc.title,
      isAmendment: found?.isAmendment ?? false,
      amends: found?.amends ?? [],
      attempts: found?.attempts ?? 0,
      failed: found?.failed ?? true,
      records,
    };
  });

  const baseFor = (doc: DocumentResult): DocumentResult | null => {
    for (const change of doc.amends) {
      const target = complete.find(
        (c) => c.documentId !== doc.documentId && mentions(change.targetDocument, c.title)
      );
      if (target) {
        return target;
      }
    }
    return null;
  };

  const links = new Map<string, string>();
  for (const doc of complete) {
    const base = doc.isAmendment ? baseFor(doc) : null;
    if (base && !base.isAmendment) {
      links.set(doc.documentId, base.documentId);
    }
  }
  const groups: DocumentGroup[] = complete
    .filter((doc) => !links.has(doc.documentId))
    .map((base) => ({
      base,
      amendments: complete.filter((c) => links.get(c.documentId) === base.documentId),
    }));
  const unlinked = complete
    .filter((doc) => doc.isAmendment && !links.has(doc.documentId))
    .map((doc) => doc.title);
  return { groups, unlinked, filledByGate };
}
