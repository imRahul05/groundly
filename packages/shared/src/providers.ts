import {
  EXTRA_LLM_PROVIDERS,
  type ExtraLlmProvider,
} from './constants.js';

/**
 * Presets for every model provider beyond Google, Anthropic and OpenAI.
 *
 * Groundly writes no client of its own for these. Each preset names the AI SDK
 * package that talks to the provider (`adapter`) and the few facts Groundly
 * needs around it: where to get a key, how to check one, and a short list of
 * featured models. Any other model the provider serves can be picked by its id,
 * and the full list is read live from the provider's `/models` endpoint, so
 * new models need no change here.
 */

/** The AI SDK package that serves a provider. */
export const PROVIDER_ADAPTERS = {
  /** `@ai-sdk/openai-compatible`: any Chat Completions API. */
  OPENAI_COMPATIBLE: 'openai-compatible',
  /** `@ai-sdk/deepseek`: handles DeepSeek's thinking switch and cache usage. */
  DEEPSEEK: 'deepseek',
  /** `@ai-sdk/moonshotai`: handles Kimi's fixed sampling and thinking modes. */
  MOONSHOT: 'moonshotai',
  /** `@ai-sdk/alibaba`: Qwen on Alibaba Cloud Model Studio. */
  ALIBABA: 'alibaba',
} as const;

export type ProviderAdapter =
  (typeof PROVIDER_ADAPTERS)[keyof typeof PROVIDER_ADAPTERS];

export const PROVIDER_CATEGORIES = {
  /** Open-weight and other model labs and hosts, one key each. */
  DIRECT: 'direct',
  /** One key for models from many labs. */
  GATEWAY: 'gateway',
  /** An OpenAI-compatible server the operator runs (Ollama, vLLM, LiteLLM). */
  SELF_HOSTED: 'self-hosted',
} as const;

export type ProviderCategory =
  (typeof PROVIDER_CATEGORIES)[keyof typeof PROVIDER_CATEGORIES];

/** How a key is checked before it is saved. */
export type KeyCheck =
  /** `GET {baseURL}{path}` with the key must succeed. */
  | { kind: 'get'; path: string }
  /**
   * A one-token chat call. Used where `/models` answers without a key, so a
   * plain list request would accept any key. Optional `fallbackModels` guard
   * against a single hosted function being temporarily degraded or slow.
   */
  | {
      kind: 'chat';
      model: string;
      fallbackModels?: readonly string[];
      disableThinking?: boolean;
    };

export const MODEL_PRICING_CATEGORIES = {
  NVIDIA_FREE_ENDPOINT: 'nvidia-free-endpoint',
  NVIDIA_PAID_ENDPOINT: 'nvidia-paid-endpoint',
  SELF_HOSTED: 'self-hosted',
  STANDARD: 'standard',
} as const;

export type ModelPricingCategory =
  (typeof MODEL_PRICING_CATEGORIES)[keyof typeof MODEL_PRICING_CATEGORIES];

export const MODEL_AVAILABILITY_STATUSES = {
  AVAILABLE: 'available',
  LIMITED: 'limited',
  UNAVAILABLE: 'unavailable',
} as const;

export type ModelAvailabilityStatus =
  (typeof MODEL_AVAILABILITY_STATUSES)[keyof typeof MODEL_AVAILABILITY_STATUSES];

export const MODEL_MODALITIES = {
  TEXT: 'text',
  IMAGE: 'image',
  VIDEO: 'video',
  AUDIO: 'audio',
} as const;

export type ModelModality =
  (typeof MODEL_MODALITIES)[keyof typeof MODEL_MODALITIES];

export const SPECIALISED_MODEL_CATEGORIES = {
  CHAT: 'chat',
  DECISION: 'decision',
  EMBEDDING: 'embedding',
  RERANKING: 'reranking',
  SAFETY: 'safety',
  TRANSLATION: 'translation',
  VISION_DOMAIN: 'vision-domain',
} as const;

