import crypto from 'node:crypto';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { embed, embedMany, type LanguageModel } from 'ai';
import { z } from 'zod';
import {
  EMBEDDING_DIMENSION,
  EMBEDDING_MODEL_IDS,
  FREE_TIER_MODEL_IDS,
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  MODEL_IDS,
  REASONING_EFFORTS,
  TEMPERATURE_SUPPORT,
  getModelById,
  isExtraProvider,
  parseProviderModelId,
  isFreeTierModel,
  PROVIDER_PRESETS,
  toProviderModelId,
  resolveSupportedReasoningEffort,
  type LlmProvider,
  type ModelId,
  type ModelOption,
  type ReasoningEffort,
} from '@groundly/shared';
import {
  resolveProviderKey,
  type ResolvedKey,
  type SessionKeyOverrides,
} from './vault.js';
import {
  createExtraProviderModel,
  testExtraProviderKey,
} from './extra-providers.js';
import { UserFacingError } from '../lib/errors.js';

type ProviderOptionPrimitive = string | number | boolean;
type ProviderOptionNested = Record<string, ProviderOptionPrimitive>;
export type ProviderOptionsMap = Record<
  string,
  Record<string, ProviderOptionPrimitive | ProviderOptionNested>
>;

export interface ResolvedLanguageModel {
  model: LanguageModel;
  modelOption: ModelOption;
  keySource: ResolvedKey['source'];
  /**
   * Portable Vercel AI SDK v7 top-level `reasoning` level, clamped to what
   * the selected model actually supports.
   */
  reasoning: ReasoningEffort;
  /**
   * Deterministic low temperature when supported by the model at the active
   * reasoning level; undefined on models that disallow sampling parameters.
   */
  temperature: number | undefined;
  /**
   * Minimal provider-specific metadata (e.g. thought/reasoning summary visibility)
   * layered cleanly on top of AI SDK v7's portable `reasoning` parameter.
   */
  providerOptions: ProviderOptionsMap;
  /**
   * Sent in place of `reasoning` for providers whose reasoning Groundly does
   * not control, so the host's own default applies.
   */
  requestReasoning?: 'provider-default';
  /** Lower output cap for hosts that reject a large `max_tokens`. */
  maxOutputTokens?: number;
}

export interface EmbeddingBatchResult {
  embeddings: number[][];
  provider: LlmProvider;
  modelName: string;
}

export function findModelOption(modelId: string): ModelOption {
  return getModelById(modelId);
}

function resolveTemperature(
  modelOption: ModelOption,
  reasoning: ReasoningEffort
): number | undefined {
  if (modelOption.temperatureSupport === TEMPERATURE_SUPPORT.ALWAYS) {
    return 0.1;
  }
  if (
    modelOption.temperatureSupport === TEMPERATURE_SUPPORT.WHEN_NO_REASONING &&
    reasoning === REASONING_EFFORTS.OFF
  ) {
    return 0.1;
  }
  return undefined;
}

/**
 * `minimal` is not offered to users, but helper calls need it on Gemini.
 * `provider-default` leaves reasoning to hosts Groundly does not control.
 */
export type HelperReasoning = ReasoningEffort | 'minimal' | 'provider-default';

/**
 * Cheapest reasoning setting for short helper calls (routing, summaries,
 * claim checks). Gemini cannot turn thinking off, and any thinking eats into
 * a small output budget, so it gets `minimal`; the others accept `none`.
 */
export function getHelperReasoning(provider: LlmProvider): HelperReasoning {
  if (provider === LLM_PROVIDERS.GOOGLE) {
    return 'minimal';
  }
  if (isExtraProvider(provider) && !PROVIDER_PRESETS[provider].reasoningControl) {
    return 'provider-default';
  }
  return REASONING_EFFORTS.OFF;
}

function buildReasoningSummaryOptions(
  modelOption: ModelOption,
  reasoning: ReasoningEffort
): ProviderOptionsMap {
  if (!modelOption.supportsReasoning || reasoning === REASONING_EFFORTS.OFF) {
    return {};
  }

  if (modelOption.provider === LLM_PROVIDERS.GOOGLE) {
    // AI SDK v7 maps top-level `reasoning` -> `thinkingLevel` automatically
    // and merges `includeThoughts: true` so thought deltas stream to the UI.
    return {
      google: {
        thinkingConfig: {
          includeThoughts: true,
        },
      },
    };
  }

  if (modelOption.provider === LLM_PROVIDERS.OPENAI) {
    // AI SDK v7 maps top-level `reasoning` -> `reasoningEffort`; request auto summaries.
    return {
      openai: {
        reasoningSummary: 'auto',
      },
    };
  }

  // Anthropic Claude 5.5 handles adaptive thinking + reasoning visibility natively via top-level `reasoning`.
  return {};
}

