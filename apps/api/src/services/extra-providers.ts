import { createAlibaba } from '@ai-sdk/alibaba';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createMoonshotAI } from '@ai-sdk/moonshotai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { z } from 'zod';
import {
  EXTRA_LLM_PROVIDERS,
  MAX_PROVIDER_MODEL_CHARS,
  PROVIDER_ADAPTERS,
  PROVIDER_PRESETS,
  isNvidiaNonChatModel,
  toProviderModelId,
  type ExtraLlmProvider,
  type ProviderModelList,
} from '@groundly/shared';
import { env } from '../config/env.js';

/**
 * Model providers beyond Google, Anthropic and OpenAI. Every call goes
 * through an AI SDK provider package; this file only picks the package and
 * fills in the base URL and key from the preset in @groundly/shared.
 */

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Hosts disagree on `reasoning_effort` (some reject unknown values), so it is
 * not sent to providers without reasoning control; see the preset.
 */
const UNSUPPORTED_BODY_FIELD = 'reasoning_effort';

/** The provider's API address: the preset's, or the operator's self-hosted server. */
export function getProviderBaseUrl(provider: ExtraLlmProvider): string | null {
  const preset = PROVIDER_PRESETS[provider];
  if (provider === EXTRA_LLM_PROVIDERS.SELF_HOSTED) {
    const configured = env.SELF_HOSTED_LLM_BASE_URL.trim();
    return configured.length > 0 ? configured.replace(/\/+$/, '') : null;
  }
  return preset.baseURL;
}

/** Headers OpenRouter uses to name the app on its dashboard; harmless elsewhere. */
function attributionHeaders(provider: ExtraLlmProvider): Record<string, string> {
  if (provider !== EXTRA_LLM_PROVIDERS.OPENROUTER) {
    return {};
  }
  return { 'X-Title': 'Groundly' };
}

export function createExtraProviderModel(
  provider: ExtraLlmProvider,
  model: string,
  apiKey: string
): LanguageModel {
  const preset = PROVIDER_PRESETS[provider];
  const baseURL = getProviderBaseUrl(provider);
  if (!baseURL) {
    throw new Error(`${preset.label} has no address configured.`);
  }

  switch (preset.adapter) {
    case PROVIDER_ADAPTERS.DEEPSEEK:
      return createDeepSeek({ apiKey, baseURL })(model);
    case PROVIDER_ADAPTERS.MOONSHOT:
      return createMoonshotAI({ apiKey, baseURL })(model);
    case PROVIDER_ADAPTERS.ALIBABA:
      return createAlibaba({ apiKey, baseURL })(model);
    case PROVIDER_ADAPTERS.OPENAI_COMPATIBLE:
      return createOpenAICompatible({
        name: `groundly-${provider}`,
        baseURL,
        apiKey,
        headers: attributionHeaders(provider),
        // Usage is needed for the token ledger and the free allowance.
        includeUsage: true,
        supportsStructuredOutputs: preset.structuredOutputs,
        transformRequestBody: preset.reasoningControl
          ? undefined
          : (body) =>
              Object.fromEntries(
                Object.entries(body).filter(([field]) => field !== UNSUPPORTED_BODY_FIELD)
              ),
      })(model);
  }
}

const providerModelsResponseSchema = z.object({
  data: z.array(
    z
      .object({
        id: z.string().min(1).max(MAX_PROVIDER_MODEL_CHARS),
        name: z.string().optional(),
        // OpenRouter reports these; other hosts leave them out.
        context_length: z.number().int().positive().optional().nullable(),
        pricing: z
          .object({ prompt: z.string().optional(), completion: z.string().optional() })
          .optional(),
        // Some hosts list embedding or image models too.
        architecture: z
          .object({ output_modalities: z.array(z.string()).optional() })
          .optional(),
      })
      .passthrough()
  ),
});

/** Longest list returned to the browser; the picker filters it by text. */
const MAX_LISTED_MODELS = 500;

function isFreePricing(pricing: { prompt?: string; completion?: string } | undefined): boolean {
  return pricing?.prompt === '0' && pricing.completion === '0';
}

/**
 * Reads the provider's live model list, so every model it serves can be
 * picked without a change to Groundly.
 */
