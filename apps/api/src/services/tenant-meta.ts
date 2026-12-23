import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { LLM_PROVIDERS, type LlmProvider } from '@groundly/shared';
import type { TenantDb } from '../db/client.js';

/**
 * Document sets up to this size are sent whole instead of searched. Kept at
 * about what a search would send anyway, so it never costs noticeably more.
 */
export const FULL_CONTEXT_MAX_TOKENS = 3_000;
export const FULL_CONTEXT_MAX_CHUNKS = 40;

/** What a question needs to know about the documents it may search. */
export interface TenantMeta {
  /** Ready documents in the whole workspace, whatever the question's scope. */
  activeDocumentCount: number;
  /** Passages and tokens in the documents the question may search. */
  scopedChunks: number;
  scopedTokens: number;
  embeddingProvider: LlmProvider | null;
  embeddingModel: string | null;
}

const tenantMetaRowSchema = z.object({
  active_docs: z.coerce.number(),
  scoped_chunks: z.coerce.number(),
  scoped_tokens: z.coerce.number(),
  emb_provider: z.string().nullable(),
  emb_model: z.string().nullable(),
});

/**
 * Reads the totals from `document_versions` (one row per active document),
 * which keeps `chunk_count` and `token_count` for its chunks, so no chunk row
 * is read. Runs in the caller's transaction, under its tenant.
 */
export async function loadTenantMeta(
  tx: TenantDb,
  userId: string,
  documentIds: string[] | undefined,
  versionIds?: string[] | undefined
): Promise<TenantMeta> {
  const hasExplicitVersions = Boolean(versionIds && versionIds.length > 0);
  const versionMatch = hasExplicitVersions
    ? sql`dv.id = ANY(ARRAY[${sql.join(
        (versionIds ?? []).map((id) => sql`${id}::uuid`),
        sql`, `
      )}])`
    : sql`dv.is_active = true`;

  const inScope = hasExplicitVersions
    ? sql`true`
    : documentIds && documentIds.length > 0
      ? sql`dv.document_id = ANY(ARRAY[${sql.join(
          documentIds.map((id) => sql`${id}::uuid`),
          sql`, `
        )}])`
      : sql`true`;

  const result = await tx.execute(sql`
    SELECT
      count(DISTINCT dv.document_id)::int AS active_docs,
      coalesce(sum(dv.chunk_count) FILTER (WHERE ${inScope}), 0)::int AS scoped_chunks,
      coalesce(sum(dv.token_count) FILTER (WHERE ${inScope}), 0)::int AS scoped_tokens,
      max(dv.embedding_provider) AS emb_provider,
      max(dv.embedding_model) AS emb_model
    FROM document_versions dv
    WHERE dv.user_id = ${userId}::uuid
      AND ${versionMatch}
      AND dv.status = 'ready'
  `);
  const row = tenantMetaRowSchema.parse(result.rows[0]);
  const embeddingProvider: LlmProvider | null =
    row.emb_provider === LLM_PROVIDERS.GOOGLE || row.emb_provider === LLM_PROVIDERS.OPENAI
      ? row.emb_provider
      : null;
  return {
    activeDocumentCount: row.active_docs,
    scopedChunks: row.scoped_chunks,
    scopedTokens: row.scoped_tokens,
    embeddingProvider,
    embeddingModel: row.emb_model,
  };
}

/** True when every passage the question may search fits in the prompt. */
export function fitsWholeContext(meta: Pick<TenantMeta, 'scopedChunks' | 'scopedTokens'>): boolean {
  return (
    meta.scopedTokens <= FULL_CONTEXT_MAX_TOKENS &&
    meta.scopedChunks <= FULL_CONTEXT_MAX_CHUNKS
  );
}
