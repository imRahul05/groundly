import {
  NoObjectGeneratedError,
  Output,
  generateText,
  streamText,
  type FinishReason,
  type LanguageModelUsage,
  type ModelMessage,
} from 'ai';
import type { z } from 'zod';
import { getMaxOutputTokens, type ChatImageAttachment } from '@groundly/shared';
import { getHelperReasoning, type HelperReasoning, type ResolvedLanguageModel } from '../services/providers.js';
import { withPromptCacheKey } from '../services/prompt-builder.js';
import { HELPER_MAX_OUTPUT_TOKENS } from './config.js';
import { isSafetyBlockError } from './safety.js';
import { UserFacingError } from '../lib/errors.js';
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
export const TOOK_TOO_LONG_MESSAGE =
  'The model took too long to answer. Please try again, or pick another model.';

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

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError';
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
        if (response.finishReason === 'content-filter') {
          return { data: null, usage: toModelUsage(response.usage), blocked: true };
        }
        return { data: call.schema.parse(response.output), usage: toModelUsage(response.usage) };
      } catch (error) {
        if (NoObjectGeneratedError.isInstance(error)) {
          // The model answered, but not in the schema; its tokens were spent.
          return {
            data: null,
            usage: toModelUsage(error.usage),
            blocked: error.finishReason === 'content-filter',
          };
        }
        if (!call.signal.aborted && isSafetyBlockError(error instanceof Error ? error : null)) {
          return { data: null, usage: NO_USAGE, blocked: true };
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
function attachImagesToLastUserMessage(
  messages: ModelMessage[],
  images: readonly ChatImageAttachment[] | undefined
): ModelMessage[] {
  if (!images || images.length === 0) {
    return messages;
  }
  const lastUserIdx = [...messages]
    .map((m, i) => ({ role: m.role, index: i }))
    .reverse()
    .find((item) => item.role === 'user')?.index;

  if (lastUserIdx === undefined) {
    return messages;
  }

  const target = messages[lastUserIdx];
  if (!target || target.role !== 'user') {
    return messages;
  }

  const baseParts =
    typeof target.content === 'string'
      ? [{ type: 'text' as const, text: target.content }]
      : target.content;
  const imageParts = images.map((img) => ({
    type: 'image' as const,
    image: img.dataUrl,
    mediaType: img.mediaType,
  }));

  return messages.map((msg, idx) =>
    idx === lastUserIdx
      ? { role: 'user' as const, content: [...baseParts, ...imageParts] }
      : msg
  );
}

export function createAiSdkAnswerer(
  resolved: ResolvedLanguageModel,
  attachedImages?: readonly ChatImageAttachment[]
): AnswerModel {
  return {
    modelId: resolved.modelOption.id,
    async generate(call): Promise<AnswerResult> {
      const providerOptions = withPromptCacheKey(
        resolved.modelOption.provider,
        resolved.providerOptions,
        call.cacheScope
      );
      const messagesWithImages = attachImagesToLastUserMessage(
        call.messages,
        attachedImages
      );
      const result = streamText({
        model: resolved.model,
        system: call.system,
        messages: messagesWithImages,
        maxOutputTokens: Math.min(
          getMaxOutputTokens(resolved.reasoning),
          resolved.maxOutputTokens ?? Number.POSITIVE_INFINITY
        ),
        timeout: {
          firstChunkMs: FIRST_CHUNK_TIMEOUT_MS,
          chunkMs: STALLED_STREAM_TIMEOUT_MS,
        },
        reasoning: resolved.requestReasoning ?? resolved.reasoning,
        abortSignal: call.signal,
        ...(resolved.temperature !== undefined ? { temperature: resolved.temperature } : {}),
        ...(Object.keys(providerOptions).length > 0 ? { providerOptions } : {}),
      });
      let text = '';
      let reasoning = '';
      let finished = false;
      let aborted = false;
      let reason: FinishReason = 'other';
      let providerFinished = false;
      try {
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta') {
            text += part.text;
            call.onText?.(part.text);
          } else if (part.type === 'reasoning-delta') {
            reasoning += part.text;
            call.onReasoning?.(part.text);
          } else if (part.type === 'error') {
            throw part.error;
          } else if (part.type === 'abort') {
            aborted = true;
          } else if (part.type === 'finish') {
            finished = true;
          }
        }
        // A stream that closed without the provider's own finish gets 'other' with no raw reason.
        reason = await result.finishReason;
        providerFinished = !(reason === 'other' && (await result.rawFinishReason) === undefined);
      } catch (error) {
        const userStopped = call.signal.aborted && !isTimeout(call.signal.reason);
        if (!userStopped && (isTimeout(error) || isTimeout(call.signal.reason))) {
          throw new UserFacingError(TOOK_TOO_LONG_MESSAGE, 504);
        }
        throw error;
      }
      // The stream ends quietly when it is aborted or times out. That is never
      // a finished answer: the caller keeps what was streamed and sees an error.
      if (aborted || !finished || !providerFinished || call.signal.aborted) {
        if (call.signal.aborted && !isTimeout(call.signal.reason)) {
          // The user pressed stop or disconnected.
          throw call.signal.reason instanceof Error
            ? call.signal.reason
            : new Error('The request was cancelled.');
        }
        throw new UserFacingError(TOOK_TOO_LONG_MESSAGE, 504);
      }
      return {
        text,
        reasoning: reasoning.length > 0 ? reasoning : null,
        finishReason: toAnswerFinishReason(reason),
        usage: toModelUsage(await result.usage),
      };
    },
  };
}
