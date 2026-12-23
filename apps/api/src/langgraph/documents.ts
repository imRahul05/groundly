import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CHUNK_TYPES, type CitationItem } from '@groundly/shared';
import { withTenantDb } from '../db/client.js';
import { buildExcerpt } from '../services/citations.js';
import { searchHybridQueries, toCitations, type HybridCandidate } from '../services/rag.js';
import { createTtlCache } from '../services/ttl-cache.js';
import type { SessionKeyOverrides } from '../services/vault.js';
import { WORKER_PASSAGES_PER_FIELD } from './config.js';
import type { DocumentAccess, DocumentInfo } from './ports.js';

const DOCUMENT_CACHE_TTL_MS = 60 * 1000;
const DOCUMENT_CACHE_MAX_ENTRIES = 300;

const documentListCache = createTtlCache<DocumentInfo[]>({
  maxEntries: DOCUMENT_CACHE_MAX_ENTRIES,
  ttlMs: DOCUMENT_CACHE_TTL_MS,
});

const documentWholeCache = createTtlCache<CitationItem[]>({
  maxEntries: DOCUMENT_CACHE_MAX_ENTRIES,
  ttlMs: DOCUMENT_CACHE_TTL_MS,
});

/** Evicts cached LangGraph document lists & full-document reads for a user. */
export function invalidateUserDocumentCache(userId: string): void {
  const prefix = `${userId}:`;
  documentListCache.deleteByPrefix(prefix);
  documentWholeCache.deleteByPrefix(prefix);
}

/** Clears all LangGraph document access caches (useful in tests). */
export function clearDocumentAccessCache(): void {
  documentListCache.clear();
  documentWholeCache.clear();
}

const infoRowSchema = z.object({
  document_id: z.string(),
  title: z.string(),
  token_count: z.coerce.number(),
});

const passageRowSchema = z.object({
  chunk_id: z.string(),
  document_id: z.string(),
  document_title: z.string(),
  version_number: z.coerce.number(),
  page_number: z.coerce.number(),
  section_path: z.string(),
  chunk_type: z.string(),
  content: z.string(),
});

const PASSAGE_COLUMNS = sql`
  c.id AS chunk_id, c.document_id, d.title AS document_title,
  dv.version_number, c.page_number, c.section_path, c.chunk_type, c.content`;

/** Every read states the user, the active version and a ready status in SQL. */
const PASSAGE_FILTERS = (userId: string) => sql`
  c.user_id = ${userId}::uuid
  AND dv.user_id = ${userId}::uuid
  AND dv.is_active = true
  AND dv.status = 'ready'
  AND d.user_id = ${userId}::uuid`;

function toItem(row: z.infer<typeof passageRowSchema>, index: number): CitationItem {
  return {
    index,
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    versionNumber: row.version_number,
    pageNumber: row.page_number,
    sectionPath: row.section_path,
    chunkType: row.chunk_type === CHUNK_TYPES.TABLE ? CHUNK_TYPES.TABLE : CHUNK_TYPES.TEXT,
    excerpt: buildExcerpt(row.content),
    content: row.content,
    semanticScore: 0,
    lexicalScore: 0,
    rrfScore: 0,
  };
}

/** The user's documents and passages, for the each-document path and jobs. */
export function createDocumentAccess(params: {
  userId: string;
  /** Limits every read to these documents; empty or missing means all. */
  documentIds?: string[];
  sessionOverrides?: SessionKeyOverrides;
  abortSignal?: AbortSignal;
}): DocumentAccess {
  const { userId, sessionOverrides, abortSignal } = params;
  const scope = params.documentIds ?? [];
  const inScope = (documentId: string) => scope.length === 0 || scope.includes(documentId);

  return {
    async list(): Promise<DocumentInfo[]> {
      const cacheKey = `${userId}:list:${[...scope].sort().join(',')}`;
      const cached = documentListCache.get(cacheKey);
      if (cached) {
        return cached;
      }
      const rows = await withTenantDb(userId, async (tx) => {
        const result = await tx.execute(sql`
          SELECT d.id AS document_id, d.title,
            coalesce(sum(c.token_count), 0)::int AS token_count
          FROM documents d
          INNER JOIN document_versions dv ON dv.id = d.active_version_id
          LEFT JOIN document_chunks c ON c.version_id = dv.id AND c.user_id = ${userId}::uuid
          WHERE d.user_id = ${userId}::uuid
            AND dv.user_id = ${userId}::uuid
            AND dv.is_active = true
            AND dv.status = 'ready'
            ${
              scope.length > 0
                ? sql`AND d.id = ANY(ARRAY[${sql.join(scope.map((id) => sql`${id}::uuid`), sql`, `)}])`
                : sql``
            }
          GROUP BY d.id, d.title, d.created_at
          ORDER BY d.created_at, d.id
        `);
        return z.array(infoRowSchema).parse(result.rows);
      });
      const docs = rows.map((r) => ({
        documentId: r.document_id,
        title: r.title,
        tokenCount: r.token_count,
      }));
      if (docs.length > 0) {
        documentListCache.set(cacheKey, docs);
      }
      return docs;
    },

    async loadWhole(documentId): Promise<CitationItem[]> {
      if (!inScope(documentId)) {
        return [];
      }
      const cacheKey = `${userId}:whole:${documentId}`;
      const cached = documentWholeCache.get(cacheKey);
      if (cached) {
        return cached;
      }
      const rows = await withTenantDb(userId, async (tx) => {
        const result = await tx.execute(sql`
          SELECT ${PASSAGE_COLUMNS}
          FROM document_chunks c
          INNER JOIN document_versions dv ON dv.id = c.version_id
          INNER JOIN documents d ON d.id = c.document_id
          WHERE ${PASSAGE_FILTERS(userId)} AND c.document_id = ${documentId}::uuid
          ORDER BY c.chunk_index
        `);
        return z.array(passageRowSchema).parse(result.rows);
      });
      const items = rows.map((row, i) => toItem(row, i + 1));
      if (items.length > 0) {
        documentWholeCache.set(cacheKey, items);
      }
      return items;
    },

    async searchWithin(documentId, queries): Promise<CitationItem[]> {
      if (!inScope(documentId)) {
        return [];
      }
      const found = await searchHybridQueries({
        userId,
        queries,
        documentIds: [documentId],
        sessionOverrides,
        abortSignal,
        topPerQuery: WORKER_PASSAGES_PER_FIELD,
      });
      const seen = new Set<string>();
      const unique: HybridCandidate[] = [];
      for (const hit of found.perQuery.flat()) {
        if (!seen.has(hit.chunkId)) {
          seen.add(hit.chunkId);
          unique.push(hit);
        }
      }
      return toCitations(unique);
    },

    async loadByIds(chunkIds): Promise<CitationItem[]> {
      if (chunkIds.length === 0) {
        return [];
      }
      const rows = await withTenantDb(userId, async (tx) => {
        const result = await tx.execute(sql`
          SELECT ${PASSAGE_COLUMNS}
          FROM document_chunks c
          INNER JOIN document_versions dv ON dv.id = c.version_id
          INNER JOIN documents d ON d.id = c.document_id
          WHERE ${PASSAGE_FILTERS(userId)}
            AND c.id = ANY(ARRAY[${sql.join(chunkIds.map((id) => sql`${id}::uuid`), sql`, `)}])
          ORDER BY d.created_at, c.chunk_index
        `);
        return z.array(passageRowSchema).parse(result.rows);
      });
      return rows
        .filter((row) => inScope(row.document_id))
        .map((row, i) => toItem(row, i + 1));
    },
  };
}