/** The chosen model is not part of the free allowance. */
export class FreeTierModelError extends UserFacingError {
  constructor(model: ModelOption) {
    const freeModels = FREE_TIER_MODEL_IDS.map(
      (id) => getModelById(id).label
    ).join(' or ');
    super(
      `${model.label} needs your own API key. Add one in the API Key Vault, or use ${freeModels} for free.`,
      403
    );
    this.name = 'FreeTierModelError';
  }
}

export async function resolveLanguageModel(
  userId: string,
  modelId: string,
  reasoningEffort: ReasoningEffort,
  sessionOverrides?: SessionKeyOverrides
): Promise<ResolvedLanguageModel> {
  const modelOption = getModelById(modelId);
  const resolved = await resolveProviderKey(
    userId,
    modelOption.provider,
    sessionOverrides
  );

  if (!resolved) {
    const providerLabel = isExtraProvider(modelOption.provider)
      ? PROVIDER_PRESETS[modelOption.provider].label
      : modelOption.provider;
    throw new UserFacingError(
      `No API key configured for ${providerLabel}. Open API Key Vault to add your key (or switch to a model with an active key).`
    );
  }

  if (resolved.source === 'demo' && !isFreeTierModel(modelOption.id)) {
    throw new FreeTierModelError(modelOption);
  }

  const effectiveReasoning = resolveSupportedReasoningEffort(
    modelOption,
    reasoningEffort
  );

  const provider = modelOption.provider;
  if (isExtraProvider(provider)) {
    const parsed = parseProviderModelId(modelOption.id);
    if (!parsed) {
      throw new UserFacingError('That model id is not valid.', 400);
    }
    const preset = PROVIDER_PRESETS[provider];
    return {
      model: createExtraProviderModel(provider, parsed.model, resolved.apiKey),
      modelOption,
      keySource: resolved.source,
      reasoning: effectiveReasoning,
      temperature: undefined,
      providerOptions: {},
      ...(preset.reasoningControl ? {} : { requestReasoning: 'provider-default' as const }),
      maxOutputTokens: preset.maxOutputTokens,
    };
  }

  let model: LanguageModel;
  switch (provider) {
    case LLM_PROVIDERS.GOOGLE: {
      const google = createGoogleGenerativeAI({ apiKey: resolved.apiKey });
      model = google(modelOption.id);
      break;
    }
    case LLM_PROVIDERS.OPENAI: {
      const openai = createOpenAI({ apiKey: resolved.apiKey });
      model = openai(modelOption.id);
      break;
    }
    case LLM_PROVIDERS.ANTHROPIC: {
      const anthropic = createAnthropic({ apiKey: resolved.apiKey });
      model = anthropic(modelOption.id);
      break;
    }
  }

  return {
    model,
    modelOption,
    keySource: resolved.source,
    reasoning: effectiveReasoning,
    temperature: resolveTemperature(modelOption, effectiveReasoning),
    providerOptions: buildReasoningSummaryOptions(
      modelOption,
      effectiveReasoning
    ),
  };
}

const FAST_ROUTER_MODEL_BY_PROVIDER = {
  [LLM_PROVIDERS.GOOGLE]: MODEL_IDS.GOOGLE_GEMINI_3_5_LITE,
  [LLM_PROVIDERS.ANTHROPIC]: MODEL_IDS.ANTHROPIC_HAIKU,
  [LLM_PROVIDERS.OPENAI]: MODEL_IDS.OPENAI_LUNA,
} as const satisfies Record<string, ModelId>;

/**
 * The provider's cheap model for helper calls, on the same key as the answer.
 * Null for a provider with no known cheap model: the answer model is reused.
 */
export function getFastRouterModelId(provider: LlmProvider): ModelId | null {
  if (isExtraProvider(provider)) {
    const helper = PROVIDER_PRESETS[provider].helperModel;
    return helper ? toProviderModelId(provider, helper) : null;
  }
  return FAST_ROUTER_MODEL_BY_PROVIDER[provider];
}

