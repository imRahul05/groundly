import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

/**
 * How many transactions a chat turn opens matters on a remote database: each
 * one costs BEGIN, the tenant set_config and COMMIT on top of its queries.
 * These tests count them with a fake database.
 */

const dialect = new PgDialect();
const transactions: string[][] = [];
const failing = { sectionRead: false };

const VERSION = '00000000-0000-4000-8000-0000000000a1';
const DOCUMENT = '00000000-0000-4000-8000-0000000000d1';
const chunkId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

function passageRow(index: number, extra: Record<string, unknown> = {}) {
  return {
    chunk_id: chunkId(index),
    document_id: DOCUMENT,
    version_id: VERSION,
    chunk_index: index,
    document_title: 'Contract',
    version_number: 1,
    page_number: 1,
    section_path: 'Fees > Monthly',
    chunk_type: 'text',
    content: `Passage ${index} about the monthly fee.`,
    token_count: 60,
    ...extra,
  };
}

/** Answers each query by what it reads; records it under the open transaction. */
function fakeExecute(log: string[]) {
  return async (query: SQL) => {
    const text = dialect.sqlToQuery(query).sql;
    if (text.includes('hnsw.iterative_scan')) {
      return { rows: [] };
    }
    if (text.includes('WITH semantic')) {
      log.push('search');
      return {
        rows: [5, 6].map((index) =>
          passageRow(index, { semantic_score: 0.8, lexical_score: 0.2, rrf_score: 0.03 })
        ),
      };
    }
    if (text.includes('group_kind')) {
      log.push('sections');
      if (failing.sectionRead) {
        throw new Error('section read failed');
      }
      return {
        rows: [
          passageRow(7, { group_kind: 'clause', group_parent: 'Fees > Monthly', group_tokens: 180 }),
        ],
      };
    }
    if (text.includes('c.chunk_index IN')) {
      log.push('neighbours');
      return { rows: [passageRow(4)] };
    }
    if (text.includes('FROM document_versions dv')) {
      log.push('tenant-meta');
      return {
        rows: [
          {
            active_docs: 1,
            scoped_chunks: 120,
            scoped_tokens: 9_000,
            emb_provider: 'google',
            emb_model: 'gemini-embedding-001',
          },
        ],
      };
    }
    throw new Error(`Unexpected query: ${text.slice(0, 80)}`);
  };
}

vi.mock('../db/client.js', () => ({
  db: { execute: async () => ({ rows: [{ extversion: '0.8.0' }] }) },
  withTenantDb: vi.fn(async (_userId: string, fn: (tx: unknown) => unknown) => {
    const log: string[] = [];
    transactions.push(log);
    return fn({ execute: fakeExecute(log), select: () => { throw new Error('unexpected select'); } });
  }),
}));
vi.mock('../services/providers.js', () => ({
  generateQueryEmbedding: vi.fn(async () => ({
    embedding: [0.1, 0.2],
    provider: 'google',
    modelName: 'gemini-embedding-001',
  })),
  generateQueryEmbeddings: vi.fn(),
}));

const { retrieveGroundedContext } = await import('../services/rag.js');
const { encryptApiKey, resolveProviderKey, withVaultSnapshot } = await import(
  '../services/vault.js'
);
const { assertChatRateAllowed, assertDemoChatAllowedFor } = await import(
  '../services/demo-quota.js'
);
const { toHistoryCitations } = await import('../services/citations.js');
const { fitsWholeContext, loadTenantMeta } = await import('../services/tenant-meta.js');
const { env } = await import('../config/env.js');

const USER = '00000000-0000-4000-8000-000000000001';
const tenantMeta = {
  activeDocumentCount: 1,
  scopedChunks: 120,
  scopedTokens: 9_000,
  embeddingProvider: 'google' as const,
  embeddingModel: 'gemini-embedding-001',
};

describe('retrieval transactions', () => {
  it('reads neighbours and small sections in one transaction after the search', async () => {
    transactions.length = 0;
    const result = await retrieveGroundedContext({
      userId: USER,
      query: 'What is the monthly fee?',
      tenantMeta,
    });

    expect(transactions).toEqual([['search'], ['neighbours', 'sections']]);
    const indexes = result.citations.map((c) => c.chunkId);
    expect(indexes).toEqual(expect.arrayContaining([chunkId(4), chunkId(7)]));
  });

  it('reads the document totals itself when the turn did not pass them', async () => {
    transactions.length = 0;
    await retrieveGroundedContext({ userId: USER, query: 'What is the monthly fee?' });
    expect(transactions[0]).toEqual(['tenant-meta']);
    expect(transactions).toHaveLength(3);
  });

  it('keeps the neighbours when the section read fails', async () => {
    transactions.length = 0;
    failing.sectionRead = true;
    try {
      const result = await retrieveGroundedContext({
        userId: USER,
        query: 'What is the monthly fee?',
        tenantMeta,
      });
      expect(transactions).toEqual([['search'], ['neighbours', 'sections'], ['neighbours']]);
      const ids = result.citations.map((c) => c.chunkId);
      expect(ids).toContain(chunkId(4));
      expect(ids).not.toContain(chunkId(7));
    } finally {
      failing.sectionRead = false;
    }
  });
});

