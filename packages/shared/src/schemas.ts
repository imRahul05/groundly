import { z } from 'zod';
import {
  CHUNK_TYPES,
  CONFIDENCE_LEVELS,
  DOCUMENT_STATUSES,
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  MAX_UPLOAD_BYTES,
  type KeyProvider,
  type LlmProvider,
} from './constants.js';
import {
  DEFAULT_CHAT_MODEL_ID,
  DEFAULT_REASONING_EFFORT,
  REASONING_EFFORTS,
} from './models.js';

export const keyProviderSchema = z.enum(
  Object.values(KEY_PROVIDERS) as [KeyProvider, ...KeyProvider[]]
);

export const llmProviderSchema = z.enum(
  Object.values(LLM_PROVIDERS) as [LlmProvider, ...LlmProvider[]]
);

/** Embeddings still come only from Google or OpenAI. */
export const embeddingProviderSchema = z.enum([
  LLM_PROVIDERS.GOOGLE,
  LLM_PROVIDERS.OPENAI,
]);

export const reasoningEffortSchema = z.enum([
  REASONING_EFFORTS.OFF,
  REASONING_EFFORTS.LOW,
  REASONING_EFFORTS.MEDIUM,
  REASONING_EFFORTS.HIGH,
  REASONING_EFFORTS.MAX,
]);

export const documentStatusSchema = z.enum([
  DOCUMENT_STATUSES.QUEUED,
  DOCUMENT_STATUSES.PARSING,
  DOCUMENT_STATUSES.CHUNKING,
  DOCUMENT_STATUSES.EMBEDDING,
  DOCUMENT_STATUSES.READY,
  DOCUMENT_STATUSES.FAILED,
]);

export const chunkTypeSchema = z.enum([CHUNK_TYPES.TEXT, CHUNK_TYPES.TABLE]);

export const confidenceLevelSchema = z.enum([
  CONFIDENCE_LEVELS.HIGH,
  CONFIDENCE_LEVELS.MEDIUM,
  CONFIDENCE_LEVELS.ABSTAINED,
]);

// --- Auth ---
export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  createdAt: z.string(),
});

export type AuthUser = z.infer<typeof authUserSchema>;

// --- API Key Vault ---
export const upsertKeySchema = z.object({
  provider: keyProviderSchema,
  apiKey: z.string().trim().min(8, 'API key is too short').max(300),
});

