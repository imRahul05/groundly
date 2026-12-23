import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import {
  CHUNK_TYPES,
  chatRequestSchema,
  tokenUsageSchema,
  type DocumentVersionDiff,
} from '@groundly/shared';

const dialect = new PgDialect();
const executedSql: string[] = [];

const USER = '00000000-0000-4000-8000-000000000001';
const VERSION_1 = '00000000-0000-4000-8000-0000000000a1';
const VERSION_3 = '00000000-0000-4000-8000-0000000000a3';
const DOCUMENT_1 = '00000000-0000-4000-8000-0000000000d1';

function createFakeTx() {
  return {
    execute: async (query: SQL) => {
      const sqlText = dialect.sqlToQuery(query).sql;
      executedSql.push(sqlText);
      if (sqlText.includes('FROM document_versions dv')) {
        return {
          rows: [
            {
              active_docs: 2,
              scoped_chunks: 10,
              scoped_tokens: 500,
              emb_provider: 'google',
              emb_model: 'gemini-embedding-001',
            },
          ],
        };
      }
      if (sqlText.includes('jsonb_agg(s.section_path')) {
        return { rows: [] };
      }
      if (sqlText.includes('FROM document_chunks c')) {
        return {
          rows: [
            {
              chunk_id: '00000000-0000-4000-8000-000000000011',
              document_id: DOCUMENT_1,
              version_id: VERSION_1,
              chunk_index: 0,
              document_title: 'Policy',
              version_number: 1,
              page_number: 1,
              section_path: 'Coverage',
              chunk_type: 'text',
              content: 'Version 1 coverage terms.',
              token_count: 50,
              semantic_score: 0.85,
              lexical_score: 0.3,
              rrf_score: 0.03,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
}

vi.mock('../db/client.js', () => ({
  db: { execute: async () => ({ rows: [{ extversion: '0.8.0' }] }) },
  withTenantDb: async (
    _userId: string,
    fn: (tx: ReturnType<typeof createFakeTx>) => Promise<unknown>
  ) => fn(createFakeTx()),
}));

vi.mock('../services/providers.js', () => ({
  generateQueryEmbedding: vi.fn(async () => ({
    embedding: [0.1, 0.2, 0.3],
    provider: 'google',
    modelName: 'gemini-embedding-001',
  })),
  generateQueryEmbeddings: vi.fn(),
}));

import { loadTenantMeta } from '../services/tenant-meta.js';
import { loadSearchOutline } from '../services/search-outline.js';
import {
  retrieveGroundedContext,
  selectDiverseCandidates,
  type HybridCandidate,
} from '../services/rag.js';
import {
  formatVersionDiffOverview,
  isVersionComparisonQuery,
  normalizeVersionIds,
} from '../services/version-scope.js';

function makeCandidate(overrides: Partial<HybridCandidate>): HybridCandidate {
  return {
    chunkId: 'chunk-default',
    documentId: DOCUMENT_1,
    versionId: VERSION_1,
    chunkIndex: 0,
    documentTitle: 'Policy',
    versionNumber: 1,
    pageNumber: 1,
    sectionPath: 'Coverage',
    chunkType: CHUNK_TYPES.TEXT,
    content: 'Default clause text.',
    tokenCount: 40,
    semanticScore: 0.8,
    lexicalScore: 0.2,
    rrfScore: 0.02,
    ...overrides,
  };
}

describe('version-aware chat scoping', () => {
  it('accepts optional UUID versionIds in chatRequestSchema and scopeVersions in tokenUsageSchema', () => {
    const withVersions = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Compare v1 and v3' }],
      versionIds: [VERSION_1, VERSION_3],
    });
    expect(withVersions.success).toBe(true);

    const withoutVersions = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Summarize policy' }],
    });
    expect(withoutVersions.success).toBe(true);

    const withInvalidUuid = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Compare' }],
      versionIds: ['not-a-uuid'],
    });
    expect(withInvalidUuid.success).toBe(false);

    const persistedUsage = tokenUsageSchema.safeParse({
      inputTokens: 100,
      outputTokens: 50,
      reasoningTokens: 0,
      contextChunkTokens: 80,
      totalTokens: 150,
      contextWindow: 128_000,
      wasAbstained: false,
      modelId: 'gemini-2.5-flash',
      scopeVersionIds: [VERSION_1, VERSION_3],
      scopeVersions: [
        {
          versionId: VERSION_1,
          documentId: DOCUMENT_1,
          documentTitle: 'Policy',
          versionNumber: 1,
        },
        {
          versionId: VERSION_3,
          documentId: DOCUMENT_1,
          documentTitle: 'Policy',
          versionNumber: 3,
        },
      ],
    });
    expect(persistedUsage.success).toBe(true);
  });

  it('normalizes versionIds and detects comparison queries accurately', () => {
    expect(normalizeVersionIds([` ${VERSION_1} `, VERSION_3, VERSION_1, ''])).toEqual([
      VERSION_1,
      VERSION_3,
    ]);
    expect(isVersionComparisonQuery('What changed between v1 and v3?')).toBe(true);
    expect(isVersionComparisonQuery('Compare exclusions in v1 vs v3')).toBe(true);
    expect(isVersionComparisonQuery('What is the room rent limit?')).toBe(false);
  });

  it('keeps loadTenantMeta locked to dv.is_active = true by default and scopes to dv.id = ANY when versionIds are given', async () => {
    executedSql.length = 0;
    const tx = createFakeTx();

    await loadTenantMeta(tx as never, USER);
    const defaultSql = executedSql.at(-1) ?? '';
    expect(defaultSql).toContain('dv.is_active = true');
    expect(defaultSql).not.toContain('dv.id = ANY');

    await loadTenantMeta(tx as never, USER, undefined, [VERSION_1, VERSION_3]);
    const versionedSql = executedSql.at(-1) ?? '';
    expect(versionedSql).toContain('dv.id = ANY');
    expect(versionedSql).toContain("dv.status = 'ready'");
    expect(versionedSql).not.toContain('dv.is_active = true');
  });

  it('scopes loadSearchOutline to explicit ready versions grouped by version_number', async () => {
    executedSql.length = 0;

    await loadSearchOutline({
      userId: USER,
      versionIds: [VERSION_1, VERSION_3],
    });
    expect(executedSql.length).toBeGreaterThan(0);
    for (const sqlText of executedSql) {
      expect(sqlText).toContain('dv.id = ANY');
      expect(sqlText).toContain("dv.status = 'ready'");
      expect(sqlText).toContain('dv.version_number');
      expect(sqlText).not.toContain('dv.is_active = true');
    }
  });

  it('scopes retrieveGroundedContext reads to pinned versionIds without touching is_active', async () => {
    executedSql.length = 0;

    const result = await retrieveGroundedContext({
      userId: USER,
      query: 'What is the room rent limit?',
      versionIds: [VERSION_1, VERSION_3],
    });

    expect(result.shouldAbstain).toBe(false);
    expect(result.citations.length).toBeGreaterThanOrEqual(1);
    const dataQueries = executedSql.filter(
      (s) => s.includes('FROM document_versions dv') || s.includes('FROM document_chunks c')
    );
    expect(dataQueries.length).toBeGreaterThanOrEqual(2);
    for (const sqlText of dataQueries) {
      expect(sqlText).toContain('dv.id = ANY');
      expect(sqlText).toContain("dv.status = 'ready'");
      expect(sqlText).not.toContain('dv.is_active = true');
    }
  });

  it('balances chunks across versions of the same large document and keeps identical unchanged clauses from both versions', () => {
    // v3 scores higher on every single chunk than v1, all sharing DOCUMENT_1.
    const v3Chunks = Array.from({ length: 6 }, (_, i) =>
      makeCandidate({
        chunkId: `v3-${i}`,
        documentId: DOCUMENT_1,
        versionId: VERSION_3,
        versionNumber: 3,
        content: i === 0 ? 'Waiting period is 36 months for pre-existing diseases.' : `Version 3 unique clause ${i}`,
        rrfScore: 0.05 - i * 0.002,
      })
    );
    const v1Chunks = Array.from({ length: 4 }, (_, i) =>
      makeCandidate({
        chunkId: `v1-${i}`,
        documentId: DOCUMENT_1,
        versionId: VERSION_1,
        versionNumber: 1,
        // Chunk 0 has identical text to v3-0 (unchanged clause)
        content: i === 0 ? 'Waiting period is 36 months for pre-existing diseases.' : `Version 1 unique clause ${i}`,
        rrfScore: 0.02 - i * 0.002,
      })
    );

    const { selected } = selectDiverseCandidates(
      [...v3Chunks, ...v1Chunks],
      6,
      5_000,
      new Set(),
      { groupByVersion: true }
    );

    const selectedV1 = selected.filter((c) => c.versionId === VERSION_1);
    const selectedV3 = selected.filter((c) => c.versionId === VERSION_3);
    // Neither version crowds out the other despite sharing DOCUMENT_1
    expect(selectedV1.length).toBeGreaterThanOrEqual(2);
    expect(selectedV3.length).toBeGreaterThanOrEqual(2);
    // Identical unchanged clause is preserved in BOTH versions
    expect(selected.some((c) => c.chunkId === 'v1-0')).toBe(true);
    expect(selected.some((c) => c.chunkId === 'v3-0')).toBe(true);
  });

  it('formats a bounded deterministic version diff overview for large-document comparisons', () => {
    const diff: DocumentVersionDiff = {
      documentId: DOCUMENT_1,
      documentTitle: 'Optima Secure Policy',
      fromVersion: { id: VERSION_1, versionNumber: 1, pageCount: 69, createdAt: '2026-01-01T00:00:00Z' },
      toVersion: { id: VERSION_3, versionNumber: 3, pageCount: 72, createdAt: '2026-06-01T00:00:00Z' },
      summary: {
        addedLines: 1,
        removedLines: 1,
        modifiedLines: 1,
        unchangedLines: 120,
        totalChanges: 3,
      },
      hunks: [
        {
          sectionPath: 'Waiting Periods',
          fromPage: 14,
          toPage: 14,
          lines: [
            {
              kind: 'modified',
              previousText: 'PED waiting period is 48 months.',
              text: 'PED waiting period is 36 months.',
              fromLine: 10,
              toLine: 10,
            },
            {
              kind: 'added',
              text: 'No-claim bonus doubles up to 100%.',
              toLine: 11,
            },
            {
              kind: 'removed',
              text: 'Legacy room-rent sublimit applies.',
              fromLine: 12,
            },
          ],
        },
      ],
      truncated: false,
    };

    const overview = formatVersionDiffOverview(diff, 2_000);
    expect(overview).toContain('Optima Secure Policy');
    expect(overview).toContain('v1 -> v3');
    expect(overview).toContain('Waiting Periods (p.14)');
    expect(overview).toContain('48 months');
    expect(overview).toContain('36 months');
    expect(overview.length).toBeLessThanOrEqual(2_000);
  });
});