export type SpecialisedModelCategory =
  (typeof SPECIALISED_MODEL_CATEGORIES)[keyof typeof SPECIALISED_MODEL_CATEGORIES];

export interface FeaturedModel {
  /** The provider's own model id, as sent in the API call. */
  model: string;
  label: string;
  description: string;
  contextWindow?: number;
  tier?: 'fast' | 'balanced' | 'flagship';
  availabilityStatus?: ModelAvailabilityStatus;
  pricingCategory?: ModelPricingCategory;
  requiresByok?: boolean;
  inputModalities?: readonly ModelModality[];
  outputModalities?: readonly ModelModality[];
  isReasoningCapable?: boolean;
  supportsToolCalling?: boolean;
  supportsStructuredOutput?: boolean;
  supportsStreaming?: boolean;
  specialisedCategory?: SpecialisedModelCategory;
  /** ISO date (YYYY-MM-DD) when this endpoint was last verified live. */
  lastVerifiedAt?: string;
}

export interface SpecialisedModelEntry {
  model: string;
  label: string;
  category: SpecialisedModelCategory;
  pricingCategory: ModelPricingCategory;
  note: string;
  lastVerifiedAt: string;
}

/**
 * Verified NVIDIA-owned specialised endpoints on integrate.api.nvidia.com/v1/models
 * that are intentionally kept out of the normal conversational chat selector.
 */
export const NVIDIA_SPECIALISED_MODELS: readonly SpecialisedModelEntry[] = [
  {
    model: 'nvidia/nemotron-3.5-decision-8b',
    label: 'Nemotron 3.5 Decision 8B',
    category: SPECIALISED_MODEL_CATEGORIES.DECISION,
    pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
    note: 'Structured classification, routing, and scoring — not a general chat model.',
    lastVerifiedAt: '2026-12-20',
  },
  {
    model: 'nvidia/nemotron-3.5-embed-1b',
    label: 'Nemotron 3.5 Embed 1B',
    category: SPECIALISED_MODEL_CATEGORIES.EMBEDDING,
    pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
    note: 'Text embedding model (Groundly uses a fixed 1536-dim pgvector index).',
    lastVerifiedAt: '2026-12-20',
  },
  {
    model: 'nvidia/nemotron-3.5-embed-8b',
    label: 'Nemotron 3.5 Embed 8B',
    category: SPECIALISED_MODEL_CATEGORIES.EMBEDDING,
    pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
    note: 'Text embedding model (Groundly uses a fixed 1536-dim pgvector index).',
    lastVerifiedAt: '2026-12-20',
  },
  {
    model: 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
    label: 'Nemotron Safety Guard 8B v3',
    category: SPECIALISED_MODEL_CATEGORIES.SAFETY,
    pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
    note: 'Content safety and moderation classifier.',
    lastVerifiedAt: '2026-12-20',
  },
  {
    model: 'nvidia/llama-3.1-nemoguard-8b-topic-control',
    label: 'NemoGuard Topic Control 8B',
    category: SPECIALISED_MODEL_CATEGORIES.SAFETY,
    pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
    note: 'Topic boundary guardrail model.',
    lastVerifiedAt: '2026-12-20',
  },
  {
    model: 'nvidia/riva-translate-4b-instruct-v2',
    label: 'Riva Translate 4B v2',
    category: SPECIALISED_MODEL_CATEGORIES.TRANSLATION,
    pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
    note: 'Dedicated translation endpoint.',
    lastVerifiedAt: '2026-12-20',
  },
] as const;

const NVIDIA_NON_CHAT_PATTERNS: readonly RegExp[] = [
  /embed/i,
  /nvclip/i,
  /rerank/i,
  /safety-guard/i,
  /nemoguard/i,
  /riva-translate/i,
  /video-detector/i,
  /ising-calibration/i,
  /gliner\d*-pii/i,
  /nemotron-3\.5-decision/i,
  /pplx-decider/i,
  /cosmos-reason/i,
];