export const keyStatusItemSchema = z.object({
  provider: keyProviderSchema,
  hasUserKey: z.boolean(),
  hasServerDemoKey: z.boolean(),
  /**
   * The server runs this provider for everyone (the self-hosted model
   * server), so no key is needed and no free-tier limit applies.
   */
  isServerProvided: z.boolean().optional(),
  keyHint: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const demoTokenQuotaSchema = z.object({
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  /**
   * About how many tokens one answer takes from the allowance: this user's
   * average so far. Missing until they have a free answer.
   */
  tokensPerAnswer: z.number().int().positive().optional(),
});

export const demoLlamaParseQuotaSchema = z.object({
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  creditsPerPage: z.number().int().positive(),
});

export const keyStatusResponseSchema = z.object({
  keys: z.array(keyStatusItemSchema),
  activeEmbeddingProvider: embeddingProviderSchema.nullable(),
  demoTokenQuota: demoTokenQuotaSchema.optional(),
  demoLlamaParseQuota: demoLlamaParseQuotaSchema.optional(),
});

export const testKeySchema = z.object({
  provider: keyProviderSchema,
  apiKey: z.string().trim().min(8).max(300).optional(),
});

export const testKeyResponseSchema = z.object({
  isValid: z.boolean(),
  provider: keyProviderSchema,
  message: z.string(),
});

/** One model from a provider's live `/models` list. */
export const providerModelSchema = z.object({
  /** Groundly's id, `provider:model`. */
  id: z.string(),
  /** The provider's own id. */
  model: z.string(),
  name: z.string().nullable(),
  contextWindow: z.number().int().positive().nullable(),
  /** The provider lists it at no cost (OpenRouter's ":free" models). */
  isFree: z.boolean(),
});

export const providerModelListSchema = z.object({
  provider: llmProviderSchema,
  models: z.array(providerModelSchema),
  /** Why the list is empty, in words for the person. */
  error: z.string().nullable(),
});

export type ProviderModel = z.infer<typeof providerModelSchema>;
export type ProviderModelList = z.infer<typeof providerModelListSchema>;

export type UpsertKeyInput = z.infer<typeof upsertKeySchema>;
export type KeyStatusItem = z.infer<typeof keyStatusItemSchema>;
export type DemoTokenQuota = z.infer<typeof demoTokenQuotaSchema>;
export type DemoLlamaParseQuota = z.infer<typeof demoLlamaParseQuotaSchema>;
export type KeyStatusResponse = z.infer<typeof keyStatusResponseSchema>;
export type TestKeyResponse = z.infer<typeof testKeyResponseSchema>;

// --- Documents & Versions ---
export const documentVersionSchema = z.object({
  id: z.string().uuid(),
  documentId: z.string().uuid(),
  versionNumber: z.number().int().positive(),
  status: documentStatusSchema,
  parserUsed: z.string(),
  embeddingModel: z.string().nullable(),
  pageCount: z.number().int().nonnegative(),
  chunkCount: z.number().int().nonnegative(),
  tableCount: z.number().int().nonnegative(),
  fileSizeBytes: z.number().int().nonnegative(),
  summary: z.string().nullable(),
  suggestedQuestions: z.array(z.string()),
  isActive: z.boolean(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
});

export const documentItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  canonicalFilename: z.string(),
  mimeType: z.string(),
  activeVersionId: z.string().uuid().nullable(),
  activeVersion: documentVersionSchema.nullable(),
  latestVersion: documentVersionSchema.nullable(),
  versionCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const documentDetailSchema = documentItemSchema.extend({
  versions: z.array(documentVersionSchema),
});

export const chunkDetailSchema = z.object({
  id: z.string().uuid(),
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  documentTitle: z.string(),
  versionNumber: z.number().int().positive(),
  chunkIndex: z.number().int().nonnegative(),
  pageNumber: z.number().int().positive(),
  sectionPath: z.string(),
  chunkType: chunkTypeSchema,
  content: z.string(),
  tokenCount: z.number().int().nonnegative(),
});

/** Passages returned per request when reading a document. */
export const DOCUMENT_TEXT_WINDOW = 40;

export const documentTextSegmentSchema = z.object({
  chunkId: z.string().uuid(),
  chunkIndex: z.number().int().nonnegative(),
  pageNumber: z.number().int().positive(),
  /** Headings that begin at this segment, outermost first. */
  headings: z.array(
    z.object({ text: z.string(), depth: z.number().int().nonnegative() })
  ),
  chunkType: chunkTypeSchema,
  content: z.string(),
  /** Leading characters that repeat the end of the segment before it. */
  repeatedChars: z.number().int().nonnegative(),
});

export const documentTextSchema = z.object({
  segments: z.array(documentTextSegmentSchema),
});

export const documentPageSchema = z.object({
  pageNumber: z.number().int().positive(),
  /** A few words on what the page holds. */
  preview: z.string(),
  firstIndex: z.number().int().nonnegative(),
  lastIndex: z.number().int().nonnegative(),
});

export const documentOutlineSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().positive(),
  title: z.string(),
  /** Lowercase, with the dot, such as ".pdf". */
  fileExtension: z.string(),
  /** Where the cited passage is; null when none was asked for. */
  focus: z
    .object({
      chunkIndex: z.number().int().nonnegative(),
      pageNumber: z.number().int().positive(),
    })
    .nullable(),
  pages: z.array(documentPageSchema),
});

export const documentFileLinkSchema = z.object({
  /** Short-lived storage link, or null when the API serves the file itself. */
  url: z.string().url().nullable(),
});

export type DocumentTextSegment = z.infer<typeof documentTextSegmentSchema>;
export type DocumentPage = z.infer<typeof documentPageSchema>;
export type DocumentOutline = z.infer<typeof documentOutlineSchema>;
export type DocumentVersionItem = z.infer<typeof documentVersionSchema>;
export type DocumentItem = z.infer<typeof documentItemSchema>;
export type DocumentDetail = z.infer<typeof documentDetailSchema>;
export type ChunkDetail = z.infer<typeof chunkDetailSchema>;

export const versionDiffLineKindSchema = z.enum([
  'added',
  'removed',
  'modified',
  'unchanged',
]);

export const versionDiffLineSchema = z.object({
  kind: versionDiffLineKindSchema,
  text: z.string(),
  previousText: z.string().optional(),
  fromLine: z.number().int().positive().nullable().optional(),
  toLine: z.number().int().positive().nullable().optional(),
});

export const versionDiffHunkSchema = z.object({
  sectionPath: z.string(),
  fromPage: z.number().int().positive().nullable(),
  toPage: z.number().int().positive().nullable(),
  lines: z.array(versionDiffLineSchema),
});

export const documentVersionDiffSchema = z.object({
  documentId: z.string().uuid(),
  documentTitle: z.string(),
  fromVersion: z.object({
    id: z.string().uuid(),
    versionNumber: z.number().int().positive(),
    pageCount: z.number().int().nonnegative(),
    createdAt: z.string(),
  }),
  toVersion: z.object({
    id: z.string().uuid(),
    versionNumber: z.number().int().positive(),
    pageCount: z.number().int().nonnegative(),
    createdAt: z.string(),
  }),
  summary: z.object({
    addedLines: z.number().int().nonnegative(),
    removedLines: z.number().int().nonnegative(),
    modifiedLines: z.number().int().nonnegative(),
    unchangedLines: z.number().int().nonnegative(),
    totalChanges: z.number().int().nonnegative(),
  }),
  truncated: z.boolean(),
  hunks: z.array(versionDiffHunkSchema),
});

export type VersionDiffLineKind = z.infer<typeof versionDiffLineKindSchema>;
export type VersionDiffLine = z.infer<typeof versionDiffLineSchema>;
export type VersionDiffHunk = z.infer<typeof versionDiffHunkSchema>;
export type DocumentVersionDiff = z.infer<typeof documentVersionDiffSchema>;

// --- Citations, Trace, Token Usage ---
export const citationItemSchema = z.object({
  index: z.number().int().positive(),
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentTitle: z.string(),
  versionNumber: z.number().int().positive(),
  pageNumber: z.number().int().positive(),
  sectionPath: z.string(),
  chunkType: chunkTypeSchema,
  excerpt: z.string(),
  /**
   * Full passage text. Empty in saved chat history, where only the excerpt
   * is sent (read the passage itself when it is opened), and for a passage
   * whose document was deleted, which also has an empty excerpt.
   */
  content: z.string(),
  semanticScore: z.number(),
  lexicalScore: z.number(),
  rrfScore: z.number(),
});

export const VISION_MODES = {
  AUTO: 'auto',
  SUBAGENT: 'subagent',
  DIRECT: 'direct',
} as const;

export type VisionMode = (typeof VISION_MODES)[keyof typeof VISION_MODES];

export const visionModeSchema = z.enum([
  VISION_MODES.AUTO,
  VISION_MODES.SUBAGENT,
  VISION_MODES.DIRECT,
]);

export const MAX_CHAT_IMAGE_ATTACHMENTS = 4;
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_CHAT_IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

export const chatImageAttachmentSchema = z.object({
  id: z.string().min(1).max(120),
  filename: z.string().trim().min(1).max(260),
  mediaType: z.enum(ALLOWED_CHAT_IMAGE_TYPES),
  /** Base64 data URL (`data:image/...;base64,...`) validated at the API boundary. */
  dataUrl: z
    .string()
    .min(32)
    .max(7_500_000)
    .refine((value) => /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value), {
      message: 'Image must be a valid base64 data URL (PNG, JPEG, WebP, or GIF)',
    }),
});

