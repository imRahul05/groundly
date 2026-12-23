import { LLM_PROVIDERS, type LlmProvider } from './constants.js';
import {
  EXTRA_PROVIDER_IDS,
  MODEL_MODALITIES,
  PROVIDER_PRESETS,
  humanizeProviderModel,
  parseProviderModelId,
  toProviderModelId,
  type ModelAvailabilityStatus,
  type ModelModality,
  type ModelPricingCategory,
  type ProviderCategory,
  type ProviderModelId,
  type SpecialisedModelCategory,
} from './providers.js';

/**
 * Single source of truth for every AI model ID used across Groundly
 * (frontend selector, backend Vercel AI SDK v7 providers, embeddings, and STT).
 * Never hardcode model strings outside this file.
 */
export const MODEL_IDS = {
  // Google Gemini (2026)
  GOOGLE_CARBON: 'gemini-4-carbon',
  GOOGLE_NEON: 'gemini-4-neon',
  GOOGLE_HYDROGEN: 'gemini-4-hydrogen',
  GOOGLE_GEMINI_3_5_LITE: 'gemini-3.5-flash-lite',

  // Anthropic Claude (2026)
  ANTHROPIC_HAIKU: 'claude-haiku-5-5',
  ANTHROPIC_SONNET: 'claude-sonnet-5-5',
  ANTHROPIC_OPUS: 'claude-opus-5-5',

  // OpenAI GPT-6 (2026)
  OPENAI_LUNA: 'gpt-6-luna',
  OPENAI_TERRA: 'gpt-6.1-terra',
  OPENAI_SOL: 'gpt-6.2-sol',
} as const;

/** Models in the built-in catalog below. */
export type CatalogModelId = (typeof MODEL_IDS)[keyof typeof MODEL_IDS];

/**
 * Any model Groundly can run: a catalog model, or `provider:model` for the
 * providers in `providers.ts`.
 */
export type ModelId = CatalogModelId | ProviderModelId;

export const EMBEDDING_MODEL_IDS = {
  GOOGLE: 'gemini-embedding-001',
  OPENAI: 'text-embedding-3-small',
} as const;

export type EmbeddingModelId =
  (typeof EMBEDDING_MODEL_IDS)[keyof typeof EMBEDDING_MODEL_IDS];

export const STT_MODEL_IDS = {
  DEEPGRAM: 'nova-3',
} as const;

export type SttModelId = (typeof STT_MODEL_IDS)[keyof typeof STT_MODEL_IDS];

/**
 * Aligned directly with Vercel AI SDK v7's portable top-level `reasoning` parameter.
 * Each provider adapter maps these levels to native thinkingLevel / adaptive effort / reasoningEffort.
 */
export const REASONING_EFFORTS = {
  OFF: 'none',
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  MAX: 'max',
} as const;

export type ReasoningEffort =
  (typeof REASONING_EFFORTS)[keyof typeof REASONING_EFFORTS];

export const MODEL_TIERS = {
  FAST: 'fast',
  BALANCED: 'balanced',
  FLAGSHIP: 'flagship',
} as const;

export type ModelTier = (typeof MODEL_TIERS)[keyof typeof MODEL_TIERS];

export const TEMPERATURE_SUPPORT = {
  ALWAYS: 'always',
  WHEN_NO_REASONING: 'when-no-reasoning',
  NEVER: 'never',
} as const;

export type TemperatureSupport =
  (typeof TEMPERATURE_SUPPORT)[keyof typeof TEMPERATURE_SUPPORT];

export interface ReasoningEffortMeta {
  value: ReasoningEffort;
  label: string;
  shortLabel: string;
  description: string;
}

export const REASONING_EFFORT_OPTIONS: readonly ReasoningEffortMeta[] = [
  {
    value: REASONING_EFFORTS.OFF,
    label: 'Off',
    shortLabel: 'Off',
    description: 'Direct response without extended reasoning tokens',
  },
  {
    value: REASONING_EFFORTS.LOW,
    label: 'Low',
    shortLabel: 'Low',
    description: 'Light verification pass — fast and token-efficient',
  },
  {
    value: REASONING_EFFORTS.MEDIUM,
    label: 'Medium',
    shortLabel: 'Med',
    description: 'Balanced multi-passage synthesis and table checking',
  },
  {
    value: REASONING_EFFORTS.HIGH,
    label: 'High',
    shortLabel: 'High',
    description: 'Deep cross-document reasoning for dense contracts',
  },
  {
    value: REASONING_EFFORTS.MAX,
    label: 'Max',
    shortLabel: 'Max',
    description: 'Maximum reasoning depth for complex audits and math',
  },
] as const;

