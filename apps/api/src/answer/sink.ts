import type {
  CitationItem,
  CitationVerification,
  ConfidenceLevel,
  TokenUsageMetrics,
  TraceStep,
} from '@groundly/shared';

/** The saved answer, as `answerQuestion` returns it. */
export interface AnswerResult {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  text: string;
  reasoning: string | null;
  citations: CitationItem[];
  /** Null for a reply that needed no documents, such as a greeting. */
  confidence: ConfidenceLevel | null;
  /** Null when no generated answer was checked. */
  verification: CitationVerification | null;
  usage: TokenUsageMetrics;
}

/**
 * Where one answer's progress goes while it is worked out.
 *
 * Calls arrive in this order: `start`, then any mix of `trace`, `citations`,
 * `reasoningDelta` and `answerDelta`, then `liveOutputDone` once the model has
 * stopped streaming, then any `trace`, `citations`, `textBlock` and
 * `verification`, and last `finish`. A turn that needs no model call skips the
 * deltas and `liveOutputDone`. When the turn fails or is stopped, `finish` is
 * never called and `answerQuestion` throws instead.
 */
export interface AnswerSink {
  start(conversation: { id: string; title: string }): void;
  /** A new or updated step; a step with a known id replaces the earlier one. */
  trace(step: TraceStep): void;
  /** The current sources; a later call replaces the earlier list. */
  citations(items: CitationItem[], confidence: ConfidenceLevel): void;
  reasoningDelta(delta: string): void;
  /** Live answer text from the model, in order. */
  answerDelta(delta: string): void;
  /** No more reasoning or answer deltas follow. */
  liveOutputDone(): void;
  /**
   * Whole text sent at once: `reply` for an answer that needed no model call,
   * `notice` for a note added after a cut-off or empty answer.
   */
  textBlock(kind: 'reply' | 'notice', text: string): void;
  verification(result: CitationVerification): void;
  finish(result: AnswerResult): void;
}
