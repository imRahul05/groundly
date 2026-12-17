import { and, count, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { withTenantDb } from '../../db/client.js';
import { jobs } from '../../db/schema.js';
import { UserFacingError } from '../../lib/errors.js';

export type JobRow = typeof jobs.$inferSelect;
export type JobPatch = Partial<
  Pick<
    JobRow,
    | 'status'
    | 'documentIds'
    | 'fields'
    | 'total'
    | 'done'
    | 'estimate'
    | 'review'
    | 'result'
    | 'errorMessage'
  >
>;

export const JOB_STATUSES = [
  'planning',
  'awaiting_approval',
  'running',
  'awaiting_review',
  'done',
  'cancelled',
  'failed',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
const OPEN_STATUSES: JobStatus[] = ['planning', 'awaiting_approval', 'running', 'awaiting_review'];

/** Every read and write goes through the user's RLS and a `user_id` filter. */
export async function insertJob(
  userId: string,
  values: Pick<
    JobRow,
    'question' | 'modelId' | 'reasoning' | 'scopeDocumentIds' | 'fields'
  >
): Promise<JobRow> {
  return withTenantDb(userId, async (tx) => {
    const [recent] = await tx
      .select({ value: count() })
      .from(jobs)
      .where(and(eq(jobs.userId, userId), gte(jobs.createdAt, new Date(Date.now() - 60_000))));
    if (Number(recent?.value ?? 0) >= env.CHAT_MAX_MESSAGES_PER_MINUTE) {
      throw new UserFacingError('You are starting jobs very quickly. Wait a moment and try again.', 429);
    }
    const [row] = await tx.insert(jobs).values({ ...values, userId }).returning();
    if (!row) {
      throw new Error('Failed to create job');
    }
    return row;
  });
}

export async function findJob(userId: string, jobId: string): Promise<JobRow | null> {
  return withTenantDb(userId, async (tx) => {
    const [row] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.userId, userId)))
      .limit(1);
    return row ?? null;
  });
}

export async function updateJob(userId: string, jobId: string, patch: JobPatch): Promise<void> {
  await withTenantDb(userId, (tx) =>
    tx
      .update(jobs)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(jobs.id, jobId), eq(jobs.userId, userId)))
  );
}

/** Counts one finished document. Never above the total. */
export async function bumpDone(userId: string, jobId: string): Promise<void> {
  await withTenantDb(userId, (tx) =>
    tx
      .update(jobs)
      .set({ done: sql`LEAST(${jobs.total}, ${jobs.done} + 1)`, updatedAt: new Date() })
      .where(and(eq(jobs.id, jobId), eq(jobs.userId, userId)))
  );
}

/** Jobs that have not finished and read or will read this document. */
export async function openJobIdsForDocument(
  userId: string,
  documentId: string
): Promise<string[]> {
  const pointer = JSON.stringify([documentId]);
  const rows = await withTenantDb(userId, (tx) =>
    tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.userId, userId),
          inArray(jobs.status, OPEN_STATUSES),
          or(
            sql`${jobs.documentIds} @> ${pointer}::jsonb`,
            sql`${jobs.scopeDocumentIds} @> ${pointer}::jsonb`
          )
        )
      )
  );
  return rows.map((r) => r.id);
}

export function isOpen(status: string): boolean {
  return OPEN_STATUSES.some((s) => s === status);
}