export async function resolveFastRouterModel(
  userId: string,
  provider: LlmProvider,
  sessionOverrides?: SessionKeyOverrides,
  /** Used when the provider has no cheap helper model of its own. */
  answerModelId?: ModelId
): Promise<ResolvedLanguageModel> {
  const helperId = getFastRouterModelId(provider) ?? answerModelId;
  if (!helperId) {
    throw new UserFacingError('No model is available for this provider.');
  }
  return resolveLanguageModel(
    userId,
    helperId,
    REASONING_EFFORTS.OFF,
    sessionOverrides
  );
}

export interface ResolveEmbeddingOptions {
  strictPreferred?: boolean;
}

const MAX_EMBEDDING_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 400;
const RETRY_JITTER_MAX_MS = 250;

const retryableErrorShapeSchema = z
  .object({
    name: z.string().optional(),
    message: z.string().optional(),
    code: z.string().optional(),
    status: z.number().optional(),
    statusCode: z.number().optional(),
    cause: z
      .object({
        code: z.string().optional(),
        status: z.number().optional(),
        statusCode: z.number().optional(),
        message: z.string().optional(),
      })
      .optional(),
  })
  .passthrough();

const TRANSIENT_STATUS_CODES = new Set([429, 502, 503, 504]);
const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function isAbortError(error: Error | object | string | number | boolean | null | undefined): boolean {
  if (error instanceof Error && error.name === 'AbortError') {
    return true;
  }
  const parsed = retryableErrorShapeSchema.safeParse(error);
  return parsed.success && parsed.data.name === 'AbortError';
}

function isTransientEmbeddingError(
  error: Error | object | string | number | boolean | null | undefined
): boolean {
  if (isAbortError(error)) {
    return false;
  }

  const parsed = retryableErrorShapeSchema.safeParse(error);
  if (parsed.success) {
    const data = parsed.data;
    const status =
      data.statusCode ??
      data.status ??
      data.cause?.statusCode ??
      data.cause?.status;
    if (status !== undefined && TRANSIENT_STATUS_CODES.has(status)) {
      return true;
    }

    const code = data.code ?? data.cause?.code;
    if (code !== undefined && TRANSIENT_NETWORK_CODES.has(code)) {
      return true;
    }

    const combinedMessage = `${data.message ?? ''} ${data.cause?.message ?? ''}`;
    if (
      /\b(?:429|502|503|504)\b|rate[\s-]?limit|too many requests|temporarily unavailable|service unavailable|overloaded|fetch failed|socket hang up|econnreset|etimedout|eai_again|network\s+error/i.test(
        combinedMessage
      )
    ) {
      return true;
    }
  }

  if (error instanceof Error) {
    return /\b(?:429|502|503|504)\b|rate[\s-]?limit|too many requests|temporarily unavailable|service unavailable|overloaded|fetch failed|socket hang up|econnreset|etimedout|eai_again|network\s+error/i.test(
      error.message
    );
  }

  return false;
}

function sleepWithAbort(delayMs: number, abortSignal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) {
      reject(
        abortSignal.reason instanceof Error
          ? abortSignal.reason
          : new Error('Operation aborted')
      );
      return;
    }

    const onAbort = (): void => {
      clearTimeout(timer);
      reject(
        abortSignal?.reason instanceof Error
          ? abortSignal.reason
          : new Error('Operation aborted')
      );
    };

    const timer = setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);

    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function withEmbeddingRetry<T>(
  operation: () => Promise<T>,
  abortSignal?: AbortSignal
): Promise<T> {
  let attempt = 0;
  for (;;) {
    if (abortSignal?.aborted) {
      throw abortSignal.reason instanceof Error
        ? abortSignal.reason
        : new Error('Embedding request aborted');
    }

    try {
      return await operation();
    } catch (err) {
      const normalizedErr =
        err instanceof Error
          ? err
          : typeof err === 'object' && err !== null
            ? err
            : typeof err === 'string'
              ? err
              : null;

      if (
        attempt >= MAX_EMBEDDING_RETRIES ||
        abortSignal?.aborted ||
        !isTransientEmbeddingError(normalizedErr)
      ) {
        throw err;
      }

      const backoffMs =
        RETRY_BASE_DELAY_MS * Math.pow(2, attempt) +
        Math.floor(Math.random() * RETRY_JITTER_MAX_MS);
      attempt++;
      await sleepWithAbort(backoffMs, abortSignal);
    }
  }
}

