import { z } from 'zod';

export const RECORD_STATUSES = ['found', 'not_stated', 'unclear'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

/** What the worker model returns for one document. */
export const workerOutputSchema = z.object({
  records: z.array(
    z.object({
      field: z.string().describe('The field name, copied.'),
      status: z.enum(RECORD_STATUSES),
      quote: z.string().describe('An exact copy of the words in the passage that state it; empty if not stated.'),
      value: z.string().describe('The value in words; empty if not stated.'),
      passageId: z.number().int().describe('Id of the passage the quote is from; 0 if none.'),
      conditions: z.string().describe('Conditions or exceptions that change the value; empty if none.'),
      effectiveDate: z.string().describe('Date from which the value applies; empty if not stated.'),
      calculation: z
        .string()
        .describe(
          'Only when the value is a number: plain arithmetic in the requested unit using numbers written in the document, e.g. "1200 * 8 * 12" for a per-seat price times seats times months. Digits only, no words or units. Empty otherwise.'
        ),
      isoDate: z.string().describe('When the value is a date the document states: that date as YYYY-MM-DD; else empty.'),
      dateFrom: z
        .string()
        .describe('When the document gives a START date and a LENGTH instead of an end date: the start as YYYY-MM-DD; else empty.'),
      addMonths: z.number().int().describe('That length in months; 0 if none.'),
      addDays: z.number().int().describe('That length in days; 0 if none.'),
    })
  ),
  ownTitle: z.string().describe("The document's own title, as printed in it; empty if none."),
  parties: z.array(z.string()).describe('The parties named in the document; empty if none.'),
  isAmendment: z
    .boolean()
    .describe('This document is an amendment, addendum or side letter to another document.'),
  amends: z.array(
    z.object({
      targetDocument: z.string().describe('Title or description of the OTHER document.'),
      clause: z.string().describe('Which clause is amended, replaced or waived.'),
      effect: z.string().describe('What changes.'),
      from: z.string().describe('From when; empty if not stated.'),
    })
  ),
});
export type WorkerOutput = z.infer<typeof workerOutputSchema>;

/** The second look: a much smaller form, only what a found value needs. */
export const lookOutputSchema = z.object({
  records: z.array(
    z.object({
      field: z.string().describe('The field name, copied.'),
      status: z.enum(RECORD_STATUSES),
      quote: z.string().describe('An exact copy of the words that state or settle it; empty if not stated.'),
      value: z.string().describe('The value in words, including zero, none or no; empty if not stated.'),
      passageId: z.number().int().describe('Id of the passage the quote is from; 0 if none.'),
      calculation: z.string().describe('Only for a number: plain arithmetic using numbers written in the document; else empty.'),
      isoDate: z.string().describe('A date the document states, as YYYY-MM-DD; else empty.'),
      dateFrom: z.string().describe('A START date as YYYY-MM-DD when only a start and a length are given; else empty.'),
      addMonths: z.number().int().describe('That length in months; 0 if none.'),
      addDays: z.number().int().describe('That length in days; 0 if none.'),
    })
  ),
});
export type LookOutput = z.infer<typeof lookOutputSchema>;

/** What both forms share; conditions and dates are only in the first read. */
export interface ReadRecord {
  field: string;
  status: RecordStatus;
  quote: string;
  value: string;
  passageId: number;
  calculation: string;
  isoDate: string;
  dateFrom: string;
  addMonths: number;
  addDays: number;
  conditions?: string;
  effectiveDate?: string;
}

/** Merges by document: a later result for a document replaces the earlier one. */
export function mergeResults(previous: DocumentResult[], next: DocumentResult[]): DocumentResult[] {
  const merged = new Map(previous.map((r) => [r.documentId, r]));
  for (const result of next) {
    merged.set(result.documentId, result);
  }
  return [...merged.values()];
}

export interface FieldRecord {
  field: string;
  status: RecordStatus;
  value: string;
  quote: string;
  /** The passage the quote was found in; empty when there is none. */
  chunkId: string;
  conditions: string;
  effectiveDate: string;
  /** A number worked out in code from an expression checked against the document. */
  computed: number | null;
  /** ISO date when the value is a date; empty otherwise. */
  isoDate: string;
  /** Why a record is "unclear" when code, not the document, caused it. */
  note: string;
}

export interface Amendment {
  targetDocument: string;
  clause: string;
  effect: string;
  from: string;
}

/** One document's records. Small by design: ids, quotes and numbers only. */
export interface DocumentResult {
  documentId: string;
  /** File name or stored title. */
  title: string;
  /** The title printed in the document; empty if unknown. */
  ownTitle: string;
  parties: string[];
  records: FieldRecord[];
  isAmendment: boolean;
  amends: Amendment[];
  /** Worker runs used (1 or 2). */
  attempts: number;
  failed: boolean;
}
