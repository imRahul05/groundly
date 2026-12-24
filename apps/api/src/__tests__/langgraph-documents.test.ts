import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { EMBEDDING_DIMENSION } from '@groundly/shared';
import { db, pool, withTenantDb } from '../db/client.js';
import { documents, documentVersions, users } from '../db/schema.js';
import { createDocumentAccess } from '../langgraph/documents.js';

const VECTOR = `[${Array.from({ length: EMBEDDING_DIMENSION }, () => '0.01').join(',')}]`;

// Search embeds the query with a paid model; a fixed vector keeps the SQL real.
vi.mock('../services/providers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/providers.js')>()),
  generateQueryEmbeddings: async (_user: string, queries: string[]) => ({
    embeddings: queries.map(() => Array.from({ length: EMBEDDING_DIMENSION }, () => 0.01)),
    provider: 'google' as const,
    modelName: 'gemini-embedding-001',
  }),
}));

interface Seeded {
  userId: string;
  docIds: string[];
  chunkIds: string[];
}

async function seedUser(label: string, titles: string[]): Promise<Seeded> {
  const userId = crypto.randomUUID();
  const nonce = crypto.randomBytes(4).toString('hex');
  await db.insert(users).values({
    id: userId,
    email: `lg-${label}-${nonce}@groundly.test`,
    name: `LG ${label}`,
    passwordHash: 'not-used',
  });
  const docIds: string[] = [];
  const chunkIds: string[] = [];
  await withTenantDb(userId, async (tx) => {
    for (const [i, title] of titles.entries()) {
      const documentId = crypto.randomUUID();
      const versionId = crypto.randomUUID();
      await tx.insert(documents).values({
        id: documentId,
        userId,
        title,
        canonicalFilename: `${label}-${nonce}-${i}.md`,
        mimeType: 'text/markdown',
      });
      await tx.insert(documentVersions).values({
        id: versionId,
        documentId,
        userId,
        versionNumber: 1,
        status: 'ready',
        fileHash: `${nonce}${i}`,
        storagePath: `s3://x/${userId}/${versionId}.md`,
        isActive: true,
        embeddingProvider: 'google',
        embeddingModel: 'gemini-embedding-001',
        chunkCount: 2,
        tokenCount: 200,
      });
      await tx.update(documents).set({ activeVersionId: versionId }).where(eq(documents.id, documentId));
      for (const index of [0, 1]) {
        const chunkId = crypto.randomUUID();
        await tx.execute(sql`
          INSERT INTO document_chunks
            (id, version_id, document_id, user_id, chunk_index, content, token_count, embedding)
          VALUES (${chunkId}::uuid, ${versionId}::uuid, ${documentId}::uuid, ${userId}::uuid, ${index},
            ${`${title} secret clause ${index}`}, 100, ${VECTOR}::vector)
        `);
        chunkIds.push(chunkId);
      }
      docIds.push(documentId);
    }
  });
  return { userId, docIds, chunkIds };
}

async function reachable(): Promise<boolean> {
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

describe('tenant-scoped document access for the graph', () => {
  let up = false;
  let a: Seeded;
  let b: Seeded;

  beforeAll(async () => {
    up = await reachable();
    if (!up) {
      return;
    }
    a = await seedUser('a', ['Alpha One', 'Alpha Two']);
    b = await seedUser('b', ['Beta One']);
  }, 30_000);

  afterAll(async () => {
    if (up) {
      for (const seeded of [a, b].filter((x): x is Seeded => Boolean(x))) {
        await withTenantDb(seeded.userId, (tx) =>
          tx.delete(users).where(eq(users.id, seeded.userId))
        ).catch(() => undefined);
      }
    }
    await pool.end();
  }, 15_000);

  it('lists only the user\'s own active documents', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const mine = await createDocumentAccess({ userId: a.userId }).list();
    expect(mine.map((d) => d.title).sort()).toEqual(['Alpha One', 'Alpha Two']);
    expect(mine.every((d) => d.tokenCount === 200)).toBe(true);
    const theirs = await createDocumentAccess({ userId: b.userId }).list();
    expect(theirs.map((d) => d.title)).toEqual(['Beta One']);
  });

  it('honours the request\'s document limit', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const only = await createDocumentAccess({ userId: a.userId, documentIds: [a.docIds[0] ?? ''] }).list();
    expect(only.map((d) => d.title)).toEqual(['Alpha One']);
  });

  it('never reads another user\'s document or passages, even by id', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const asA = createDocumentAccess({ userId: a.userId });
    expect(await asA.loadWhole(b.docIds[0] ?? '')).toEqual([]);
    expect(await asA.loadByIds(b.chunkIds)).toEqual([]);
    const own = await asA.loadByIds([...a.chunkIds, ...b.chunkIds]);
    expect(own).toHaveLength(a.chunkIds.length);
    expect(own.every((p) => p.content.startsWith('Alpha'))).toBe(true);
  });

  it('reads one document in order', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const passages = await createDocumentAccess({ userId: a.userId }).loadWhole(a.docIds[0] ?? '');
    expect(passages.map((p) => p.content)).toEqual([
      'Alpha One secret clause 0',
      'Alpha One secret clause 1',
    ]);
  });

  it('searches inside one document only, and never outside the user', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const asA = createDocumentAccess({ userId: a.userId });
    const hits = await asA.searchWithin(a.docIds[1] ?? '', ['secret clause']);
    expect(hits.length).toBeGreaterThan(0);
    expect(new Set(hits.map((h) => h.documentId))).toEqual(new Set([a.docIds[1]]));
    // Another user's document id returns nothing, whatever the query.
    expect(await asA.searchWithin(b.docIds[0] ?? '', ['secret clause'])).toEqual([]);
  }, 15_000);
});