/**
 * True for NVIDIA-hosted endpoints that are embeddings, safety classifiers,
 * decision routers, translation, or vision-only models rather than general
 * document chat models.
 */
export function isNvidiaNonChatModel(modelId: string): boolean {
  return NVIDIA_NON_CHAT_PATTERNS.some((pattern) => pattern.test(modelId));
}

export interface ProviderPreset {
  id: ExtraLlmProvider;
  label: string;
  /** One line under the name in the model picker. */
  tagline: string;
  /** One line under the name in the API key list. */
  role: string;
  category: ProviderCategory;
  adapter: ProviderAdapter;
  /**
   * Chat Completions base URL. Null for the self-hosted server, whose address
   * comes from the API's `SELF_HOSTED_LLM_BASE_URL` setting.
   */
  baseURL: string | null;
  /** Where people create a key. */
  keyUrl: string | null;
  keyCheck: KeyCheck;
  /** Two letters for the logo tile. */
  monogram: string;
  /** Used when neither the preset nor the provider's list gives one. */
  defaultContextWindow: number;
  /**
   * Cap on generated tokens. Hosts reject a `max_tokens` above the model's own
   * limit, and that limit differs per model, so this stays modest.
   */
  maxOutputTokens: number;
  /**
   * Whether Groundly's reasoning picker applies. Off for Chat Completions hosts:
   * they disagree on `reasoning_effort`, so it is never sent to them, and a
   * model that thinks still streams its reasoning.
   */
  reasoningControl: boolean;
  /** Whether the host enforces a JSON schema (used by the small helper calls). */
  structuredOutputs: boolean;
  /** Cheap model on the same key for routing and claim checks. Null: reuse the chat model. */
  helperModel: string | null;
  featuredModels: readonly FeaturedModel[];
  /** Shown under the key form, for providers with a free tier. */
  freeNote?: string;
  /** The self-hosted server may need no key at all. */
  keyOptional?: boolean;
}

const K = 1_000;