export interface ModelOption {
  id: ModelId;
  label: string;
  shortLabel: string;
  provider: LlmProvider;
  tier: ModelTier;
  supportsReasoning: boolean;
  supportedReasoningLevels: readonly ReasoningEffort[];
  defaultReasoning: ReasoningEffort;
  temperatureSupport: TemperatureSupport;
  contextWindow: number;
  description: string;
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
  lastVerifiedAt?: string;
}

export interface ProviderGroup {
  provider: LlmProvider;
  label: string;
  tagline: string;
  /** Built-in providers are 'built-in'; the rest use their preset's category. */
  category: ProviderCategory | 'built-in';
  models: readonly ModelOption[];
}

export const NEMOTRON_SUPER_MODEL_ID: ModelId = toProviderModelId(
  'nvidia',
  'nvidia/nemotron-3.5-super-vl-120b-a12b'
);
export const NEMOTRON_BOLT_MODEL_ID: ModelId = toProviderModelId(
  'nvidia',
  'nvidia/nemotron-3.5-bolt-e4b'
);
export const NEMOTRON_LIGHTNING_MODEL_ID: ModelId = toProviderModelId(
  'nvidia',
  'nvidia/nemotron-3.5-lightning-30b-a3b'
);
export const NEMOTRON_ULTRA_MODEL_ID: ModelId = toProviderModelId(
  'nvidia',
  'nvidia/nemotron-3-ultra-550b-a55b'
);
export const OPENROUTER_FREE_NEMOTRON_MODEL_ID: ModelId = toProviderModelId(
  'openrouter',
  'nvidia/nemotron-3-super-120b-a12b:free'
);

export const DEFAULT_CHAT_MODEL_ID: ModelId = NEMOTRON_SUPER_MODEL_ID;

/**
 * Vision Sub-Agent model order when a user attaches images on a text-only
 * model or enables sub-agent vision extraction.
 */
export const VISION_SUBAGENT_MODEL_IDS = {
  PRIMARY: NEMOTRON_SUPER_MODEL_ID,
  FALLBACK: MODEL_IDS.GOOGLE_GEMINI_3_5_LITE,
} as const;

/**
 * Models people can use on the server's shared key. Every other model needs
 * the person's own API key for that provider. A model here is offered for
 * free only when the server has a shared key for its provider
 * (`DEMO_*_API_KEY`).
 */
export const FREE_TIER_MODEL_IDS: readonly ModelId[] = [
  MODEL_IDS.GOOGLE_HYDROGEN,
  MODEL_IDS.GOOGLE_GEMINI_3_5_LITE,
  NEMOTRON_SUPER_MODEL_ID,
  NEMOTRON_BOLT_MODEL_ID,
  NEMOTRON_LIGHTNING_MODEL_ID,
  OPENROUTER_FREE_NEMOTRON_MODEL_ID,
];

/** OpenRouter's own free variants cost the shared key nothing. */
const OPENROUTER_FREE_SUFFIX = ':free';

export function isFreeTierModel(modelId: string): boolean {
  if ((FREE_TIER_MODEL_IDS as readonly string[]).includes(modelId)) {
    return true;
  }
  const parsed = parseProviderModelId(modelId);
  return (
    parsed?.provider === LLM_PROVIDERS.OPENROUTER &&
    parsed.model.endsWith(OPENROUTER_FREE_SUFFIX)
  );
}

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = REASONING_EFFORTS.LOW;

