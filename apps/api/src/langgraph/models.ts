import {
  NoObjectGeneratedError,
  Output,
  generateText,
  streamText,
  type FinishReason,
  type LanguageModelUsage,
} from 'ai';
import type { z } from 'zod';
import { getMaxOutputTokens } from '@groundly/shared';
import { getHelperReasoning, type HelperReasoning, type ResolvedLanguageModel } from '../services/providers.js';
import { withPromptCacheKey } from '../services/prompt-builder.js';
import { HELPER_MAX_OUTPUT_TOKENS } from './config.js';
import {
  NO_USAGE,
  type AnswerFinishReason,
  type AnswerModel,
  type AnswerResult,
  type HelperModel,
  type ModelUsage,
  type StructuredCall,
  type StructuredResult,
} from './ports.js';

/** Give up when a model has produced nothing, or stalls, for this long. */
const FIRST_CHUNK_TIMEOUT_MS = 120_000;
const STALLED_STREAM_TIMEOUT_MS = 60_000;

/** The AI SDK's usage, in the units the native pipeline reports. */
export function toModelUsage(usage: LanguageModelUsage | undefined): ModelUsage {
  if (!usage) {
    return NO_USAGE;
  }
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
    cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
    // Some providers report no usage; the total is kept so it is never undercounted.
    totalTokens: usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0),
  };
}

export function toAnswerFinishReason(reason: FinishReason): AnswerFinishReason {
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
      return 'length';
    case 'content-filter':
      return 'content-filter';
    default:
      return 'other';
  }
}

/**
 * Structured output from the provider's cheapest model, through the AI SDK:
 * the same call, reasoning level and "no retries" the native helpers use.
 */
export function createAiSdkHelper(
  resolved: ResolvedLanguageModel,
  reasoning: HelperReasoning = getHelperReasoning(resolved.modelOption.provider)
): HelperModel {
  return {
    modelId: resolved.modelOption.id,
    async callStructured<S extends z.ZodType>(
      call: StructuredCall<S>
    ): Promise<StructuredResult<z.infer<S>>> {
      try {
        const response = await generateText({
          model: resolved.model,
          system: call.system,
          prompt: call.prompt,
          output: Output.object({ schema: call.schema, name: call.name }),
          reasoning,
          maxOutputTokens: HELPER_MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          abortSignal: call.signal,
        });
        // Checked against the schema once more, so the type holds for every provider.
        return { data: call.schema.parse(response.output), usage: toModelUsage(response.usage) };
      } catch (error) {
        if (NoObjectGeneratedError.isInstance(error)) {
          // The model answered, but not in the schema; its tokens were spent.
          return { data: null, usage: toModelUsage(error.usage) };
        }
        throw error;
      }
    },
  };
}

/**
 * The selected model writes the answer. Prompt order, cache markers, the
 * OpenAI cache key, reasoning level, temperature and timeouts are the native
 * path's; this only turns the stream into callbacks and a result.
 */
export function createAiSdkAnswerer(resolved: ResolvedLanguageModel): AnswerModel {
  return {
    modelId: resolved.modelOption.id,
    async generate(call): Promise<AnswerResult> {
      const providerOptions = withPromptCacheKey(
        resolved.modelOption.provider,
        resolved.providerOptions,
        call.cacheScope
      );
      const result = streamText({
        model: resolved.model,
        system: call.system,
        messages: call.messages,
        maxOutputTokens: getMaxOutputTokens(resolved.reasoning),
        timeout: {
          firstChunkMs: FIRST_CHUNK_TIMEOUT_MS,
          chunkMs: STALLED_STREAM_TIMEOUT_MS,
        },
        reasoning: resolved.reasoning,
        abortSignal: call.signal,
        ...(resolved.temperature !== undefined ? { temperature: resolved.temperature } : {}),
        ...(Object.keys(providerOptions).length > 0 ? { providerOptions } : {}),
      });
      let text = '';
      let reasoning = '';
      for await (const part of result.fullStream) {
        if (part.type === 'text-delta') {
          text += part.text;
          call.onText?.(part.text);
        } else if (part.type === 'reasoning-delta') {
          reasoning += part.text;
          call.onReasoning?.(part.text);
        } else if (part.type === 'error') {
          throw part.error;
        }
      }
      return {
        text,
        reasoning: reasoning.length > 0 ? reasoning : null,
        finishReason: toAnswerFinishReason(await result.finishReason),
        usage: toModelUsage(await result.usage),
      };
    },
  };
}