export const PROVIDER_PRESETS: Record<ExtraLlmProvider, ProviderPreset> = {
  [EXTRA_LLM_PROVIDERS.NVIDIA]: {
    id: EXTRA_LLM_PROVIDERS.NVIDIA,
    label: 'NVIDIA',
    tagline: 'Nemotron & NVIDIA Build endpoints',
    role: 'Nemotron Free Endpoints & open models on build.nvidia.com (BYOK)',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://integrate.api.nvidia.com/v1',
    keyUrl: 'https://build.nvidia.com',
    // NVIDIA's model list is public, so only a real call proves the key.
    // Use Lightning (verified ~0.4s with thinking disabled) and fall back to
    // Super VL if a single hosted function is temporarily degraded or slow.
    keyCheck: {
      kind: 'chat',
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      fallbackModels: ['nvidia/nemotron-3.5-super-vl-120b-a12b'],
      disableThinking: true,
    },
    monogram: 'NV',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 16 * K,
    reasoningControl: false,
    structuredOutputs: true,
    helperModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    featuredModels: [
      {
        model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        label: 'Nemotron 3.5 Super VL',
        description: '120B multimodal reasoning model for complex long documents',
        contextWindow: 1_000 * K,
        tier: 'balanced',
        availabilityStatus: MODEL_AVAILABILITY_STATUSES.AVAILABLE,
        pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
        requiresByok: true,
        inputModalities: [
          MODEL_MODALITIES.TEXT,
          MODEL_MODALITIES.IMAGE,
          MODEL_MODALITIES.VIDEO,
        ],
        outputModalities: [MODEL_MODALITIES.TEXT],
        isReasoningCapable: true,
        supportsToolCalling: true,
        supportsStructuredOutput: true,
        supportsStreaming: true,
        specialisedCategory: SPECIALISED_MODEL_CATEGORIES.CHAT,
        lastVerifiedAt: '2026-12-21',
      },
      {
        model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        label: 'Nemotron 3.5 Lightning',
        description: 'Efficient 30B MoE model for fast document reasoning',
        contextWindow: 1_000 * K,
        tier: 'fast',
        availabilityStatus: MODEL_AVAILABILITY_STATUSES.AVAILABLE,
        pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
        requiresByok: true,
        inputModalities: [MODEL_MODALITIES.TEXT],
        outputModalities: [MODEL_MODALITIES.TEXT],
        isReasoningCapable: true,
        supportsToolCalling: true,
        supportsStructuredOutput: true,
        supportsStreaming: true,
        specialisedCategory: SPECIALISED_MODEL_CATEGORIES.CHAT,
        lastVerifiedAt: '2026-12-21',
      },
      {
        model: 'nvidia/nemotron-3.5-bolt-e4b',
        label: 'Nemotron 3.5 Bolt',
        description: 'Compact reasoning model (hosted endpoint may respond slowly)',
        contextWindow: 64 * K,
        tier: 'fast',
        availabilityStatus: MODEL_AVAILABILITY_STATUSES.LIMITED,
        pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
        requiresByok: true,
        inputModalities: [MODEL_MODALITIES.TEXT],
        outputModalities: [MODEL_MODALITIES.TEXT],
        isReasoningCapable: true,
        supportsToolCalling: true,
        supportsStructuredOutput: true,
        supportsStreaming: true,
        specialisedCategory: SPECIALISED_MODEL_CATEGORIES.CHAT,
        lastVerifiedAt: '2026-12-21',
      },
      {
        model: 'nvidia/nemotron-3-ultra-550b-a55b',
        label: 'Nemotron 3 Ultra',
        description: '550B flagship reasoning model (hosted availability varies)',
        contextWindow: 1_000 * K,
        tier: 'flagship',
        availabilityStatus: MODEL_AVAILABILITY_STATUSES.LIMITED,
        pricingCategory: MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT,
        requiresByok: true,
        inputModalities: [MODEL_MODALITIES.TEXT],
        outputModalities: [MODEL_MODALITIES.TEXT],
        isReasoningCapable: true,
        supportsToolCalling: true,
        supportsStructuredOutput: true,
        supportsStreaming: true,
        specialisedCategory: SPECIALISED_MODEL_CATEGORIES.CHAT,
        lastVerifiedAt: '2026-12-21',
      },
    ],
    freeNote:
      'NVIDIA Free Endpoints on build.nvidia.com require your own API key (BYOK), are for developer evaluation under NVIDIA Trial Terms (subject to NVIDIA rate & account limits), and receive document passages when selected.',
  },
  [EXTRA_LLM_PROVIDERS.DEEPSEEK]: {
    id: EXTRA_LLM_PROVIDERS.DEEPSEEK,
    label: 'DeepSeek',
    tagline: 'DeepSeek V4',
    role: 'DeepSeek V4 Flash and Pro',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.DEEPSEEK,
    baseURL: 'https://api.deepseek.com',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'DS',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 32 * K,
    reasoningControl: true,
    structuredOutputs: false,
    helperModel: 'deepseek-v4-flash',
    featuredModels: [
      {
        model: 'deepseek-v4-flash',
        label: 'DeepSeek V4 Flash',
        description: 'Fast and low cost, thinks when asked',
        tier: 'fast',
      },
      {
        model: 'deepseek-v4-pro',
        label: 'DeepSeek V4 Pro',
        description: 'Deeper reasoning for dense documents',
        tier: 'flagship',
      },
    ],
  },
  [EXTRA_LLM_PROVIDERS.MOONSHOT]: {
    id: EXTRA_LLM_PROVIDERS.MOONSHOT,
    label: 'Moonshot Kimi',
    tagline: 'Kimi K3 and K2',
    role: 'Kimi models from Moonshot AI',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.MOONSHOT,
    baseURL: 'https://api.moonshot.ai/v1',
    keyUrl: 'https://platform.moonshot.ai/console/api-keys',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'Ki',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 32 * K,
    reasoningControl: true,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [
      {
        model: 'kimi-k3',
        label: 'Kimi K3',
        description: 'Always-on reasoning, long context',
        tier: 'balanced',
      },
      {
        model: 'kimi-k3.1-pro',
        label: 'Kimi K3.1 Pro',
        description: 'Strongest Kimi for careful analysis',
        tier: 'flagship',
      },
      {
        model: 'kimi-k2.6',
        label: 'Kimi K2.6',
        description: 'Earlier Kimi with optional thinking',
        tier: 'fast',
      },
    ],
  },
  [EXTRA_LLM_PROVIDERS.QWEN]: {
    id: EXTRA_LLM_PROVIDERS.QWEN,
    label: 'Alibaba Qwen',
    tagline: 'Qwen on Model Studio',
    role: 'Qwen models on Alibaba Cloud Model Studio',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.ALIBABA,
    baseURL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    keyUrl: 'https://modelstudio.console.alibabacloud.com',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'Qw',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 16 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: 'qwen-flash',
    featuredModels: [
      {
        model: 'qwen-flash',
        label: 'Qwen Flash',
        description: 'Fast, low-cost Qwen',
        tier: 'fast',
      },
      {
        model: 'qwen-plus',
        label: 'Qwen Plus',
        description: 'Balanced Qwen for everyday questions',
        tier: 'balanced',
      },
      {
        model: 'qwen4-max',
        label: 'Qwen 4 Max',
        description: 'Most capable Qwen',
        tier: 'flagship',
      },
    ],
  },
  [EXTRA_LLM_PROVIDERS.ZAI]: {
    id: EXTRA_LLM_PROVIDERS.ZAI,
    label: 'Z.ai GLM',
    tagline: 'GLM models',
    role: 'GLM models from Z.ai (Zhipu)',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://api.z.ai/api/paas/v4',
    keyUrl: 'https://z.ai/manage-apikey/apikey-list',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'Z',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 16 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [
      {
        model: 'glm-5.3',
        label: 'GLM 5.3',
        description: 'Z.ai flagship open model',
        tier: 'flagship',
      },
    ],
  },
  [EXTRA_LLM_PROVIDERS.GROQ]: {
    id: EXTRA_LLM_PROVIDERS.GROQ,
    label: 'Groq',
    tagline: 'Very fast open models',
    role: 'Open models served at high speed',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'Gq',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 8 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [],
    freeNote: 'Groq has a free plan with daily request limits.',
  },
  [EXTRA_LLM_PROVIDERS.TOGETHER]: {
    id: EXTRA_LLM_PROVIDERS.TOGETHER,
    label: 'Together AI',
    tagline: 'Hosted open models',
    role: 'Llama, Qwen, DeepSeek and other open models',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://api.together.xyz/v1',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'To',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 8 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [],
  },
  [EXTRA_LLM_PROVIDERS.FIREWORKS]: {
    id: EXTRA_LLM_PROVIDERS.FIREWORKS,
    label: 'Fireworks AI',
    tagline: 'Hosted open models',
    role: 'Open models on Fireworks',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://api.fireworks.ai/inference/v1',
    keyUrl: 'https://fireworks.ai/account/api-keys',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'Fw',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 8 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [],
  },
  [EXTRA_LLM_PROVIDERS.MISTRAL]: {
    id: EXTRA_LLM_PROVIDERS.MISTRAL,
    label: 'Mistral',
    tagline: 'Mistral models',
    role: 'Mistral and open Mistral models',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'Mi',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 8 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [],
  },
  [EXTRA_LLM_PROVIDERS.XAI]: {
    id: EXTRA_LLM_PROVIDERS.XAI,
    label: 'xAI',
    tagline: 'Grok models',
    role: 'Grok models',
    category: PROVIDER_CATEGORIES.DIRECT,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai',
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'xA',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 16 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [],
  },
  [EXTRA_LLM_PROVIDERS.OPENROUTER]: {
    id: EXTRA_LLM_PROVIDERS.OPENROUTER,
    label: 'OpenRouter',
    tagline: 'Hundreds of models, one key',
    role: 'One key for models from many labs, including free ones',
    category: PROVIDER_CATEGORIES.GATEWAY,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    // OpenRouter's model list is public; this endpoint needs the key.
    keyCheck: { kind: 'get', path: '/key' },
    monogram: 'OR',
    defaultContextWindow: 128 * K,
    maxOutputTokens: 16 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [
      {
        model: 'nvidia/nemotron-3-super-120b-a12b:free',
        label: 'Nemotron 3 Super (free)',
        description: 'Free on OpenRouter, with daily limits',
        tier: 'balanced',
      },
      {
        model: 'openrouter/auto',
        label: 'Auto router',
        description: 'OpenRouter picks a model for each question',
        tier: 'balanced',
      },
    ],
    freeNote:
      'Models whose id ends in ":free" cost nothing on OpenRouter, within daily limits.',
  },
  [EXTRA_LLM_PROVIDERS.SELF_HOSTED]: {
    id: EXTRA_LLM_PROVIDERS.SELF_HOSTED,
    label: 'Self-hosted',
    tagline: 'Ollama, vLLM, LM Studio, LiteLLM',
    role: 'Your own OpenAI-compatible server',
    category: PROVIDER_CATEGORIES.SELF_HOSTED,
    adapter: PROVIDER_ADAPTERS.OPENAI_COMPATIBLE,
    baseURL: null,
    keyUrl: null,
    keyCheck: { kind: 'get', path: '/models' },
    monogram: 'SH',
    defaultContextWindow: 32 * K,
    maxOutputTokens: 8 * K,
    reasoningControl: false,
    structuredOutputs: false,
    helperModel: null,
    featuredModels: [],
    keyOptional: true,
  },
};

