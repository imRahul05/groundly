import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { embed, embedMany, type LanguageModel } from 'ai';
import {
  EMBEDDING_DIMENSION,
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  MODEL_CATALOG,
  REASONING_EFFORTS,
  type LlmProvider,
  type ModelOption,
  type ReasoningEffort,
} from '@verilens/shared';
import {
  resolveProviderKey,
  type SessionKeyOverrides,
} from './vault.js';

export interface ResolvedLanguageModel {
  model: LanguageModel;
  modelOption: ModelOption;
  keySource: 'session' | 'vault' | 'demo';
  providerOptions: Record<string, Record<string, string | number | boolean | Record<string, string | number | boolean>>>;
}

export interface EmbeddingBatchResult {
  embeddings: number[][];
  provider: LlmProvider;
  modelName: string;
}

export function findModelOption(modelId: string): ModelOption {
  const found = MODEL_CATALOG.find((item) => item.id === modelId);
  if (found) {
    return found;
  }
  return MODEL_CATALOG[0]!;
}

function buildReasoningProviderOptions(
  modelOption: ModelOption,
  effort: ReasoningEffort
): ResolvedLanguageModel['providerOptions'] {
  if (!modelOption.supportsReasoning || effort === REASONING_EFFORTS.OFF) {
    if (modelOption.provider === LLM_PROVIDERS.GOOGLE) {
      return {
        google: {
          thinkingConfig: {
            thinkingBudget: 0,
            includeThoughts: false,
          },
        },
      };
    }
    return {};
  }

  if (modelOption.provider === LLM_PROVIDERS.GOOGLE) {
    const budgetMap: Record<Exclude<ReasoningEffort, 'off'>, number> = {
      low: 1024,
      medium: 4096,
      high: 8192,
    };
    return {
      google: {
        thinkingConfig: {
          thinkingBudget: budgetMap[effort],
          includeThoughts: true,
        },
      },
    };
  }

  if (modelOption.provider === LLM_PROVIDERS.OPENAI) {
    return {
      openai: {
        reasoningEffort: effort,
      },
    };
  }

  if (modelOption.provider === LLM_PROVIDERS.ANTHROPIC) {
    const budgetMap: Record<Exclude<ReasoningEffort, 'off'>, number> = {
      low: 1024,
      medium: 4096,
      high: 8192,
    };
    return {
      anthropic: {
        thinking: {
          type: 'enabled',
          budgetTokens: budgetMap[effort],
        },
      },
    };
  }

  return {};
}

export async function resolveLanguageModel(
  userId: string,
  modelId: string,
  reasoningEffort: ReasoningEffort,
  sessionOverrides?: SessionKeyOverrides
): Promise<ResolvedLanguageModel> {
  const modelOption = findModelOption(modelId);
  const resolved = await resolveProviderKey(
    userId,
    modelOption.provider,
    sessionOverrides
  );

  if (!resolved) {
    throw new Error(
      `No API key configured for ${modelOption.provider}. Open API Key Vault to add your key (or switch to a model with an active key).`
    );
  }

  let model: LanguageModel;
  switch (modelOption.provider) {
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
    providerOptions: buildReasoningProviderOptions(modelOption, reasoningEffort),
  };
}

export async function resolveEmbeddingProvider(
  userId: string,
  preferredProvider?: LlmProvider | null,
  sessionOverrides?: SessionKeyOverrides
): Promise<{ provider: LlmProvider; apiKey: string; modelName: string }> {
  const candidates: LlmProvider[] = [];
  if (
    preferredProvider === LLM_PROVIDERS.GOOGLE ||
    preferredProvider === LLM_PROVIDERS.OPENAI
  ) {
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
            ? 'gemini-embedding-001'
            : 'text-embedding-3-small',
      };
    }
  }

  throw new Error(
    `No embedding API key configured. Add a Google Gemini (free tier) or OpenAI key in the API Key Vault.`
  );
}

export async function generateEmbeddingsBatch(
  userId: string,
  texts: string[],
  preferredProvider?: LlmProvider | null,
  sessionOverrides?: SessionKeyOverrides
): Promise<EmbeddingBatchResult> {
  if (texts.length === 0) {
    return {
      embeddings: [],
      provider: LLM_PROVIDERS.GOOGLE,
      modelName: 'gemini-embedding-001',
    };
  }

  const resolved = await resolveEmbeddingProvider(
    userId,
    preferredProvider,
    sessionOverrides
  );

  const batchSize = 50;
  const allEmbeddings: number[][] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const slice = texts.slice(i, i + batchSize);
    if (resolved.provider === LLM_PROVIDERS.GOOGLE) {
      const google = createGoogleGenerativeAI({ apiKey: resolved.apiKey });
      const { embeddings } = await embedMany({
        model: google.textEmbeddingModel('gemini-embedding-001'),
        values: slice,
        providerOptions: {
          google: {
            outputDimensionality: EMBEDDING_DIMENSION,
            taskType: 'RETRIEVAL_DOCUMENT',
          },
        },
      });
      allEmbeddings.push(...embeddings);
    } else {
      const openai = createOpenAI({ apiKey: resolved.apiKey });
      const { embeddings } = await embedMany({
        model: openai.textEmbeddingModel('text-embedding-3-small'),
        values: slice,
        providerOptions: {
          openai: {
            dimensions: EMBEDDING_DIMENSION,
          },
        },
      });
      allEmbeddings.push(...embeddings);
    }
  }

  return {
    embeddings: allEmbeddings,
    provider: resolved.provider,
    modelName: resolved.modelName,
  };
}

export async function generateQueryEmbedding(
  userId: string,
  query: string,
  preferredProvider?: LlmProvider | null,
  sessionOverrides?: SessionKeyOverrides
): Promise<{ embedding: number[]; provider: LlmProvider; modelName: string }> {
  const resolved = await resolveEmbeddingProvider(
    userId,
    preferredProvider,
    sessionOverrides
  );

  if (resolved.provider === LLM_PROVIDERS.GOOGLE) {
    const google = createGoogleGenerativeAI({ apiKey: resolved.apiKey });
    const { embedding } = await embed({
      model: google.textEmbeddingModel('gemini-embedding-001'),
      value: query,
      providerOptions: {
        google: {
          outputDimensionality: EMBEDDING_DIMENSION,
          taskType: 'RETRIEVAL_QUERY',
        },
      },
    });
    return {
      embedding,
      provider: resolved.provider,
      modelName: resolved.modelName,
    };
  }

  const openai = createOpenAI({ apiKey: resolved.apiKey });
  const { embedding } = await embed({
    model: openai.textEmbeddingModel('text-embedding-3-small'),
    value: query,
    providerOptions: {
      openai: {
        dimensions: EMBEDDING_DIMENSION,
      },
    },
  });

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
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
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

    return { isValid: false, message: 'Unsupported provider.' };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error';
    return { isValid: false, message: `Verification failed: ${message}` };
  }
}
