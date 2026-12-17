import type { FieldSpec } from '../schemas.js';
import type { DocumentInfo } from '../ports.js';
import { bestMatch } from './names.js';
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
        computed: null,
        isoDate: '',
        note: 'no record came back for this document',
      };
    });
    return {
      documentId: doc.documentId,
      title: doc.title,
      ownTitle: found?.ownTitle ?? '',
      parties: found?.parties ?? [],
      isAmendment: found?.isAmendment ?? false,
      amends: found?.amends ?? [],
      attempts: found?.attempts ?? 0,
      failed: found?.failed ?? true,
      records,
    };
  });

  const contracts = complete.filter((c) => !c.isAmendment);
  const baseFor = (doc: DocumentResult): DocumentResult | null => {
    for (const change of doc.amends) {
      const target = bestMatch(
        change.targetDocument,
        contracts.filter((c) => c.documentId !== doc.documentId)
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