export async function resolveEmbeddingProvider(
  userId: string,
  preferredProvider?: LlmProvider | null,
  sessionOverrides?: SessionKeyOverrides,
  options?: ResolveEmbeddingOptions
): Promise<{ provider: LlmProvider; apiKey: string; modelName: string }> {
  const isSupportedPreferred =
    preferredProvider === LLM_PROVIDERS.GOOGLE ||
    preferredProvider === LLM_PROVIDERS.OPENAI;

  if (options?.strictPreferred && isSupportedPreferred) {
    const resolved = await resolveProviderKey(
      userId,
      preferredProvider,
      sessionOverrides
    );
    if (resolved) {
      return {
        provider: preferredProvider,
        apiKey: resolved.apiKey,
        modelName:
          preferredProvider === LLM_PROVIDERS.GOOGLE
            ? EMBEDDING_MODEL_IDS.GOOGLE
            : EMBEDDING_MODEL_IDS.OPENAI,
      };
    }

    const providerLabel =
      preferredProvider === LLM_PROVIDERS.GOOGLE ? 'Google Gemini' : 'OpenAI';
    throw new UserFacingError(
      `Your workspace documents are indexed with ${providerLabel} embeddings. Add your ${providerLabel} API key or delete existing documents to switch embedding providers.`
    );
  }

  const candidates: LlmProvider[] = [];
  if (isSupportedPreferred) {
    candidates.push(preferredProvider);
  }
  if (!candidates.includes(LLM_PROVIDERS.GOOGLE)) {
    candidates.push(LLM_PROVIDERS.GOOGLE);
  }
  if (!candidates.includes(LLM_PROVIDERS.OPENAI)) {
    candidates.push(LLM_PROVIDERS.OPENAI);
  }

  for (const candidate of candidates) {
    const resolved = await resolveProviderKey(userId, candidate, sessionOverrides);
    if (resolved) {
      return {
        provider: candidate,
        apiKey: resolved.apiKey,
        modelName:
          candidate === LLM_PROVIDERS.GOOGLE
            ? EMBEDDING_MODEL_IDS.GOOGLE
            : EMBEDDING_MODEL_IDS.OPENAI,
      };
    }
  }

  throw new UserFacingError(
    `No embedding API key configured. Add a Google Gemini (free tier) or OpenAI key in the API Key Vault.`
  );
}

const EMBEDDING_BATCH_SIZE = 100;
const EMBEDDING_BATCH_CONCURRENCY = 4;

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }

  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex++;
      const item = items[currentIndex];
      if (item !== undefined) {
        results[currentIndex] = await worker(item, currentIndex);
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export async function generateEmbeddingsBatch(
  userId: string,
  texts: string[],
  preferredProvider?: LlmProvider | null,
  sessionOverrides?: SessionKeyOverrides,
  abortSignal?: AbortSignal
): Promise<EmbeddingBatchResult> {
  if (texts.length === 0) {
    return {
      embeddings: [],
      provider: LLM_PROVIDERS.GOOGLE,
      modelName: EMBEDDING_MODEL_IDS.GOOGLE,
    };
  }

  const resolved = await resolveEmbeddingProvider(
    userId,
    preferredProvider,
    sessionOverrides,
    { strictPreferred: Boolean(preferredProvider) }
  );

  const slices: string[][] = [];
  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
    slices.push(texts.slice(i, i + EMBEDDING_BATCH_SIZE));
  }

  const googleModel =
    resolved.provider === LLM_PROVIDERS.GOOGLE
      ? createGoogleGenerativeAI({ apiKey: resolved.apiKey }).embeddingModel(
          EMBEDDING_MODEL_IDS.GOOGLE
        )
      : null;
  const openaiModel =
    resolved.provider === LLM_PROVIDERS.OPENAI
      ? createOpenAI({ apiKey: resolved.apiKey }).embeddingModel(
          EMBEDDING_MODEL_IDS.OPENAI
        )
      : null;

  const batchEmbeddings = await mapWithConcurrency(
    slices,
    EMBEDDING_BATCH_CONCURRENCY,
    async (slice) => {
      if (googleModel) {
        const { embeddings } = await withEmbeddingRetry(
          () =>
            embedMany({
              model: googleModel,
              values: slice,
              ...(abortSignal ? { abortSignal } : {}),
              providerOptions: {
                google: {
                  outputDimensionality: EMBEDDING_DIMENSION,
                  taskType: 'RETRIEVAL_DOCUMENT',
                },
              },
            }),
          abortSignal
        );
        return embeddings;
      }

      if (!openaiModel) {
        throw new Error('Failed to initialize embedding provider model.');
      }

      const { embeddings } = await withEmbeddingRetry(
        () =>
          embedMany({
            model: openaiModel,
            values: slice,
            ...(abortSignal ? { abortSignal } : {}),
            providerOptions: {
              openai: {
                dimensions: EMBEDDING_DIMENSION,
              },
            },
          }),
        abortSignal
      );
      return embeddings;
    }
  );

  return {
    embeddings: batchEmbeddings.flat(),
    provider: resolved.provider,
    modelName: resolved.modelName,
  };
}

