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
}

/** The cheap model that plans, grades, rewrites and checks. */
export interface HelperModel {
  modelId: string;
  callStructured<S extends z.ZodType>(
    call: StructuredCall<S>
  ): Promise<StructuredResult<z.infer<S>>>;
}

export interface PromptTurn {
  role: 'user' | 'assistant';
  text: string;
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
  generate(call: {
    system: string;
    turns: PromptTurn[];
    signal: AbortSignal;
  }): Promise<AnswerResult>;
}