export type ChatImageAttachment = z.infer<typeof chatImageAttachmentSchema>;

export const EXTERNAL_SOURCE_TYPES = {
  URL: 'url',
  WEB: 'web',
  DOCS: 'docs',
} as const;

export type ExternalSourceType =
  (typeof EXTERNAL_SOURCE_TYPES)[keyof typeof EXTERNAL_SOURCE_TYPES];

export const externalSourceTypeSchema = z.enum([
  EXTERNAL_SOURCE_TYPES.URL,
  EXTERNAL_SOURCE_TYPES.WEB,
  EXTERNAL_SOURCE_TYPES.DOCS,
]);

export const MAX_REFERENCE_URLS = 4;

export const referenceUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => /^https?:\/\//i.test(value), {
    message: 'Reference URL must start with http:// or https://',
  });

export const externalCitationSchema = z.object({
  id: z.string().min(1),
  /** Short citation label such as `W1` (web/URL) or `D1` (Context7 docs). */
  label: z.string().min(1),
  sourceType: externalSourceTypeSchema,
  title: z.string().min(1),
  url: z.string().url(),
  domain: z.string().min(1),
  snippet: z.string(),
  provider: z.string().min(1),
});

export type ExternalCitation = z.infer<typeof externalCitationSchema>;

export const traceSubagentSchema = z.object({
  name: z.string(),
  modelLabel: z.string(),
  tools: z.array(z.string()).optional(),
  summary: z.string().optional(),
});