describe('document totals', () => {
  it('maps the version totals and ignores an unknown embedding provider', async () => {
    const tx = {
      execute: async () => ({
        rows: [
          { active_docs: 3, scoped_chunks: 41, scoped_tokens: 2_000, emb_provider: 'cohere', emb_model: null },
        ],
      }),
    };
    const meta = await loadTenantMeta(tx as never, USER, undefined);
    expect(meta).toEqual({
      activeDocumentCount: 3,
      scopedChunks: 41,
      scopedTokens: 2_000,
      embeddingProvider: null,
      embeddingModel: null,
    });
    // 41 passages is one over the whole-context limit, however few tokens.
    expect(fitsWholeContext(meta)).toBe(false);
    expect(fitsWholeContext({ scopedChunks: 40, scopedTokens: 3_000 })).toBe(true);
  });
});

describe('stored keys for one request', () => {
  const snapshot = {
    userId: USER,
    keys: new Map([['openai', encryptApiKey('sk-stored-openai-key')]]),
  };

  it('resolves keys from the snapshot without opening a transaction', async () => {
    transactions.length = 0;
    const key = await withVaultSnapshot(snapshot, async () => {
      // Across awaits, as the graph's nodes run.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return resolveProviderKey(USER, 'openai');
    });
    expect(key).toEqual({ apiKey: 'sk-stored-openai-key', source: 'vault' });
    expect(transactions).toHaveLength(0);
  });

  it('prefers a key sent for this tab over the stored one', async () => {
    const key = await withVaultSnapshot(snapshot, () =>
      resolveProviderKey(USER, 'openai', { openai: 'sk-tab-key' })
    );
    expect(key).toEqual({ apiKey: 'sk-tab-key', source: 'session' });
  });

  it('treats a provider missing from the snapshot as having no stored key', async () => {
    transactions.length = 0;
    const key = await withVaultSnapshot(snapshot, () => resolveProviderKey(USER, 'anthropic'));
    expect(key?.source ?? null).not.toBe('vault');
    expect(transactions).toHaveLength(0);
  });

  it('never serves the snapshot to another user', async () => {
    transactions.length = 0;
    const other = '00000000-0000-4000-8000-000000000002';
    await expect(
      withVaultSnapshot(snapshot, () => resolveProviderKey(other, 'openai'))
    ).rejects.toThrow('unexpected select');
    // The other user's key was looked up in the database, under their tenant.
    expect(transactions).toHaveLength(1);
  });
});

describe('chat limits from the usage read when the turn starts', () => {
  const usage = { questionsLastMinute: 0, questionsLastDay: 1, demoTokensUsed: 0 };

  it('stops a burst of questions', () => {
    expect(() => assertChatRateAllowed(usage)).not.toThrow();
    expect(() =>
      assertChatRateAllowed({ ...usage, questionsLastMinute: env.CHAT_MAX_MESSAGES_PER_MINUTE })
    ).toThrow('very quickly');
  });

  it('stops shared-key use over the token or daily limit', () => {
    expect(() => assertDemoChatAllowedFor(usage)).not.toThrow();
    expect(() =>
      assertDemoChatAllowedFor({ ...usage, demoTokensUsed: env.DEMO_MAX_TOKENS_PER_USER })
    ).toThrow('Free demo token limit reached');
    // The count includes the question being asked, so the limit itself is allowed.
    expect(() =>
      assertDemoChatAllowedFor({ ...usage, questionsLastDay: env.DEMO_MAX_MESSAGES_PER_DAY })
    ).not.toThrow();
    expect(() =>
      assertDemoChatAllowedFor({ ...usage, questionsLastDay: env.DEMO_MAX_MESSAGES_PER_DAY + 1 })
    ).toThrow('Daily demo message limit reached');
  });
});

describe('chat history citations', () => {
  it('keep the excerpt and drop the full passage text', () => {
    const [citation] = toHistoryCitations([
      {
        index: 1,
        chunkId: chunkId(1),
        documentId: DOCUMENT,
        documentTitle: 'Contract',
        versionNumber: 1,
        pageNumber: 1,
        sectionPath: 'Fees',
        chunkType: 'text',
        excerpt: 'The monthly fee is…',
        content: 'The monthly fee is $100, payable in advance.',
        semanticScore: 0.8,
        lexicalScore: 0.2,
        rrfScore: 0.03,
      },
    ]);
    expect(citation?.excerpt).toBe('The monthly fee is…');
    expect(citation?.content).toBe('');
  });
});
