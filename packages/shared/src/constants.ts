/**
 * Model providers reached through an AI SDK provider package other than the
 * three built-in ones: open-weight hosts, Chinese labs, gateways and a
 * self-hosted OpenAI-compatible server. Their presets live in `providers.ts`.
 */
export const EXTRA_LLM_PROVIDERS = {
  NVIDIA: 'nvidia',
  DEEPSEEK: 'deepseek',
  MOONSHOT: 'moonshot',
  QWEN: 'qwen',
  ZAI: 'zai',
  GROQ: 'groq',
  TOGETHER: 'together',
  FIREWORKS: 'fireworks',
  MISTRAL: 'mistral',
  XAI: 'xai',
  OPENROUTER: 'openrouter',
  SELF_HOSTED: 'selfhosted',
} as const;

export type ExtraLlmProvider =
  (typeof EXTRA_LLM_PROVIDERS)[keyof typeof EXTRA_LLM_PROVIDERS];

export const KEY_PROVIDERS = {
  GOOGLE: 'google',
  OPENAI: 'openai',
  ANTHROPIC: 'anthropic',
  LLAMAPARSE: 'llamaparse',
  DEEPGRAM: 'deepgram',
  ...EXTRA_LLM_PROVIDERS,
} as const;

export type KeyProvider = (typeof KEY_PROVIDERS)[keyof typeof KEY_PROVIDERS];

export const LLM_PROVIDERS = {
  GOOGLE: 'google',
  OPENAI: 'openai',
  ANTHROPIC: 'anthropic',
  ...EXTRA_LLM_PROVIDERS,
} as const;

export type LlmProvider = (typeof LLM_PROVIDERS)[keyof typeof LLM_PROVIDERS];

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

export const EMBEDDING_DIMENSION = 1536;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_DIRECT_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (Vercel proxy safe threshold)

export const ALLOWED_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.md',
  '.txt',
  '.csv',
] as const;
