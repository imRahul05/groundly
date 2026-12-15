import crypto from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { env } from '../config/env.js';
import { db, pool, withTenantDb } from '../db/client.js';
import { documents, users } from '../db/schema.js';
import { isOwnedStoragePath } from '../services/storage.js';

const EXPECTED_RLS_TABLES = [
  'user_api_keys',
  'documents',
  'document_versions',
  'document_chunks',
  'conversations',
  'messages',
] as const;

const roleRowSchema = z.object({
  current_user: z.string(),
  rolbypassrls: z.boolean(),
});

const tableRlsRowSchema = z.object({
  relname: z.string(),
  relrowsecurity: z.boolean(),
  relforcerowsecurity: z.boolean(),
});

const documentIdRowSchema = z.object({
  id: z.string().uuid(),
});

async function isDatabaseReachable(): Promise<boolean> {
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

describe('Storage path ownership validation (isOwnedStoragePath)', () => {
  const bucket = env.NEON_STORAGE_BUCKET;
  const ownerUserId = '11111111-1111-4111-8111-111111111111';
  const otherUserId = '22222222-2222-4222-8222-222222222222';
  const objectUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  it('accepts valid owned S3 paths with allowed document extensions', () => {
    for (const ext of ['.pdf', '.docx', '.md', '.txt', '.csv']) {
      const validPath = `s3://${bucket}/${ownerUserId}/${objectUuid}${ext}`;
      expect(isOwnedStoragePath(validPath, ownerUserId)).toBe(true);
    }
  });

  it('rejects cross-tenant userId paths', () => {
    const otherTenantPath = `s3://${bucket}/${otherUserId}/${objectUuid}.pdf`;
    expect(isOwnedStoragePath(otherTenantPath, ownerUserId)).toBe(false);
  });

  it('rejects path traversal attempts containing ".." or nested slashes', () => {
    const parentTraversal = `s3://${bucket}/${ownerUserId}/../${otherUserId}/${objectUuid}.pdf`;
    const dotDotFilename = `s3://${bucket}/${ownerUserId}/${objectUuid}..pdf`;
    const nestedSubpath = `s3://${bucket}/${ownerUserId}/nested/${objectUuid}.pdf`;

    expect(isOwnedStoragePath(parentTraversal, ownerUserId)).toBe(false);
    expect(isOwnedStoragePath(dotDotFilename, ownerUserId)).toBe(false);
    expect(isOwnedStoragePath(nestedSubpath, ownerUserId)).toBe(false);
  });

  it('rejects paths pointing to a different S3 bucket', () => {
    const wrongBucketPath = `s3://other-untrusted-bucket/${ownerUserId}/${objectUuid}.pdf`;
    expect(isOwnedStoragePath(wrongBucketPath, ownerUserId)).toBe(false);
  });

  it('rejects disallowed file extensions and malformed filenames', () => {
    expect(
      isOwnedStoragePath(`s3://${bucket}/${ownerUserId}/${objectUuid}.exe`, ownerUserId)
    ).toBe(false);
    expect(
      isOwnedStoragePath(`s3://${bucket}/${ownerUserId}/${objectUuid}.html`, ownerUserId)
    ).toBe(false);
    expect(
      isOwnedStoragePath(`s3://${bucket}/${ownerUserId}/not-a-uuid.pdf`, ownerUserId)
    ).toBe(false);
    expect(
      isOwnedStoragePath(`/tmp/${ownerUserId}/${objectUuid}.pdf`, ownerUserId)
    ).toBe(false);
  });
});

describe('PostgreSQL Row-Level Security (RLS) live enforcement', () => {
  afterAll(async () => {
    await pool.end();
  }, 15_000);

  it(
    'verifies NOBYPASSRLS role, FORCE RLS on all 6 tenant tables, and cross-tenant isolation without WHERE user_id',
    async (ctx) => {
    const reachable = await isDatabaseReachable();
    if (!reachable) {
      // Guarded cleanly for offline CI environments without a live PostgreSQL instance
      // Reported as skipped, so a run without a database never looks verified.
      ctx.skip('PostgreSQL is unreachable');
      return;
    }

    // 1. Verify runtime DB role cannot bypass RLS
    const roleResult = await db.execute(sql`
      SELECT current_user, r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);
    const roleRow = roleRowSchema.parse(roleResult.rows[0]);
    expect(roleRow.rolbypassrls).toBe(false);

    // 2. Verify all 6 tenant tables have RLS enabled AND forced
    const rlsResult = await db.execute(sql`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN (
          'user_api_keys',
          'documents',
          'document_versions',
          'document_chunks',
          'conversations',
          'messages'
        )
    `);
    const tableRows = z.array(tableRlsRowSchema).parse(rlsResult.rows);
    expect(tableRows).toHaveLength(EXPECTED_RLS_TABLES.length);

    for (const tableName of EXPECTED_RLS_TABLES) {
      const found = tableRows.find((r) => r.relname === tableName);
      expect(found, `Missing RLS metadata for table ${tableName}`).toBeDefined();
      expect(found?.relrowsecurity).toBe(true);
      expect(found?.relforcerowsecurity).toBe(true);
    }

    // 3. Verify live cross-tenant isolation on `documents` without a WHERE user_id clause
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const insertedDocId = crypto.randomUUID();
    const runNonce = crypto.randomBytes(4).toString('hex');

    try {
      await db.insert(users).values([
        {
          id: tenantA,
          email: `rls-test-a-${runNonce}@groundly.test`,
          name: 'RLS Test Tenant A',
          passwordHash: 'test-hash-not-used',
        },
        {
          id: tenantB,
          email: `rls-test-b-${runNonce}@groundly.test`,
          name: 'RLS Test Tenant B',
          passwordHash: 'test-hash-not-used',
        },
      ]);

      await withTenantDb(tenantA, async (tx) => {
        await tx.insert(documents).values({
          id: insertedDocId,
          userId: tenantA,
          title: 'Tenant A Confidential Contract',
          canonicalFilename: `tenant-a-rls-${runNonce}.pdf`,
          mimeType: 'application/pdf',
        });
      });

      // Query documents inside Tenant B's RLS context WITHOUT any WHERE user_id filter
      const tenantBVisible = await withTenantDb(tenantB, async (tx) => {
        const res = await tx.execute(sql`SELECT id FROM documents`);
        return z.array(documentIdRowSchema).parse(res.rows);
      });
      expect(tenantBVisible).toHaveLength(0);

      // Query documents inside Tenant A's RLS context WITHOUT any WHERE user_id filter
      const tenantAVisible = await withTenantDb(tenantA, async (tx) => {
        const res = await tx.execute(sql`SELECT id FROM documents`);
        return z.array(documentIdRowSchema).parse(res.rows);
      });
      expect(tenantAVisible).toHaveLength(1);
      expect(tenantAVisible[0]?.id).toBe(insertedDocId);
    } finally {
      // Clean up all temporary rows under their respective tenant contexts so zero residue remains
      await withTenantDb(tenantA, async (tx) => {
        await tx.delete(documents).where(eq(documents.id, insertedDocId));
        await tx.delete(users).where(eq(users.id, tenantA));
      }).catch(() => undefined);

      await withTenantDb(tenantB, async (tx) => {
        await tx.delete(users).where(eq(users.id, tenantB));
      }).catch(() => undefined);
    }
    },
    30_000
  );
});
