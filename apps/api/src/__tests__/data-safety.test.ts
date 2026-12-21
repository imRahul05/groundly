import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CHUNK_TYPES, LLM_PROVIDERS, type CitationItem } from '@groundly/shared';
import { env } from '../config/env.js';
import { db, pool, withTenantDb } from '../db/client.js';
import { initializeDatabase } from '../db/setup.js';
import {
  conversations,
  demoUsageLedger,
  documentChunks,
  documents,
  documentVersions,
  messages,
  users,
} from '../db/schema.js';

const DIMENSIONS = 1536;
const EMBEDDING_MODEL = 'test-embedding-model';

/** Unit vector pointing at `axis`, so similarity is exactly 1 or 0. */
function axisVector(axis: number): number[] {
  return Array.from({ length: DIMENSIONS }, (_, i) => (i === axis ? 1 : 0));
}

const providerMocks = vi.hoisted(() => ({
  embedBatch: vi.fn(),
  embedQuery: vi.fn(),
}));

vi.mock('../services/providers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/providers.js')>()),
  generateEmbeddingsBatch: providerMocks.embedBatch,
  generateQueryEmbedding: providerMocks.embedQuery,
}));

const { hydrateCitations, scrubOrphanedCitations, toStoredCitations } =
  await import('../services/citations.js');
const {
  DEMO_DAILY_METRICS,
  consumeDemoDailyAllowance,
  demoSubjectHash,
  loadPriorDemoUsage,
  saveDemoUsageForDeletedAccount,
} = await import('../services/demo-quota.js');
const { embedChunksReusingUnchanged } = await import(
  '../services/ingestion/embed-chunks.js'
);
const { loadDocumentOutline, loadDocumentText } = await import(
  '../services/document-text.js'
);
const { retrieveGroundedContext } = await import('../services/rag.js');

