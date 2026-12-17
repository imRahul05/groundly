import './config.js';
import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import {
  ChatGoogleGenerativeAI,
  EmptyContentError,
  type GoogleGenerativeAIChatInput,
} from '@langchain/google-genai';
import { z } from 'zod';
import { REASONING_EFFORTS, type ReasoningEffort } from '@groundly/shared';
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

type ThinkingConfig = NonNullable<GoogleGenerativeAIChatInput['thinkingConfig']>;
type ThinkingLevel = NonNullable<ThinkingConfig['thinkingLevel']>;

/**
 * LangChain's Gemini client only knows LOW, MEDIUM and HIGH. The native
 * pipeline can also ask for "max" on some models and "minimal" on helper
 * calls; both are approximated by the nearest level.
 */
export function toThinkingLevel(effort: ReasoningEffort): ThinkingLevel | null {
  switch (effort) {
    case REASONING_EFFORTS.OFF:
      return null;
    case REASONING_EFFORTS.LOW:
      return 'LOW';
    case REASONING_EFFORTS.MEDIUM:
      return 'MEDIUM';
    case REASONING_EFFORTS.HIGH:
    case REASONING_EFFORTS.MAX:
      return 'HIGH';
  }
}

export interface GoogleChatSettings {
  apiKey: string;
  modelId: string;
  thinkingLevel: ThinkingLevel | null;
  includeThoughts: boolean;
  maxOutputTokens: number;
  temperature: number | undefined;
  maxRetries: number;
}

export function createGoogleChat(
  settings: GoogleChatSettings
): ChatGoogleGenerativeAI {
  return new ChatGoogleGenerativeAI({
    model: settings.modelId,
    apiKey: settings.apiKey,
    maxOutputTokens: settings.maxOutputTokens,
    maxRetries: settings.maxRetries,
    ...(settings.temperature !== undefined
      ? { temperature: settings.temperature }
      : {}),
    ...(settings.thinkingLevel
      ? {
          thinkingConfig: {
            thinkingLevel: settings.thinkingLevel,
            includeThoughts: settings.includeThoughts,
          },
        }
      : {}),
  });
}

/**
 * LangChain reports `output_tokens` without thinking tokens, but
 * `total_tokens` includes them. The native pipeline counts thinking inside the
 * output, so it is recovered as total minus input.
 */
export function toModelUsage(message: BaseMessage): ModelUsage {
  if (!AIMessage.isInstance(message) || !message.usage_metadata) {
    return NO_USAGE;
  }
  const meta = message.usage_metadata;
  const inputTokens = meta.input_tokens;
  const visibleOutput = meta.output_tokens;
  const outputTokens = Math.max(visibleOutput, meta.total_tokens - inputTokens);
  return {
    inputTokens,
    outputTokens,
    reasoningTokens: outputTokens - visibleOutput,
    cachedInputTokens: meta.input_token_details?.cache_read ?? 0,
  };
}

const finishReasonSchema = z.enum([
  'stop',
  'length',
  'content_filter',
  'refusal',
  'tool_call',
  'error',
  'other',
]);

function toAnswerFinishReason(message: BaseMessage): AnswerFinishReason {
  const parsed = z
    .object({ normalized_finish_reason: finishReasonSchema })
    .safeParse(message.response_metadata);
  if (!parsed.success) {
    return 'stop';
  }
  switch (parsed.data.normalized_finish_reason) {
    case 'stop':
      return 'stop';
    case 'length':
      return 'length';
    case 'content_filter':
    case 'refusal':
      return 'content-filter';
    default:
      return 'other';
  }
}

/** Thought summaries arrive as `thinking` blocks next to the text blocks. */
function readThoughts(message: BaseMessage): string | null {
  if (typeof message.content === 'string') {
    return null;
  }
  const thoughts = message.content.flatMap((block) =>
    block.type === 'thinking' && typeof block.thinking === 'string'
      ? [block.thinking]
      : []
  );
  return thoughts.length > 0 ? thoughts.join('\n\n') : null;
}

export function createLangChainHelper(chat: ChatGoogleGenerativeAI): HelperModel {
  return {
    modelId: chat.model,
    async callStructured<S extends z.ZodType>(
      call: StructuredCall<S>
    ): Promise<StructuredResult<z.infer<S>>> {
      const structured = chat.withStructuredOutput(call.schema, {
        name: call.name,
        includeRaw: true,
      });
      const output = await structured.invoke(
        [new SystemMessage(call.system), new HumanMessage(call.prompt)],
        { signal: call.signal, runName: `groundly-${call.name}` }
      );
      // LangChain parsed it once; the schema is applied again so the type is
      // proven here and not assumed.
      const checked = call.schema.safeParse(output.parsed);
      return {
        data: checked.success ? checked.data : null,
        usage: toModelUsage(output.raw),
      };
    },
  };
}

const CONTENT_FILTER_FINISH_REASONS = new Set([
  'SAFETY',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'RECITATION',
  'SPII',
]);

export function createLangChainAnswerer(
  chat: ChatGoogleGenerativeAI
): AnswerModel {
  return {
    modelId: chat.model,
    async generate(call): Promise<AnswerResult> {
      const messages = [
        new SystemMessage(call.system),
        ...call.turns.map((turn) =>
          turn.role === 'user'
            ? new HumanMessage(turn.text)
            : new AIMessage(turn.text)
        ),
      ];
      try {
        // Streamed so the client sees tokens as they are written. LangChain
        // sends usage on the last chunk; chunks are merged to read it.
        let merged: AIMessageChunk | undefined;
        for await (const chunk of await chat.stream(messages, {
          signal: call.signal,
        })) {
          const text = chunk.text;
          if (text.length > 0) {
            call.onText?.(text);
          }
          const thought = readThoughts(chunk);
          if (thought) {
            call.onReasoning?.(thought);
          }
          merged = merged ? merged.concat(chunk) : chunk;
        }
        if (!merged) {
          return { text: '', reasoning: null, finishReason: 'other', usage: NO_USAGE };
        }
        return {
          text: merged.text,
          reasoning: readThoughts(merged),
          finishReason: toAnswerFinishReason(merged),
          usage: toModelUsage(merged),
        };
      } catch (error) {
        if (!(error instanceof EmptyContentError)) {
          throw error;
        }
        // Thinking used the whole output budget, or the provider blocked the
        // answer. LangChain throws here and drops the usage metadata, so
        // those tokens cannot be counted.
        const reason = error.finishReason?.toUpperCase() ?? '';
        return {
          text: '',
          reasoning: null,
          finishReason: reason.includes('MAX_TOKENS')
            ? 'length'
            : CONTENT_FILTER_FINISH_REASONS.has(reason) || error.blockReason
              ? 'content-filter'
              : 'other',
          usage: NO_USAGE,
        };
      }
    },
  };
}

export const HELPER_SETTINGS = {
  maxOutputTokens: HELPER_MAX_OUTPUT_TOKENS,
  maxRetries: 0,
} as const;
