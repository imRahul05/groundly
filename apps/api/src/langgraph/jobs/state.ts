import { Annotation } from '@langchain/langgraph';
import type { CitationItem } from '@groundly/shared';
import type { JobEstimate } from '../../db/schema.js';
import { mergeResults, type DocumentResult } from '../eachdoc/schemas.js';
import type { DocumentInfo } from '../ports.js';
import type { FieldSpec } from '../schemas.js';

function last<T>(initial: T) {
  return Annotation<T>({ reducer: (_previous, next) => next, default: () => initial });
}

/**
 * What a job saves between steps: ids, the plan and small records. Never an
 * API key, a raw passage or a whole document. Quotes are one sentence long.
 */
export const JobState = Annotation.Root({
  question: last(''),
  /** Fields the user asked for; empty means the planner chooses. */
  fields: last<FieldSpec[]>([]),
  documents: last<DocumentInfo[]>([]),
  estimate: last<JobEstimate | null>(null),
  results: Annotation<DocumentResult[]>({ reducer: mergeResults, default: () => [] }),
  secondLooks: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  secondLookFinds: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  /** Conflicts and unclear items the user is asked about. */
  review: last<string[]>([]),
  cancelled: last(false),
  /** Why the job stopped before an answer, when it did. */
  failure: last(''),
  answer: last(''),
  /** Pointers only (`content` is empty). */
  citations: last<CitationItem[]>([]),
});
export type JobStateType = typeof JobState.State;
export type JobUpdate = typeof JobState.Update;
