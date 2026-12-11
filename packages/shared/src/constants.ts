export const KEY_PROVIDERS = {
  GOOGLE: 'google',
  OPENAI: 'openai',
  ANTHROPIC: 'anthropic',
  LLAMAPARSE: 'llamaparse',
  DEEPGRAM: 'deepgram',
} as const;

export type KeyProvider = (typeof KEY_PROVIDERS)[keyof typeof KEY_PROVIDERS];

export const LLM_PROVIDERS = {
  GOOGLE: 'google',
  OPENAI: 'openai',
  ANTHROPIC: 'anthropic',
} as const;

export type LlmProvider = (typeof LLM_PROVIDERS)[keyof typeof LLM_PROVIDERS];

export const REASONING_EFFORTS = {
  OFF: 'off',
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
} as const;

export type ReasoningEffort =
  (typeof REASONING_EFFORTS)[keyof typeof REASONING_EFFORTS];

export const DOCUMENT_STATUSES = {
  QUEUED: 'queued',
  PARSING: 'parsing',
  CHUNKING: 'chunking',
  EMBEDDING: 'embedding',
  READY: 'ready',
  FAILED: 'failed',
} as const;

export type DocumentStatus =
  (typeof DOCUMENT_STATUSES)[keyof typeof DOCUMENT_STATUSES];

export const CHUNK_TYPES = {
  TEXT: 'text',
  TABLE: 'table',
} as const;

export type ChunkType = (typeof CHUNK_TYPES)[keyof typeof CHUNK_TYPES];

export const CONFIDENCE_LEVELS = {
  HIGH: 'high',
  MEDIUM: 'medium',
  ABSTAINED: 'abstained',
} as const;

export type ConfidenceLevel =
  (typeof CONFIDENCE_LEVELS)[keyof typeof CONFIDENCE_LEVELS];

export interface ModelOption {
  id: string;
  label: string;
  provider: LlmProvider;
  supportsReasoning: boolean;
  contextWindow: number;
  description: string;
}

export const MODEL_CATALOG: readonly ModelOption[] = [
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    provider: LLM_PROVIDERS.GOOGLE,
    supportsReasoning: true,
    contextWindow: 1_048_576,
    description: 'Fast, accurate, configurable thinking budget (free tier eligible)',
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    provider: LLM_PROVIDERS.GOOGLE,
    supportsReasoning: true,
    contextWindow: 1_048_576,
    description: 'Deep multi-table synthesis & legal/contract analysis',
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o Mini',
    provider: LLM_PROVIDERS.OPENAI,
    supportsReasoning: false,
    contextWindow: 128_000,
    description: 'Low-latency, cost-efficient document QA',
  },
  {
    id: 'o4-mini',
    label: 'OpenAI o4-mini',
    provider: LLM_PROVIDERS.OPENAI,
    supportsReasoning: true,
    contextWindow: 200_000,
    description: 'Dedicated reasoning model for dense numerical tables',
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    provider: LLM_PROVIDERS.OPENAI,
    supportsReasoning: false,
    contextWindow: 128_000,
    description: 'Balanced high-accuracy generalist model',
  },
  {
    id: 'claude-sonnet-4-5',
    label: 'Claude Sonnet 4.5',
    provider: LLM_PROVIDERS.ANTHROPIC,
    supportsReasoning: true,
    contextWindow: 200_000,
    description: 'Precision citation adherence & extended thinking',
  },
] as const;

export const EMBEDDING_DIMENSION = 1536;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export const ALLOWED_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.md',
  '.txt',
  '.csv',
] as const;