interface QueryEmbedding {
  embedding: number[];
  provider: LlmProvider;
  modelName: string;
}

const QUERY_EMBEDDING_CACHE_SIZE = 500;
const queryEmbeddingCache = new Map<string, number[]>();

function queryEmbeddingCacheKey(
  userId: string,
  modelName: string,
  query: string
): string {
  return crypto
    .createHash('sha256')
    .update(`${userId}\n${modelName}\n${query}`)
    .digest('hex');
}

/**
 * Embeds a search query. The vector depends only on the text and the
 * embedding model, so regenerating an answer or asking again with another
 * chat model reuses it. Entries are hashed and scoped to one user.
 */
export async function generateQueryEmbedding(
  userId: string,
  query: string,
  preferredProvider?: LlmProvider | null,
  sessionOverrides?: SessionKeyOverrides,
  abortSignal?: AbortSignal
): Promise<QueryEmbedding> {
  const resolved = await resolveEmbeddingProvider(
    userId,
    preferredProvider,
    sessionOverrides,
    { strictPreferred: Boolean(preferredProvider) }
  );
  const cacheKey = queryEmbeddingCacheKey(userId, resolved.modelName, query);
  const cached = queryEmbeddingCache.get(cacheKey);
  if (cached) {
    queryEmbeddingCache.delete(cacheKey);
    queryEmbeddingCache.set(cacheKey, cached);
    return {
      embedding: cached,
      provider: resolved.provider,
      modelName: resolved.modelName,
    };
  }

  const fresh = await requestQueryEmbedding(resolved, query, abortSignal);
  if (queryEmbeddingCache.size >= QUERY_EMBEDDING_CACHE_SIZE) {
    const oldest = queryEmbeddingCache.keys().next().value;
    if (oldest !== undefined) {
      queryEmbeddingCache.delete(oldest);
    }
  }
  queryEmbeddingCache.set(cacheKey, fresh.embedding);
  return fresh;
}

/**
 * Embeds several search queries in one provider call, with the same provider,
 * model and cache as `generateQueryEmbedding`, so vectors are comparable.
 */
export async function generateQueryEmbeddings(
  userId: string,
  queries: string[],
  preferredProvider?: LlmProvider | null,
  sessionOverrides?: SessionKeyOverrides,
  abortSignal?: AbortSignal
): Promise<{
  embeddings: number[][];
  provider: LlmProvider;
  modelName: string;
}> {
  const resolved = await resolveEmbeddingProvider(
    userId,
    preferredProvider,
    sessionOverrides,
    { strictPreferred: Boolean(preferredProvider) }
  );
  const keys = queries.map((q) =>
    queryEmbeddingCacheKey(userId, resolved.modelName, q)
  );
  const vectors: (number[] | undefined)[] = keys.map((k) =>
    queryEmbeddingCache.get(k)
  );
  const missing = queries.flatMap((q, i) => (vectors[i] ? [] : [i]));

  if (missing.length > 0) {
    const values = missing.map((i) => queries[i] ?? '');
    const { embeddings } = await withEmbeddingRetry(
      () =>
        resolved.provider === LLM_PROVIDERS.GOOGLE
          ? embedMany({
              model: createGoogleGenerativeAI({
                apiKey: resolved.apiKey,
              }).embeddingModel(EMBEDDING_MODEL_IDS.GOOGLE),
              values,
              ...(abortSignal ? { abortSignal } : {}),
              providerOptions: {
                google: {
                  outputDimensionality: EMBEDDING_DIMENSION,
                  taskType: 'RETRIEVAL_QUERY',
                },
              },
            })
          : embedMany({
              model: createOpenAI({
                apiKey: resolved.apiKey,
              }).embeddingModel(EMBEDDING_MODEL_IDS.OPENAI),
              values,
              ...(abortSignal ? { abortSignal } : {}),
              providerOptions: { openai: { dimensions: EMBEDDING_DIMENSION } },
            }),
      abortSignal
    );
    missing.forEach((queryIndex, n) => {
      const vector = embeddings[n];
      if (vector) {
        vectors[queryIndex] = vector;
        if (queryEmbeddingCache.size >= QUERY_EMBEDDING_CACHE_SIZE) {
          const oldest = queryEmbeddingCache.keys().next().value;
          if (oldest !== undefined) queryEmbeddingCache.delete(oldest);
        }
        queryEmbeddingCache.set(keys[queryIndex] ?? '', vector);
      }
    });
  }

  const complete = vectors.filter((v): v is number[] => v !== undefined);
  if (complete.length !== queries.length) {
    throw new Error('Query embedding batch returned too few vectors.');
  }
  return {
    embeddings: complete,
    provider: resolved.provider,
    modelName: resolved.modelName,
  };
}

