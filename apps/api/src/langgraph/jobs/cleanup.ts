import { and, eq, sql } from 'drizzle-orm';
import type { TenantDb } from '../../db/client.js';
import { jobs } from '../../db/schema.js';
import { running } from './run.js';
import type { JobRuntime } from './types.js';

/** Postgres codes for a missing table and a missing schema. */
const MISSING_CODES = new Set(['42P01', '3F000']);

/**
 * True only for "this table or schema does not exist", which is normal before
 * `pnpm db:push` and `pnpm db:setup-checkpoints` have run. Drizzle wraps
 * driver errors, so the cause is checked too.
 */
export function isMissingRelation(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; current instanceof Error && depth < 4; depth += 1) {
    if ('code' in current && typeof current.code === 'string' && MISSING_CODES.has(current.code)) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

/** Runs a query in a savepoint, so a missing table cannot abort the caller's transaction. */
async function tolerantly<T>(tx: TenantDb, empty: T, run: (inner: TenantDb) => Promise<T>): Promise<T> {
  try {
    return await tx.transaction((inner) => run(inner));
  } catch (error) {
    if (isMissingRelation(error)) {
      return empty;
    }
    throw error;
  }
}

/**
 * Inside the caller's delete transaction: ends every job that read or may
 * read this document and blanks what it kept (result and review hold facts and
 * quotes). Jobs do not record versions, so deleting any version of a
 * document does the same. Returns the job ids whose saved steps must go.
 */
export function scrubJobsOfDocument(tx: TenantDb, userId: string, documentId: string): Promise<string[]> {
  const pointer = JSON.stringify([documentId]);
  return tolerantly(tx, [], async (inner) => {
    const rows = await inner
      .update(jobs)
      .set({ status: 'cancelled', result: null, review: [], updatedAt: new Date() })
      .where(
        and(
          eq(jobs.userId, userId),
          sql`(${jobs.documentIds} @> ${pointer}::jsonb OR ${jobs.scopeDocumentIds} @> ${pointer}::jsonb)`
        )
      )
      .returning({ id: jobs.id });
    return rows.map((r) => r.id);
  });
}

/** Every job id of the user, read before the account row goes. */
export function listJobIds(tx: TenantDb, userId: string): Promise<string[]> {
  return tolerantly(tx, [], async (inner) => {
    const rows = await inner.select({ id: jobs.id }).from(jobs).where(eq(jobs.userId, userId));
    return rows.map((r) => r.id);
  });
}

/**
 * Stops the runs of these jobs on this process and deletes their saved steps.
 * A missing checkpoint schema means there is nothing to delete; any other
 * failure is thrown so it is never silently ignored.
 */
export async function removeJobThreads(runtime: JobRuntime, jobIds: string[]): Promise<void> {
  for (const id of jobIds) {
    running.get(id)?.abort();
  }
  for (const id of jobIds) {
    try {
      await runtime.checkpointer.deleteThread(id);
    } catch (error) {
      if (!isMissingRelation(error)) {
        throw error;
      }
    }
  }
}