/** These tests create and delete accounts, so they only touch a local DB. */
async function isLocalDatabaseReady(): Promise<boolean> {
  const { hostname } = new URL(env.DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(hostname)) {
    return false;
  }
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

const isReady = await isLocalDatabaseReady();

interface SeededDocument {
  documentId: string;
  versionId: string;
  chunkIds: string[];
}

async function seedUser(): Promise<{ id: string; email: string }> {
  const id = crypto.randomUUID();
  const email = `safety-${id}@groundly.test`;
  await db
    .insert(users)
    .values({ id, email, name: 'Safety Test', passwordHash: 'unused' });
  return { id, email };
}

async function seedDocument(
  userId: string,
  contents: string[],
  tokenCount = 100
): Promise<SeededDocument> {
  const documentId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const chunkIds = contents.map(() => crypto.randomUUID());
  await withTenantDb(userId, async (tx) => {
    await tx.insert(documents).values({
      id: documentId,
      userId,
      title: 'Handbook',
      canonicalFilename: `${documentId}.md`,
      mimeType: 'text/markdown',
    });
    await tx.insert(documentVersions).values({
      id: versionId,
      documentId,
      userId,
      versionNumber: 1,
      status: 'ready',
      isActive: true,
      fileHash: 'hash',
      storagePath: '/tmp/none',
      embeddingProvider: LLM_PROVIDERS.GOOGLE,
      embeddingModel: EMBEDDING_MODEL,
      // Ingestion stores the totals of its chunks; questions size documents from them.
      chunkCount: contents.length,
      tokenCount: contents.length * tokenCount,
    });
    await tx.insert(documentChunks).values(
      contents.map((content, i) => ({
        id: chunkIds[i],
        documentId,
        versionId,
        userId,
        chunkIndex: i,
        chunkType: CHUNK_TYPES.TEXT,
        content,
        tokenCount,
        embedding: axisVector(i),
      }))
    );
  });
  return { documentId, versionId, chunkIds };
}

interface SeededPiece {
  content: string;
  chunkType: 'text' | 'table';
  sectionPath: string;
  tokenCount: number;
}

/** Like seedDocument, but each piece has its own type, section and size. */
async function seedPieces(userId: string, pieces: SeededPiece[]): Promise<string> {
  const documentId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  await withTenantDb(userId, async (tx) => {
    await tx.insert(documents).values({
      id: documentId,
      userId,
      title: 'Schedule',
      canonicalFilename: `${documentId}.md`,
      mimeType: 'text/markdown',
    });
    await tx.insert(documentVersions).values({
      id: versionId,
      documentId,
      userId,
      versionNumber: 1,
      status: 'ready',
      isActive: true,
      fileHash: 'hash',
      storagePath: '/tmp/none',
      embeddingProvider: LLM_PROVIDERS.GOOGLE,
      embeddingModel: EMBEDDING_MODEL,
      chunkCount: pieces.length,
      tokenCount: pieces.reduce((sum, piece) => sum + piece.tokenCount, 0),
    });
    await tx.insert(documentChunks).values(
      pieces.map((piece, i) => ({
        id: crypto.randomUUID(),
        documentId,
        versionId,
        userId,
        chunkIndex: i,
        embedding: axisVector(i),
        ...piece,
      }))
    );
  });
  return documentId;
}

function makeCitation(doc: SeededDocument, i: number, content: string): CitationItem {
  return {
    index: i + 1,
    chunkId: doc.chunkIds[i] ?? '',
    documentId: doc.documentId,
    documentTitle: 'Handbook',
    versionNumber: 1,
    pageNumber: 1,
    sectionPath: 'Document',
    chunkType: CHUNK_TYPES.TEXT,
    excerpt: content,
    content,
    semanticScore: 0.8,
    lexicalScore: 0.1,
    rrfScore: 0.03,
  };
}

describe.skipIf(!isReady)('data safety against a live database', () => {
  const createdUsers: string[] = [];
  const createdSubjects: string[] = [];

  async function createUser() {
    const user = await seedUser();
    createdUsers.push(user.id);
    createdSubjects.push(demoSubjectHash(user.email));
    return user;
  }

  beforeAll(async () => {
    await initializeDatabase();
  }, 60_000);

  afterAll(async () => {
    for (const id of createdUsers) {
      await withTenantDb(id, (tx) => tx.delete(users).where(eq(users.id, id)));
    }
    for (const hash of createdSubjects) {
      await db
        .delete(demoUsageLedger)
        .where(eq(demoUsageLedger.subjectHash, hash));
    }
    await pool.end();
  }, 60_000);

  it('keeps passage text out of chats once its document is deleted', async () => {
    const { id: userId } = await createUser();
    const kept = await seedDocument(userId, ['Kept passage']);
    const removed = await seedDocument(userId, ['SECRET passage']);
    const legacy = [
      makeCitation(kept, 0, 'Kept passage'),
      { ...makeCitation(removed, 0, 'SECRET passage'), index: 2 },
    ];
    const stored = toStoredCitations(legacy);
    expect(JSON.stringify(stored)).not.toContain('passage');

    const messageId = crypto.randomUUID();
    await withTenantDb(userId, async (tx) => {
      const [conversation] = await tx
        .insert(conversations)
        .values({ userId, title: 'Chat' })
        .returning({ id: conversations.id });
      await tx.insert(messages).values({
        id: messageId,
        conversationId: conversation?.id ?? '',
        userId,
        role: 'assistant',
        content: 'Answer [1][2]',
        citations: legacy,
      });

      const [restored] = await hydrateCitations(tx, userId, [stored]);
      expect(restored?.map((c) => c.content)).toEqual([
        'Kept passage',
        'SECRET passage',
      ]);

      await tx.delete(documents).where(eq(documents.id, removed.documentId));
      await scrubOrphanedCitations(tx, userId);
    });

    const [row] = await withTenantDb(userId, (tx) =>
      tx
        .select({ citations: messages.citations })
        .from(messages)
        .where(eq(messages.id, messageId))
    );
    expect(JSON.stringify(row)).not.toContain('SECRET');
    expect(row?.citations.map((c) => [c.index, c.content])).toEqual([
      [1, 'Kept passage'],
      [2, ''],
    ]);
  });

  it('opens a document only for its owner', async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const { documentId, versionId, chunkIds } = await seedDocument(
      owner.id,
      Array.from({ length: 60 }, (_, i) => `Passage number ${i}`)
    );
    const outline = (userId: string, by: { chunkId?: string; versionId?: string }) =>
      withTenantDb(userId, (tx) =>
        loadDocumentOutline(tx, { userId, documentId, ...by })
      );
    const read = (userId: string, from: number) =>
      withTenantDb(userId, (tx) =>
        loadDocumentText(tx, { userId, documentId, versionId, from })
      );

    const cited = await outline(owner.id, { chunkId: chunkIds[30] });
    expect(cited?.versionId).toBe(versionId);
    expect(cited?.focus).toEqual({ chunkIndex: 30, pageNumber: 1 });
    expect(cited?.pages.map((p) => [p.firstIndex, p.lastIndex])).toEqual([[0, 59]]);
    const segments = await read(owner.id, 25);
    expect(segments.map((s) => s.chunkIndex)).toEqual(
      Array.from({ length: 35 }, (_, i) => i + 25)
    );

    expect(await outline(stranger.id, { chunkId: chunkIds[30] })).toBeNull();
    expect(await outline(stranger.id, { versionId })).toBeNull();
    expect(await read(stranger.id, 0)).toEqual([]);
  });

  it('does not hand out a fresh demo allowance after deleting the account', async () => {
    const { id: userId, email } = await createUser();
    await withTenantDb(userId, async (tx) => {
      await tx
        .update(users)
        .set({ demoTokensUsed: 12_345 })
        .where(eq(users.id, userId));
      await saveDemoUsageForDeletedAccount(tx, userId);
      await tx.delete(users).where(eq(users.id, userId));
    });

    expect(await loadPriorDemoUsage(email.toUpperCase())).toEqual({
      demoTokensUsed: 12_345,
      demoLlamaparseCreditsUsed: 0,
    });
    const ledger = await db.execute(sql`SELECT * FROM demo_usage_ledger`);
    expect(JSON.stringify(ledger.rows)).not.toContain(email);
  });

  it('enforces the daily cap under parallel requests', async () => {
    const { id: userId } = await createUser();
    const limit = env.DEMO_MAX_VOICE_REQUESTS_PER_DAY;
    const attempts = await Promise.allSettled(
      Array.from({ length: limit + 5 }, () =>
        consumeDemoDailyAllowance(userId, DEMO_DAILY_METRICS.VOICE)
      )
    );
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(limit);
  }, 30_000);

  it('embeds only passages that changed between versions', async () => {
    const { id: userId } = await createUser();
    const doc = await seedDocument(userId, ['Same one', 'Same two']);
    providerMocks.embedBatch.mockResolvedValue({ embeddings: [axisVector(9)] });

    const result = await embedChunksReusingUnchanged({
      userId,
      documentId: doc.documentId,
      contents: ['Same one', 'Edited', 'Same two'],
      provider: LLM_PROVIDERS.GOOGLE,
      modelName: EMBEDDING_MODEL,
    });

    expect(providerMocks.embedBatch).toHaveBeenCalledExactlyOnceWith(
      userId,
      ['Edited'],
      LLM_PROVIDERS.GOOGLE,
      undefined
    );
    expect(result.reusedCount).toBe(2);
    expect(result.embeddings.map((e) => e.indexOf(1))).toEqual([0, 9, 1]);
  });

  describe('retrieval', () => {
    function mockQueryVector(axis: number): void {
      providerMocks.embedQuery.mockResolvedValue({
        embedding: axisVector(axis),
        provider: LLM_PROVIDERS.GOOGLE,
        modelName: EMBEDDING_MODEL,
      });
    }

    it('sends small document sets whole, in order, and byte-identical', async () => {
      const owner = await createUser();
      const stranger = await createUser();
      await seedDocument(owner.id, ['Alpha fee', 'Beta term', 'Gamma notice']);
      await seedDocument(stranger.id, ['Other tenant data']);

      mockQueryVector(2);
      const first = await retrieveGroundedContext({
        userId: owner.id,
        query: 'notice',
      });
      mockQueryVector(0);
      const second = await retrieveGroundedContext({
        userId: owner.id,
        query: 'fee',
      });

      expect(first.isFullContext).toBe(true);
      expect(first.citations.map((c) => c.content)).toEqual([
        'Alpha fee',
        'Beta term',
        'Gamma notice',
      ]);
      expect(second.contextBlock).toBe(first.contextBlock);
      expect(second.contextKey).toBe(first.contextKey);
      expect(first.contextBlock).not.toContain('Other tenant');
    });

    it('searches large sets and respects the document filter', async () => {
      const { id: userId } = await createUser();
      const big = await seedDocument(
        userId,
        Array.from({ length: 60 }, (_, i) => `Clause ${i} covers item ${i}`),
        200
      );
      const other = await seedDocument(userId, ['Unrelated memo']);

      mockQueryVector(42);
      const result = await retrieveGroundedContext({
        userId,
        query: 'Which item does clause 42 cover?',
      });
      expect(result.isFullContext).toBe(false);
      const contents = result.citations.map((c) => c.content);
      const opening = 'Clause 0 covers item 0';
      expect(contents).toContain(opening);
      expect(contents.filter((c) => c !== opening).length).toBeLessThanOrEqual(8);
      expect(contents).toContain('Clause 42 covers item 42');

      mockQueryVector(0);
      const scoped = await retrieveGroundedContext({
        userId,
        query: 'memo',
        documentIds: [other.documentId],
      });
      expect(scoped.citations.map((c) => c.documentId)).toEqual([
        other.documentId,
      ]);
      expect(scoped.citations.map((c) => c.documentId)).not.toContain(
        big.documentId
      );
    });
  });

  describe('"list everything" questions', () => {
    const filler = (n: number): SeededPiece[] =>
      Array.from({ length: n }, (_, i) => ({
        content: `Background paragraph ${i} about general matters`,
        chunkType: 'text',
        sectionPath: 'Intro',
        tokenCount: 200,
      }));
    const tablePieces = (count: number, tokens: number): SeededPiece[] =>
      Array.from({ length: count }, (_, i) => ({
        content: `| row ${i} | covered item ${i} |`,
        chunkType: 'table',
        sectionPath: 'Policy > Covered items',
        tokenCount: tokens,
      }));
    const ask = async (
      userId: string,
      plan: Promise<{ searches: string[]; wantsEveryItem: boolean }> | undefined
    ) => {
      providerMocks.embedQuery.mockResolvedValue({
        embedding: axisVector(43),
        provider: LLM_PROVIDERS.GOOGLE,
        modelName: EMBEDDING_MODEL,
      });
      const result = await retrieveGroundedContext({
        userId,
        query: 'zzqx',
        plan,
      });
      return result.citations
        .map((c) => c.content)
        .filter((c) => c.startsWith('| row'));
    };

    it('adds every piece of a table that was hit, only when asked for', async () => {
      const { id: userId } = await createUser();
      await seedPieces(userId, [...filler(40), ...tablePieces(8, 400)]);

      const plain = await ask(userId, undefined);
      expect(plain.length).toBeLessThan(8);
      const failed = await ask(userId, Promise.reject(new Error('planner down')));
      expect(failed).toEqual(plain);
      const notAsked = await ask(
        userId,
        Promise.resolve({ searches: [], wantsEveryItem: false })
      );
      expect(notAsked).toEqual(plain);

      const every = await ask(
        userId,
        Promise.resolve({ searches: [], wantsEveryItem: true })
      );
      expect(every).toHaveLength(8);
    });

    it('leaves a table above 4,000 tokens as it was', async () => {
      const { id: userId } = await createUser();
      await seedPieces(userId, [...filler(40), ...tablePieces(5, 900)]);

      const plain = await ask(userId, undefined);
      const every = await ask(
        userId,
        Promise.resolve({ searches: [], wantsEveryItem: true })
      );
      expect(every).toEqual(plain);
      expect(every.length).toBeLessThan(5);
    });
  });
});
