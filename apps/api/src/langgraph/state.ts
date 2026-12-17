import { Annotation } from '@langchain/langgraph';
import { CONFIDENCE_LEVELS, type CitationItem, type ConfidenceLevel } from '@groundly/shared';
import { mergeEvidence, type EvidencePassage, type FactState } from './evidence.js';
import type { AnswerFinishReason } from './ports.js';
import { mergeResults, type DocumentResult } from './eachdoc/schemas.js';
import type { DocumentInfo } from './ports.js';
import type { FieldSpec } from './schemas.js';

function last<T>(initial: T) {
  return Annotation<T>({ reducer: (_previous, next) => next, default: () => initial });
}

export type Outcome =
  | 'answered'
  | 'abstained'
  | 'greeting'
  | 'refused'
  | 'too_many_documents';

/** Typed state shared by every node. Evidence only grows (see `mergeEvidence`). */
export const RagState = Annotation.Root({
  /** The latest message, rewritten to stand alone. */
  question: last(''),
  scope: last<'focused' | 'each_document'>('focused'),
  wantsEveryItem: last(false),
  facts: last<FactState[]>([]),
  /** Searches the next retrieve step runs. */
  searches: last<string[]>([]),
  searched: Annotation<string[]>({
    reducer: (previous, next) => [...previous, ...next],
    default: () => [],
  }),
  evidence: Annotation<EvidencePassage[]>({
    reducer: mergeEvidence,
    default: () => [],
  }),
  newPassageCount: last(0),
  /** What to say when the message needs no search (greeting or refusal). */
  reply: last(''),
  /** The native retrieval sent the whole document set; the answer reuses its block. */
  isFullContext: last(false),
  contextKey: last<string | null>(null),
  fullContextBlock: last(''),
  wasReranked: last(false),
  /** Planned searches that found nothing; a sign the evidence may have gaps. */
  emptyExtraSearches: last(0),
  /** The question needed every document read, but the free allowance cannot cover it. */
  degraded: last(false),
  rounds: last(0),
  activeDocumentCount: last(0),
  confidence: last<ConfidenceLevel>(CONFIDENCE_LEVELS.ABSTAINED),
  /** The first search found nothing above the relevance floors. */
  zeroEvidence: last(false),
  retrievalMs: last(0),
  citations: last<CitationItem[]>([]),
  contextTokens: last(0),
  answer: last(''),
  reasoning: last<string | null>(null),
  finishReason: last<AnswerFinishReason>('stop'),
  emptyRetries: last(0),
  flaggedClaims: last<string[]>([]),
  outcome: last<Outcome>('abstained'),
  stillMissing: last<string[]>([]),
  fields: last<FieldSpec[]>([]),
  documentCount: last(0),
  documents: last<DocumentInfo[]>([]),
  /** One result per document, added by the workers. */
  results: Annotation<DocumentResult[]>({ reducer: mergeResults, default: () => [] }),
  /** Documents that got a second look, and fields it found. */
  secondLooks: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  secondLookFinds: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
});

export type State = typeof RagState.State;
export type Update = typeof RagState.Update;