export type TraceSubagent = z.infer<typeof traceSubagentSchema>;

export const traceStepSchema = z.object({
  id: z.string(),
  label: z.string(),
  detail: z.string(),
  status: z.enum(['running', 'done', 'abstained', 'error']),
  durationMs: z.number().int().nonnegative().optional(),
  /** Answer sentences the claim check could not support from the cited passages. */
  flaggedClaims: z.array(z.string()).optional(),
  /** Documents read so far, when a question reads each one separately. */
  progress: z
    .object({
      done: z.number().int().nonnegative(),
      total: z.number().int().positive(),
    })
    .optional(),
  /** Delegated sub-agent run metadata rendered via shadcn Trace/Subagent. */
  subagent: traceSubagentSchema.optional(),
  /** External web, URL, or Context7 doc sources retrieved in this step. */
  externalSources: z.array(externalCitationSchema).optional(),
  /** True when this tool step was served from a warm cache hit. */
  cached: z.boolean().optional(),
});

export const scopedVersionRefSchema = z.object({
  versionId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentTitle: z.string().min(1),
  versionNumber: z.number().int().positive(),
});

export type ScopedVersionRef = z.infer<typeof scopedVersionRefSchema>;

export const tokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  reasoningTokens: z.number().int().nonnegative(),
  contextChunkTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  contextWindow: z.number().int().positive(),
  wasAbstained: z.boolean(),
  modelId: z.string(),
  /** Part of `inputTokens` served from the provider's prompt cache. */
  cachedInputTokens: z.number().int().nonnegative().optional(),
  /** Router and claim-check tokens, already included in `totalTokens`. */
  overheadTokens: z.number().int().nonnegative().optional(),
  /** Tokens this answer took from the free allowance; only on the shared key. */
  freeTokens: z.number().int().nonnegative().optional(),
  /**
   * Estimated price of the whole turn at list prices, fixed when the answer
   * was written. Missing on older answers and for models without a price.
   */
  costUsd: z.number().nonnegative().optional(),
  /** What the user had selected, so a reopened chat restores it. */
  requestedModelId: z.string().optional(),
  requestedReasoning: reasoningEffortSchema.optional(),
  /** Documents the user limited the question to; empty means all. */
  scopeDocumentIds: z.array(z.string()).optional(),
  /** Explicit document versions the user pinned the question to; empty means active versions. */
  scopeVersionIds: z.array(z.string().uuid()).optional(),
  /** Resolved labels for pinned versions so reopened chats restore exact `Title · vN` chips. */
  scopeVersions: z.array(scopedVersionRefSchema).optional(),
});

export const citationVerificationSchema = z.object({
  citedIndices: z.array(z.number().int().positive()),
  invalidIndices: z.array(z.number().int().positive()),
  wasSelfAbstained: z.boolean(),
  numericTotal: z.number().int().nonnegative(),
  numericVerified: z.number().int().nonnegative(),
  unverifiedNumbers: z.array(z.string()),
  hasUncitedFactualClaims: z.boolean(),
});

export const messageIdsSchema = z.object({
  userMessageId: z.string().uuid(),
  assistantMessageId: z.string().uuid(),
});

export const presignUploadRequestSchema = z.object({
  filename: z.string().trim().min(1).max(260),
  contentType: z.string().trim().max(120).optional(),
  fileSizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
  targetDocumentId: z.string().uuid().optional(),
});

export const presignUploadResponseSchema = z.object({
  mode: z.enum(['presigned', 'direct']),
  uploadUrl: z.string().url().optional(),
  storagePath: z.string().min(1).optional(),
  maxDirectBytes: z.number().int().positive(),
});

export const commitUploadRequestSchema = z.object({
  storagePath: z.string().min(1),
  originalFilename: z.string().trim().min(1).max(260),
  targetDocumentId: z.string().uuid().optional(),
  forceNewVersion: z.boolean().optional(),
});

export const uploadDocumentResponseSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().positive(),
  isNewVersion: z.boolean(),
  deduplicated: z.boolean().optional(),
});

