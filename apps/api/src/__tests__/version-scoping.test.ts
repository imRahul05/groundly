import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { chatRequestSchema } from '@groundly/shared';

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
import { retrieveGroundedContext } from '../services/rag.js';

describe('version-aware chat scoping', () => {
  it('accepts optional UUID versionIds in chatRequestSchema', () => {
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

  it('scopes loadSearchOutline to explicit ready versions when versionIds are provided', async () => {
    executedSql.length = 0;

    await loadSearchOutline({
      userId: USER,
      versionIds: [VERSION_1, VERSION_3],
    });
    expect(executedSql.length).toBeGreaterThan(0);
    for (const sqlText of executedSql) {
      expect(sqlText).toContain('dv.id = ANY');
      expect(sqlText).toContain("dv.status = 'ready'");
      expect(sqlText).not.toContain('dv.is_active = true');
    }
  });

  it('scopes retrieveGroundedContext full-context reads to pinned versionIds without touching is_active', async () => {
    executedSql.length = 0;

    const result = await retrieveGroundedContext({
      userId: USER,
      query: 'What changed between v1 and v3?',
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
});
