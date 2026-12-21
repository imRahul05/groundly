import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
  vector,
  customType,
} from 'drizzle-orm/pg-core';
import {
  EMBEDDING_DIMENSION,
  type CitationItem,
  type TokenUsageMetrics,
  type TraceStep,
} from '@groundly/shared';

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  demoTokensUsed: integer('demo_tokens_used').notNull().default(0),
  demoLlamaparseCreditsUsed: integer('demo_llamaparse_credits_used')
    .notNull()
    .default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Shared-key usage that must outlive the account, so deleting it and signing
 * in again does not hand out a fresh allowance. Holds only a keyed hash of the
 * email and counters: no tenant data, hence no RLS.
 */
export const demoUsageLedger = pgTable(
  'demo_usage_ledger',
  {
    subjectHash: text('subject_hash').notNull(),
    metric: text('metric').notNull(),
    /** `total`, or a UTC day such as `2026-12-15` for daily caps. */
    period: text('period').notNull(),
    used: integer('used').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.subjectHash, table.metric, table.period] }),
  ]
);

export const userApiKeys = pgTable(
  'user_api_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    encryptedKey: text('encrypted_key').notNull(),
    iv: text('iv').notNull(),
    authTag: text('auth_tag').notNull(),
    keyHint: text('key_hint').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_api_keys_user_provider_idx').on(table.userId, table.provider),
  ]
);

/**
 * Groundly access keys, used by other apps (the /v1 API) and MCP clients.
 * Only a SHA-256 hash of each key is stored; the key itself is shown once.
 *
 * Not under RLS: a request presents only the key, so the row has to be found
 * before the tenant is known. The table holds no document data, and every
 * write is scoped by user id in code.
 */
export const accessKeys = pgTable(
  'access_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** The first characters of the key, shown so users can tell keys apart. */
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    /** What the key may do: `read` (list and search) and `ask` (answers). */
    scopes: jsonb('scopes').$type<string[]>().notNull().default([]),
    /** Documents the key may use; null means every document. */
    documentIds: jsonb('document_ids').$type<string[] | null>(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('access_keys_hash_idx').on(table.keyHash),
    index('access_keys_user_idx').on(table.userId),
  ]
);

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    canonicalFilename: text('canonical_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    activeVersionId: uuid('active_version_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('documents_user_canonical_idx').on(
      table.userId,
      table.canonicalFilename
    ),
    index('documents_user_idx').on(table.userId),
  ]
);

export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    status: text('status').notNull().default('queued'),
    parserUsed: text('parser_used').notNull().default('local'),
    llamaJobId: text('llama_job_id'),
    embeddingProvider: text('embedding_provider'),
    embeddingModel: text('embedding_model'),
    pageCount: integer('page_count').notNull().default(0),
    chunkCount: integer('chunk_count').notNull().default(0),
    /** Sum of the chunks' token counts, so a question can size its documents without reading every chunk. */
    tokenCount: integer('token_count').notNull().default(0),
    tableCount: integer('table_count').notNull().default(0),
    fileSizeBytes: integer('file_size_bytes').notNull().default(0),
    fileHash: text('file_hash').notNull(),
    storagePath: text('storage_path').notNull(),
    summary: text('summary'),
    suggestedQuestions: jsonb('suggested_questions').$type<string[]>().default([]).notNull(),
    isActive: boolean('is_active').notNull().default(false),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('doc_versions_doc_ver_idx').on(table.documentId, table.versionNumber),
    index('doc_versions_user_active_idx').on(table.userId, table.isActive),
  ]
);

export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    pageNumber: integer('page_number').notNull().default(1),
    sectionPath: text('section_path').notNull().default('Document'),
    chunkType: text('chunk_type').notNull().default('text'),
    content: text('content').notNull(),
    tokenCount: integer('token_count').notNull().default(0),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSION }),
    searchVector: tsvector('search_vector'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Serves version-wide reads too, so there is no separate (version_id) index.
    index('doc_chunks_version_chunk_idx').on(table.versionId, table.chunkIndex),
    index('doc_chunks_user_doc_idx').on(table.userId, table.documentId),
  ]
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('New Conversation'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('conversations_user_idx').on(table.userId)]
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    reasoning: text('reasoning'),
    citations: jsonb('citations').$type<CitationItem[]>().default([]).notNull(),
    trace: jsonb('trace').$type<TraceStep[]>().default([]).notNull(),
    usage: jsonb('usage').$type<TokenUsageMetrics | null>().default(null),
    confidence: text('confidence'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('messages_conversation_idx').on(table.conversationId, table.createdAt),
    index('messages_user_idx').on(table.userId),
  ]
);

/**
 * Long background jobs (one question over many documents). The graph's own
 * checkpoints live in a separate schema without row-level security, so this
 * table is the only door to them: every read, resume and delete of a job's
 * thread first finds the job here, under the user's RLS.
 */
export const jobs = pgTable(
  'jobs',
  {
    /** Also the checkpoint thread id: random, never derived from user data. */
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('planning'),
    question: text('question').notNull(),
    modelId: text('model_id').notNull(),
    reasoning: text('reasoning').notNull(),
    /** Documents the user limited the job to; empty means all. */
    scopeDocumentIds: jsonb('scope_document_ids').$type<string[]>().default([]).notNull(),
    /** The documents the job will read, fixed when the estimate was made. */
    documentIds: jsonb('document_ids').$type<string[]>().default([]).notNull(),
    fields: jsonb('fields').$type<JobFieldSpec[]>().default([]).notNull(),
    total: integer('total').notNull().default(0),
    done: integer('done').notNull().default(0),
    estimate: jsonb('estimate').$type<JobEstimate | null>().default(null),
    /** What the user must look at before the answer is written. */
    review: jsonb('review').$type<string[]>().default([]).notNull(),
    result: jsonb('result').$type<JobResult | null>().default(null),
    /** Tokens and cost of every step so far, across resumes. */
    usage: jsonb('usage').$type<JobUsage>().default({ tokens: 0, costUsd: 0 }).notNull(),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('jobs_user_idx').on(table.userId, table.createdAt)]
);

export interface JobFieldSpec {
  name: string;
  meaning: string;
  unit: string;
  alsoCalled: string[];
}

export interface JobEstimate {
  documents: number;
  approxTokens: number;
  /** Null when a model has no known price. */
  approxCostUsd: number | null;
}

export interface JobUsage {
  tokens: number;
  /** Null once any step used a model with no known price. */
  costUsd: number | null;
}

export interface JobResult {
  answer: string;
  /** Pointers only; passage text is read back from the live chunks. */
  citations: CitationItem[];
  totalTokens: number;
  /** Null when a model has no known price. */
  costUsd: number | null;
}