export const MODEL_CATALOG: readonly ModelOption[] = [
  // --- Google ---
  {
    id: MODEL_IDS.GOOGLE_HYDROGEN,
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Gemini 4 Hydrogen',
    provider: LLM_PROVIDERS.GOOGLE,
    tier: MODEL_TIERS.BALANCED,
    supportsReasoning: true,
    // Gemini 4 cannot switch thinking off; "low" is the lowest level it accepts.
    supportedReasoningLevels: [
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.LOW,
    temperatureSupport: TEMPERATURE_SUPPORT.ALWAYS,
    contextWindow: 1_048_576,
    description: 'Fast everyday Gemini 4 — works on free Google AI keys',
  },
  {
    id: MODEL_IDS.GOOGLE_NEON,
    label: 'Gemini 4 Neon',
    shortLabel: 'Gemini 4 Neon',
    provider: LLM_PROVIDERS.GOOGLE,
    tier: MODEL_TIERS.FLAGSHIP,
    supportsReasoning: true,
    // Gemini 4 cannot switch thinking off; "low" is the lowest level it accepts.
    supportedReasoningLevels: [
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.LOW,
    temperatureSupport: TEMPERATURE_SUPPORT.ALWAYS,
    contextWindow: 1_048_576,
    description: 'Stronger Gemini 4 for dense tables and contracts (paid key)',
  },
  {
    id: MODEL_IDS.GOOGLE_CARBON,
    label: 'Gemini 4 Carbon',
    shortLabel: 'Gemini 4 Carbon',
    provider: LLM_PROVIDERS.GOOGLE,
    tier: MODEL_TIERS.FLAGSHIP,
    supportsReasoning: true,
    // Gemini 4 cannot switch thinking off; "low" is the lowest level it accepts.
    supportedReasoningLevels: [
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.MEDIUM,
    temperatureSupport: TEMPERATURE_SUPPORT.ALWAYS,
    contextWindow: 1_048_576,
    description: 'Most capable Gemini 4 for the hardest audits (paid key)',
  },
  {
    id: MODEL_IDS.GOOGLE_GEMINI_3_5_LITE,
    label: 'Gemini 3.5 Flash Lite',
    shortLabel: 'Gemini 3.5 Lite',
    provider: LLM_PROVIDERS.GOOGLE,
    tier: MODEL_TIERS.FAST,
    supportsReasoning: true,
    supportedReasoningLevels: [
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
    ],
    defaultReasoning: REASONING_EFFORTS.LOW,
    temperatureSupport: TEMPERATURE_SUPPORT.ALWAYS,
    contextWindow: 1_048_576,
    description: 'Ultra-low-latency, high-throughput document QA',
  },

  // --- Anthropic ---
  {
    id: MODEL_IDS.ANTHROPIC_HAIKU,
    label: 'Claude Haiku 5.5',
    shortLabel: 'Claude Haiku 5.5',
    provider: LLM_PROVIDERS.ANTHROPIC,
    tier: MODEL_TIERS.FAST,
    supportsReasoning: true,
    supportedReasoningLevels: [
      REASONING_EFFORTS.OFF,
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.LOW,
    temperatureSupport: TEMPERATURE_SUPPORT.NEVER,
    contextWindow: 1_000_000,
    description: 'Fast, crisp citation adherence with adaptive thinking',
  },
  {
    id: MODEL_IDS.ANTHROPIC_SONNET,
    label: 'Claude Sonnet 5.5',
    shortLabel: 'Claude Sonnet 5.5',
    provider: LLM_PROVIDERS.ANTHROPIC,
    tier: MODEL_TIERS.BALANCED,
    supportsReasoning: true,
    supportedReasoningLevels: [
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.MEDIUM,
    temperatureSupport: TEMPERATURE_SUPPORT.NEVER,
    contextWindow: 1_000_000,
    description: 'Precision document reasoning and structured analysis',
  },
  {
    id: MODEL_IDS.ANTHROPIC_OPUS,
    label: 'Claude Opus 5.5',
    shortLabel: 'Claude Opus 5.5',
    provider: LLM_PROVIDERS.ANTHROPIC,
    tier: MODEL_TIERS.FLAGSHIP,
    supportsReasoning: true,
    supportedReasoningLevels: [
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.HIGH,
    temperatureSupport: TEMPERATURE_SUPPORT.NEVER,
    contextWindow: 1_000_000,
    description: 'Deepest Claude reasoning for high-stakes contract audits',
  },

  // --- OpenAI ---
  {
    id: MODEL_IDS.OPENAI_LUNA,
    label: 'GPT-6 Luna',
    shortLabel: 'GPT-6 Luna',
    provider: LLM_PROVIDERS.OPENAI,
    tier: MODEL_TIERS.FAST,
    supportsReasoning: true,
    supportedReasoningLevels: [
      REASONING_EFFORTS.OFF,
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.LOW,
    temperatureSupport: TEMPERATURE_SUPPORT.NEVER,
    contextWindow: 1_050_000,
    description: 'Nimble GPT-6 model with full reasoning effort control',
  },
  {
    id: MODEL_IDS.OPENAI_TERRA,
    label: 'GPT-6.1 Terra',
    shortLabel: 'GPT-6.1 Terra',
    provider: LLM_PROVIDERS.OPENAI,
    tier: MODEL_TIERS.BALANCED,
    supportsReasoning: true,
    supportedReasoningLevels: [
      REASONING_EFFORTS.OFF,
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.MEDIUM,
    temperatureSupport: TEMPERATURE_SUPPORT.NEVER,
    contextWindow: 1_050_000,
    description: 'Balanced GPT-6.1 generalist for tables and nuanced QA',
  },
  {
    id: MODEL_IDS.OPENAI_SOL,
    label: 'GPT-6.2 Sol',
    shortLabel: 'GPT-6.2 Sol',
    provider: LLM_PROVIDERS.OPENAI,
    tier: MODEL_TIERS.FLAGSHIP,
    supportsReasoning: true,
    supportedReasoningLevels: [
      REASONING_EFFORTS.LOW,
      REASONING_EFFORTS.MEDIUM,
      REASONING_EFFORTS.HIGH,
      REASONING_EFFORTS.MAX,
    ],
    defaultReasoning: REASONING_EFFORTS.HIGH,
    temperatureSupport: TEMPERATURE_SUPPORT.NEVER,
    contextWindow: 1_050_000,
    description: 'Flagship GPT-6.2 deep reasoner for complex numerical tables',
  },
] as const;

export const FAST_ORIENTATION_MODEL_IDS: readonly ModelId[] = [
  MODEL_IDS.GOOGLE_GEMINI_3_5_LITE,
  MODEL_IDS.ANTHROPIC_HAIKU,
  MODEL_IDS.OPENAI_LUNA,
] as const;

/** Reasoning levels for providers whose AI SDK package maps Groundly's levels. */
const PROVIDER_REASONING_LEVELS: readonly ReasoningEffort[] = [
  REASONING_EFFORTS.OFF,
  REASONING_EFFORTS.LOW,
  REASONING_EFFORTS.MEDIUM,
  REASONING_EFFORTS.HIGH,
  REASONING_EFFORTS.MAX,
];

/**
 * Builds the option for a `provider:model` id: the featured entry when there
 * is one, otherwise the preset's defaults with the model id as its name.
 * `contextWindow` lets a provider's live model list fill in the real size.
 */
export function getProviderModelOption(
  modelId: string,
  contextWindow?: number
): ModelOption | null {
  const parsed = parseProviderModelId(modelId);
  if (!parsed) {
    return null;
  }
  const preset = PROVIDER_PRESETS[parsed.provider];
  const featured = preset.featuredModels.find((m) => m.model === parsed.model);
  const label = featured?.label ?? humanizeProviderModel(parsed.model);
  const levels = preset.reasoningControl
    ? PROVIDER_REASONING_LEVELS
    : // The level is not sent to these hosts; "medium" only sets the output budget.
      [REASONING_EFFORTS.MEDIUM];
  return {
    id: toProviderModelId(parsed.provider, parsed.model),
    label,
    shortLabel: label,
    provider: parsed.provider,
    tier: featured?.tier ?? MODEL_TIERS.BALANCED,
    supportsReasoning: preset.reasoningControl,
    supportedReasoningLevels: levels,
    defaultReasoning: preset.reasoningControl
      ? REASONING_EFFORTS.LOW
      : REASONING_EFFORTS.MEDIUM,
    // Thinking models on these hosts often fix their own sampling.
    temperatureSupport: TEMPERATURE_SUPPORT.NEVER,
    contextWindow:
      featured?.contextWindow ?? contextWindow ?? preset.defaultContextWindow,
    description: featured?.description ?? `${parsed.model} on ${preset.label}`,
    ...(featured?.availabilityStatus
      ? { availabilityStatus: featured.availabilityStatus }
      : {}),
    ...(featured?.pricingCategory
      ? { pricingCategory: featured.pricingCategory }
      : {}),
    ...(featured?.requiresByok !== undefined
      ? { requiresByok: featured.requiresByok }
      : {}),
    ...(featured?.inputModalities
      ? { inputModalities: featured.inputModalities }
      : {}),
    ...(featured?.outputModalities
      ? { outputModalities: featured.outputModalities }
      : {}),
    ...(featured?.isReasoningCapable !== undefined
      ? { isReasoningCapable: featured.isReasoningCapable }
      : {}),
    ...(featured?.supportsToolCalling !== undefined
      ? { supportsToolCalling: featured.supportsToolCalling }
      : {}),
    ...(featured?.supportsStructuredOutput !== undefined
      ? { supportsStructuredOutput: featured.supportsStructuredOutput }
      : {}),
    ...(featured?.supportsStreaming !== undefined
      ? { supportsStreaming: featured.supportsStreaming }
      : {}),
    ...(featured?.specialisedCategory
      ? { specialisedCategory: featured.specialisedCategory }
      : {}),
    ...(featured?.lastVerifiedAt
      ? { lastVerifiedAt: featured.lastVerifiedAt }
      : {}),
  };
}

export function getModelsByProvider(
  provider: LlmProvider
): readonly ModelOption[] {
  const catalog = MODEL_CATALOG.filter((item) => item.provider === provider);
  if (catalog.length > 0) {
    return catalog;
  }
  const preset = EXTRA_PROVIDER_IDS.find((id) => id === provider);
  if (!preset) {
    return [];
  }
  return PROVIDER_PRESETS[preset].featuredModels.flatMap((featured) => {
    const option = getProviderModelOption(
      toProviderModelId(preset, featured.model)
    );
    return option ? [option] : [];
  });
}

export const PROVIDER_GROUPS: readonly ProviderGroup[] = [
  {
    provider: LLM_PROVIDERS.GOOGLE,
    label: 'Google',
    tagline: 'Gemini 4 & 3.5',
    category: 'built-in',
    models: getModelsByProvider(LLM_PROVIDERS.GOOGLE),
  },
  {
    provider: LLM_PROVIDERS.ANTHROPIC,
    label: 'Anthropic',
    tagline: 'Claude 5.5',
    category: 'built-in',
    models: getModelsByProvider(LLM_PROVIDERS.ANTHROPIC),
  },
  {
    provider: LLM_PROVIDERS.OPENAI,
    label: 'OpenAI',
    tagline: 'GPT-6 Series',
    category: 'built-in',
    models: getModelsByProvider(LLM_PROVIDERS.OPENAI),
  },
  ...EXTRA_PROVIDER_IDS.map((provider) => {
    const preset = PROVIDER_PRESETS[provider];
    return {
      provider,
      label: preset.label,
      tagline: preset.tagline,
      category: preset.category,
      models: getModelsByProvider(provider),
    };
  }),
];

/** True for a catalog id or a well-formed `provider:model` id. */
export function isKnownModelId(modelId: string): modelId is ModelId {
  return (
    MODEL_CATALOG.some((item) => item.id === modelId) ||
    parseProviderModelId(modelId) !== null
  );
}

/**
 * True when the model natively accepts image inputs.
 * Built-in catalog models (Gemini 4 / 3.5 Lite, Claude 5.5, GPT-6) all support
 * images unless `inputModalities` explicitly omits `image`; extra provider
 * models must declare `MODEL_MODALITIES.IMAGE` in `inputModalities`.
 */
export function modelSupportsVision(modelId: string): boolean {
  const catalogMatch = MODEL_CATALOG.find((item) => item.id === modelId);
  if (catalogMatch) {
    return catalogMatch.inputModalities
      ? catalogMatch.inputModalities.includes(MODEL_MODALITIES.IMAGE)
      : true;
  }
  const providerMatch = getProviderModelOption(modelId);
  if (!providerMatch) {
    return false;
  }
  return Boolean(providerMatch.inputModalities?.includes(MODEL_MODALITIES.IMAGE));
}

export function getModelById(modelId: string): ModelOption {
  const found = MODEL_CATALOG.find((item) => item.id === modelId);
  if (found) {
    return found;
  }
  const fromProvider = getProviderModelOption(modelId);
  if (fromProvider) {
    return fromProvider;
  }
  return (
    MODEL_CATALOG.find((item) => item.id === DEFAULT_CHAT_MODEL_ID) ??
    getProviderModelOption(DEFAULT_CHAT_MODEL_ID) ??
    MODEL_CATALOG[0]!
  );
}

export function resolveSupportedReasoningEffort(
  model: ModelOption,
  requested: ReasoningEffort
): ReasoningEffort {
  if (model.supportedReasoningLevels.includes(requested)) {
    return requested;
  }
  if (requested === REASONING_EFFORTS.OFF) {
    return model.supportedReasoningLevels[0] ?? model.defaultReasoning;
  }
  return (
    model.supportedReasoningLevels[model.supportedReasoningLevels.length - 1] ??
    model.defaultReasoning
  );
}

/**
 * Upper bound on generated tokens per answer. Thinking tokens count towards
 * the provider's output limit, so the cap grows with the reasoning level.
 */
const MAX_OUTPUT_TOKENS_BY_REASONING: Record<ReasoningEffort, number> = {
  [REASONING_EFFORTS.OFF]: 4_000,
  [REASONING_EFFORTS.LOW]: 8_000,
  [REASONING_EFFORTS.MEDIUM]: 16_000,
  [REASONING_EFFORTS.HIGH]: 32_000,
  [REASONING_EFFORTS.MAX]: 60_000,
};

export function getMaxOutputTokens(reasoning: ReasoningEffort): number {
  return MAX_OUTPUT_TOKENS_BY_REASONING[reasoning];
}

export function getReasoningEffortMeta(
  effort: ReasoningEffort
): ReasoningEffortMeta {
  return (
    REASONING_EFFORT_OPTIONS.find((item) => item.value === effort) ??
    REASONING_EFFORT_OPTIONS[1]!
  );
}
