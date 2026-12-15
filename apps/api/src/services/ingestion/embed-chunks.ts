import crypto from 'node:crypto';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { LlmProvider } from '@groundly/shared';
import { withTenantDb } from '../../db/client.js';
import { documentChunks, documentVersions } from '../../db/schema.js';
import { generateEmbeddingsBatch } from '../providers.js';
import type { SessionKeyOverrides } from '../vault.js';

const LOOKUP_BATCH_SIZE = 500;

function md5(text: string): string {
  return crypto.createHash('md5').update(text).digest('hex');
}

/**
 * Embeds a new version's passages, copying vectors from the same document's
 * earlier versions where the text and embedding model are unchanged. Editing
 * one page of a long file then costs one page of embeddings.
 */
export async function embedChunksReusingUnchanged(params: {
  userId: string;
  documentId: string;
  contents: string[];
  provider: LlmProvider;
  modelName: string;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<{
  embeddings: number[][];
  provider: LlmProvider;
  modelName: string;
  reusedCount: number;
}> {
  const { userId, documentId, contents, provider, modelName, sessionOverrides } =
    params;
  const known = await loadKnownEmbeddings({
    userId,
    documentId,
    modelName,
    hashes: [...new Set(contents.map(md5))],
  });

  const missing = [...new Set(contents.filter((text) => !known.has(text)))];
  if (missing.length > 0) {
    const fresh = await generateEmbeddingsBatch(
      userId,
      missing,
      provider,
      sessionOverrides
    );
    missing.forEach((text, i) => {
      const embedding = fresh.embeddings[i];
      if (embedding) {
        known.set(text, embedding);
      }
    });
  }

  const embeddings = contents.map((text) => {
    const embedding = known.get(text);
    if (!embedding) {
      // A passage without a vector would be invisible to semantic search.
      throw new Error('Embedding provider returned fewer vectors than passages');
    }
    return embedding;
  });

  return {
    embeddings,
    provider,
    modelName,
    reusedCount: contents.length - missing.length,
  };
}

async function loadKnownEmbeddings(params: {
  userId: string;
  documentId: string;
  modelName: string;
  hashes: string[];
}): Promise<Map<string, number[]>> {
  const { userId, documentId, modelName, hashes } = params;
  const known = new Map<string, number[]>();

  await withTenantDb(userId, async (tx) => {
    for (let i = 0; i < hashes.length; i += LOOKUP_BATCH_SIZE) {
      const rows = await tx
        .select({
          content: documentChunks.content,
          embedding: documentChunks.embedding,
        })
        .from(documentChunks)
        .innerJoin(
          documentVersions,
          eq(documentVersions.id, documentChunks.versionId)
        )
        .where(
          and(
            eq(documentChunks.userId, userId),
            eq(documentChunks.documentId, documentId),
            eq(documentVersions.embeddingModel, modelName),
            isNotNull(documentChunks.embedding),
            inArray(
              sql`md5(${documentChunks.content})`,
              hashes.slice(i, i + LOOKUP_BATCH_SIZE)
            )
          )
        );
      for (const row of rows) {
        if (row.embedding) {
          known.set(row.content, row.embedding);
        }
      }
    }
  });

  return known;
}