async function requestQueryEmbedding(
  resolved: { provider: LlmProvider; apiKey: string; modelName: string },
  query: string,
  abortSignal?: AbortSignal
): Promise<QueryEmbedding> {

  if (resolved.provider === LLM_PROVIDERS.GOOGLE) {
    const google = createGoogleGenerativeAI({ apiKey: resolved.apiKey });
    const { embedding } = await withEmbeddingRetry(
      () =>
        embed({
          model: google.embeddingModel(EMBEDDING_MODEL_IDS.GOOGLE),
          value: query,
          ...(abortSignal ? { abortSignal } : {}),
          providerOptions: {
            google: {
              outputDimensionality: EMBEDDING_DIMENSION,
              taskType: 'RETRIEVAL_QUERY',
            },
          },
        }),
      abortSignal
    );
    return {
      embedding,
      provider: resolved.provider,
      modelName: resolved.modelName,
    };
  }

  const openai = createOpenAI({ apiKey: resolved.apiKey });
  const { embedding } = await withEmbeddingRetry(
    () =>
      embed({
        model: openai.embeddingModel(EMBEDDING_MODEL_IDS.OPENAI),
        value: query,
        ...(abortSignal ? { abortSignal } : {}),
        providerOptions: {
          openai: {
            dimensions: EMBEDDING_DIMENSION,
          },
        },
      }),
    abortSignal
  );

  return {
    embedding,
    provider: resolved.provider,
    modelName: resolved.modelName,
  };
}

export async function testProviderCredential(
  provider: string,
  apiKey: string
): Promise<{ isValid: boolean; message: string }> {
  try {
    if (provider === KEY_PROVIDERS.GOOGLE) {
      const res = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models',
        { headers: { 'x-goog-api-key': apiKey } }
      );
      if (!res.ok) {
        return { isValid: false, message: `Google API returned ${res.status}` };
      }
      return { isValid: true, message: 'Google Gemini key verified.' };
    }

    if (provider === KEY_PROVIDERS.OPENAI) {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        return { isValid: false, message: `OpenAI API returned ${res.status}` };
      }
      return { isValid: true, message: 'OpenAI key verified.' };
    }

    if (provider === KEY_PROVIDERS.ANTHROPIC) {
      const res = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
      });
      if (!res.ok) {
        return { isValid: false, message: `Anthropic API returned ${res.status}` };
      }
      return { isValid: true, message: 'Anthropic key verified.' };
    }

    if (provider === KEY_PROVIDERS.LLAMAPARSE) {
      const res = await fetch('https://api.cloud.llamaindex.ai/api/v1/projects', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        return { isValid: false, message: `LlamaCloud API returned ${res.status}` };
      }
      return { isValid: true, message: 'LlamaParse (LlamaCloud) key verified.' };
    }

    if (provider === KEY_PROVIDERS.DEEPGRAM) {
      const res = await fetch('https://api.deepgram.com/v1/projects', {
        headers: { Authorization: `Token ${apiKey}` },
      });
      if (!res.ok) {
        return { isValid: false, message: `Deepgram API returned ${res.status}` };
      }
      return { isValid: true, message: 'Deepgram STT key verified.' };
    }

    if (isExtraProvider(provider)) {
      return await testExtraProviderKey(provider, apiKey);
    }

    return { isValid: false, message: 'Unsupported provider.' };
  } catch (err) {
    console.warn(
      `[keys] ${provider} verification request failed:`,
      err instanceof Error ? err.message : 'unknown error'
    );
    return {
      isValid: false,
      message: 'Could not reach the provider to verify this key. Try again.',
    };
  }
}