export const EXTRA_PROVIDER_IDS = Object.values(
  EXTRA_LLM_PROVIDERS
) as readonly ExtraLlmProvider[];

export function isExtraProvider(value: string): value is ExtraLlmProvider {
  return (EXTRA_PROVIDER_IDS as readonly string[]).includes(value);
}

export function getProviderPreset(provider: ExtraLlmProvider): ProviderPreset {
  return PROVIDER_PRESETS[provider];
}

/**
 * Model ids for these providers are `provider:model`, such as
 * `nvidia:nvidia/nemotron-3-super-120b-a12b`. Built-in ids never contain a
 * colon, and provider model ids may contain `/` and further colons.
 */
export type ProviderModelId = `${ExtraLlmProvider}:${string}`;

export const PROVIDER_MODEL_SEPARATOR = ':';

/** Longest model id accepted from a person or a provider list. */
export const MAX_PROVIDER_MODEL_CHARS = 200;

const PROVIDER_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/:@+]*$/;

export function toProviderModelId(
  provider: ExtraLlmProvider,
  model: string
): ProviderModelId {
  return `${provider}${PROVIDER_MODEL_SEPARATOR}${model}`;
}

export function parseProviderModelId(
  modelId: string
): { provider: ExtraLlmProvider; model: string } | null {
  const at = modelId.indexOf(PROVIDER_MODEL_SEPARATOR);
  if (at <= 0) {
    return null;
  }
  const provider = modelId.slice(0, at);
  const model = modelId.slice(at + 1).trim();
  if (
    !isExtraProvider(provider) ||
    model.length === 0 ||
    model.length > MAX_PROVIDER_MODEL_CHARS ||
    !PROVIDER_MODEL_PATTERN.test(model)
  ) {
    return null;
  }
  return { provider, model };
}

/** Readable name for a model id with no featured entry: its last path part. */
export function humanizeProviderModel(model: string): string {
  const last = model.split('/').pop() ?? model;
  return last.length > 0 ? last : model;
}