// --- Account usage ---
/** Numbers only, never text; a field missing in an old row counts as 0. */
const usageTotalsSchema = z.object({
  answers: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  tokens: z.number().int().nonnegative(),
  /** Answers saved without a price, so the cost above is a lower bound. */
  unpricedAnswers: z.number().int().nonnegative(),
});

export const usageSummaryResponseSchema = z.object({
  /** The current calendar month in UTC. */
  thisMonth: usageTotalsSchema,
  allTime: usageTotalsSchema,
  byModel: z.array(
    z.object({
      modelId: z.string(),
      answers: z.number().int().nonnegative(),
      costUsd: z.number().nonnegative(),
      tokens: z.number().int().nonnegative(),
    })
  ),
});

export type UsageTotals = z.infer<typeof usageTotalsSchema>;
export type UsageSummaryResponse = z.infer<typeof usageSummaryResponseSchema>;

export type CitationItem = z.infer<typeof citationItemSchema>;
export type TraceStep = z.infer<typeof traceStepSchema>;
export type TokenUsageMetrics = z.infer<typeof tokenUsageSchema>;
export type CitationVerification = z.infer<typeof citationVerificationSchema>;
export type MessageIdsPayload = z.infer<typeof messageIdsSchema>;
export type PresignUploadRequest = z.infer<typeof presignUploadRequestSchema>;
export type PresignUploadResponse = z.infer<typeof presignUploadResponseSchema>;
export type CommitUploadRequest = z.infer<typeof commitUploadRequestSchema>;
export type UploadDocumentResponse = z.infer<typeof uploadDocumentResponseSchema>;

// --- Conversations & Chat ---
export const conversationSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  updatedAt: z.string(),
  createdAt: z.string(),
});

export const persistedMessageSchema = z.object({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  reasoning: z.string().nullable(),
  citations: z.array(citationItemSchema),
  trace: z.array(traceStepSchema),
  usage: tokenUsageSchema.nullable(),
  confidence: confidenceLevelSchema.nullable(),
  verification: citationVerificationSchema.nullable().optional(),
  createdAt: z.string(),
});

export const chatMessagePartSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
});

export const incomingUiMessageSchema = z.object({
  id: z.string().optional(),
  role: z.enum(['user', 'assistant', 'system']),
  parts: z.array(chatMessagePartSchema).optional(),
  content: z.string().optional(),
});

export const chatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  messages: z.array(incomingUiMessageSchema).min(1),
  modelId: z.string().min(1).default(DEFAULT_CHAT_MODEL_ID),
  reasoningEffort: reasoningEffortSchema.default(DEFAULT_REASONING_EFFORT),
  documentIds: z.array(z.string().uuid()).optional(),
  /** Optional explicit ready version IDs to query instead of only active versions. */
  versionIds: z.array(z.string().uuid()).optional(),
  /** Optional image attachments for vision analysis or multimodal Q&A. */
  images: z.array(chatImageAttachmentSchema).max(MAX_CHAT_IMAGE_ATTACHMENTS).optional(),
  /** How attached images are processed: auto, always sub-agent, or direct model only. */
  visionMode: visionModeSchema.default(VISION_MODES.AUTO),
  /** Optional explicit reference URLs attached by the user. */
  referenceUrls: z.array(referenceUrlSchema).max(MAX_REFERENCE_URLS).optional(),
  /** Opt-in live web & Context7 docs search toggle (OFF by default). */
  enableWebSearch: z.boolean().default(false),
});

export const checkpointRequestSchema = z.object({
  /** Null clears the chat, e.g. to regenerate its first answer. */
  keepUntilMessageId: z.string().uuid().nullable(),
});

export const sttResponseSchema = z.object({
  transcript: z.string(),
  provider: z.enum(['deepgram']),
  durationSeconds: z.number().nonnegative().optional(),
});

export const sttTokenResponseSchema = z.object({
  mode: z.enum(['streaming', 'batch']),
  token: z.string().min(1).optional(),
  expiresIn: z.number().int().positive().optional(),
  model: z.string().min(1),
});

export type ConversationSummary = z.infer<typeof conversationSummarySchema>;
export type PersistedMessage = z.infer<typeof persistedMessageSchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type SttResponse = z.infer<typeof sttResponseSchema>;
export type SttTokenResponse = z.infer<typeof sttTokenResponseSchema>;