export async function listProviderModels(
  provider: ExtraLlmProvider,
  apiKey: string | null
): Promise<ProviderModelList> {
  const baseURL = getProviderBaseUrl(provider);
  if (!baseURL) {
    return { provider, models: [], error: 'This server has no address set for it.' };
  }
  try {
    const res = await fetch(`${baseURL}/models`, {
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...attributionHeaders(provider),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        provider,
        models: [],
        error: `${PROVIDER_PRESETS[provider].label} returned ${res.status} for its model list.`,
      };
    }
    const parsed = providerModelsResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return { provider, models: [], error: 'The model list was not in the expected format.' };
    }
    const models = parsed.data.data
      .filter((item) => {
        const outputs = item.architecture?.output_modalities;
        if (outputs && !outputs.includes('text')) {
          return false;
        }
        // Keep embeddings, safety classifiers, decision routers, and translation
        // endpoints out of the conversational document-chat selector.
        if (provider === EXTRA_LLM_PROVIDERS.NVIDIA && isNvidiaNonChatModel(item.id)) {
          return false;
        }
        return true;
      })
      .slice(0, MAX_LISTED_MODELS)
      .map((item) => ({
        id: toProviderModelId(provider, item.id),
        model: item.id,
        name: item.name && item.name !== item.id ? item.name : null,
        contextWindow: item.context_length ?? null,
        isFree: isFreePricing(item.pricing),
      }))
      .sort((a, b) => a.model.localeCompare(b.model));
    return { provider, models, error: null };
  } catch (err) {
    console.warn(
      `[providers] ${provider} model list failed:`,
      err instanceof Error ? err.name : 'unknown error'
    );
    return { provider, models: [], error: 'Could not reach the provider for its model list.' };
  }
}

/** Checks a key with the preset's check before it is saved. */
export async function testExtraProviderKey(
  provider: ExtraLlmProvider,
  apiKey: string
): Promise<{ isValid: boolean; message: string }> {
  const preset = PROVIDER_PRESETS[provider];
  const baseURL = getProviderBaseUrl(provider);
  if (!baseURL) {
    return { isValid: false, message: `${preset.label} is not set up on this server.` };
  }
  const check = preset.keyCheck;

  if (check.kind === 'get') {
    let res: Response;
    try {
      res = await fetch(`${baseURL}${check.path}`, {
        headers: { Authorization: `Bearer ${apiKey}`, ...attributionHeaders(provider) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return {
        isValid: false,
        message: isTimeout
          ? `${preset.label} took too long to respond. Please try again.`
          : `Could not reach ${preset.label} to verify this key.`,
      };
    }
    return mapKeyCheckStatus(preset.label, res.status);
  }

  const candidateModels = [check.model, ...(check.fallbackModels ?? [])];
  let lastResult: { isValid: boolean; message: string } = {
    isValid: false,
    message: `Could not reach ${preset.label} to verify this key.`,
  };

  for (const model of candidateModels) {
    let res: Response;
    try {
      res = await fetch(`${baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Hi' }],
          max_tokens: 1,
          ...(check.disableThinking
            ? { chat_template_kwargs: { enable_thinking: false } }
            : {}),
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      lastResult = {
        isValid: false,
        message: isTimeout
          ? `${preset.label} took too long to respond. Please try again.`
          : `Could not reach ${preset.label} to verify this key.`,
      };
      // Try next fallback model if this specific hosted endpoint timed out.
      continue;
    }

    // Auth failures apply to the key itself — fail fast without trying fallbacks.
    if (res.status === 401 || res.status === 403) {
      return mapKeyCheckStatus(preset.label, res.status);
    }

    // Success or rate limit proves the key is valid.
    if (res.ok || res.status === 429) {
      return { isValid: true, message: `${preset.label} key verified.` };
    }

    lastResult = mapKeyCheckStatus(preset.label, res.status);
    // If a specific hosted model is degraded/404/5xx, try the next fallback model.
  }

  return lastResult;
}

function mapKeyCheckStatus(
  providerLabel: string,
  status: number
): { isValid: boolean; message: string } {
  if (status === 401) {
    return { isValid: false, message: `${providerLabel} rejected this API key (401).` };
  }
  if (status === 403) {
    return {
      isValid: false,
      message: `${providerLabel} denied access for this key or account (403).`,
    };
  }
  if (status === 404) {
    return {
      isValid: false,
      message: `${providerLabel} reported the verification model as unavailable (404).`,
    };
  }
  if (status === 429 || (status >= 200 && status < 300)) {
    return { isValid: true, message: `${providerLabel} key verified.` };
  }
  return { isValid: false, message: `${providerLabel} returned ${status}.` };
}
