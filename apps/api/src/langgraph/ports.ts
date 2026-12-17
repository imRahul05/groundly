import type { CitationItem, ConfidenceLevel } from '@groundly/shared';
import type { ModelMessage } from 'ai';
import type { SearchPlan } from '../services/rag.js';
import type { z } from 'zod';

/** What one model call cost, in the units `TokenUsageMetrics` uses. */
export interface ModelUsage {
  inputTokens: number;
  /** Includes thinking tokens, like the native pipeline. */
  outputTokens: number;
  /** Part of `outputTokens` spent thinking. */
  reasoningTokens: number;
  /** Part of `inputTokens` served from the provider's cache. */
  cachedInputTokens: number;
  /** Part of `inputTokens` written to the provider's cache, when reported. */
  cacheWriteTokens?: number;
  /** What the provider billed in all; falls back to input plus output. */
  totalTokens?: number;
}

export const NO_USAGE: ModelUsage = {
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  cachedInputTokens: 0,
};

export interface StructuredCall<S extends z.ZodType> {
  /** Names the call for logs and for the provider's schema. */
  name: string;
  schema: S;
  system: string;
  prompt: string;
  signal: AbortSignal;
}

export interface StructuredResult<T> {
  /** Null when the model's output did not match the schema. */
  data: T | null;
  usage: ModelUsage;
  /** The provider's safety filter blocked the prompt. */
  blocked?: boolean;
}

/** The cheap model that plans, grades, rewrites and checks. */
export interface HelperModel {
  modelId: string;
  callStructured<S extends z.ZodType>(
    call: StructuredCall<S>
  ): Promise<StructuredResult<z.infer<S>>>;
}

export type AnswerFinishReason = 'stop' | 'length' | 'content-filter' | 'other';

export interface AnswerResult {
  text: string;
  reasoning: string | null;
  finishReason: AnswerFinishReason;
  usage: ModelUsage;
}

/** The model the user selected; writes the answer. */
export interface AnswerModel {
  modelId: string;
  /** Tokens go to `onText` as they arrive; the result holds the whole answer. */
  generate(call: {
    system: string;
    messages: ModelMessage[];
    /** Groups prompts that share a prefix; keeps them on one OpenAI cache. */
    cacheScope: string;
    signal: AbortSignal;
    onText?: (delta: string) => void;
    onReasoning?: (delta: string) => void;
  }): Promise<AnswerResult>;
}

/** One native retrieval run, as far as the graph needs to know. */
export interface RetrievalResult {
  citations: CitationItem[];
  shouldAbstain: boolean;
  confidence: ConfidenceLevel;
  activeDocumentCount: number;
  /** The native context block; the answer uses it as is for a whole document set. */
  contextBlock: string;
  contextChunkTokens: number;
  /** The whole document set was small enough to send, so providers can cache it. */
  isFullContext: boolean;
  contextKey: string | null;
  wasReranked: boolean;
  searchCount: number;
  /** Planned searches that found nothing above the relevance floors. */
  emptyExtraSearches: number;
}

export interface RetrieveRequest {
  query: string;
  /** Resolves when the planner is done; the question is searched without waiting. */
  plan: Promise<SearchPlan>;
}

export interface DocumentInfo {
  documentId: string;
  title: string;
  /** Tokens of the whole active version. */
  tokenCount: number;
}

/** Tenant-scoped reads of documents, always limited to active versions. */
export interface DocumentAccess {
  list(): Promise<DocumentInfo[]>;
  /** Every passage of one document, in reading order. */
  loadWhole(documentId: string): Promise<CitationItem[]>;
  /** Hybrid search restricted to one document inside SQL. */
  searchWithin(documentId: string, queries: string[]): Promise<CitationItem[]>;
  /** The passages with these ids, for the user's active documents only. */
  loadByIds(chunkIds: string[]): Promise<CitationItem[]>;
}
