import { z } from 'zod';

export const RECORD_STATUSES = ['found', 'not_stated', 'unclear'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];
export const PERIODS = ['month', 'quarter', 'year', 'one_time', 'other'] as const;
export type Period = (typeof PERIODS)[number];

/** What the worker model returns for one document. */
export const workerOutputSchema = z.object({
  records: z.array(
    z.object({
      field: z.string().describe('The field name, copied.'),
      status: z.enum(RECORD_STATUSES),
      value: z.string().describe('The value in words; empty if not stated.'),
      quote: z.string().describe('An exact copy of the words in the passage that state it; empty if not stated.'),
      passageId: z.number().int().describe('Id of the passage the quote is from; 0 if none.'),
      conditions: z.string().describe('Conditions or exceptions that change the value; empty if none.'),
      effectiveDate: z.string().describe('Date from which the value applies; empty if not stated.'),
      hasNumber: z.boolean().describe('True only if the value is one clean number with a currency or unit.'),
      amount: z.number().describe('That number; 0 if hasNumber is false.'),
      currency: z.string().describe('Currency or unit of the number; empty if none.'),
      period: z.enum(PERIODS).describe('How often the amount recurs.'),
    })
  ),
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

export interface FieldRecord {
  field: string;
  status: RecordStatus;
  value: string;
  quote: string;
  /** The passage the quote was found in; empty when there is none. */
  chunkId: string;
  conditions: string;
  effectiveDate: string;
  numeric: { amount: number; currency: string; period: Period } | null;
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
  title: string;
  records: FieldRecord[];
  isAmendment: boolean;
  amends: Amendment[];
  /** Worker runs used (1 or 2). */
  attempts: number;
  failed: boolean;
}
