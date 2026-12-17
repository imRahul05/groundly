import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, pool, withTenantDb } from '../db/client.js';
import { users } from '../db/schema.js';
import { CHECKPOINT_SCHEMA, getCheckpointer } from '../langgraph/jobs/checkpoints.js';
import { isMissingRelation, removeJobThreads, scrubJobsOfDocument } from '../langgraph/jobs/cleanup.js';
import { createJobSchema } from '../langgraph/jobs/schemas.js';
import { createJob, resumeJob, type JobRuntime } from '../langgraph/jobs/service.js';
import { findJob, updateJob } from '../langgraph/jobs/store.js';
import { deleteAccountData } from '../services/account-deletion.js';
import {
  ANSWER_ID,
  FakeAnswerer,
  FakeHelper,
  fakeDocument,
  foundRecord,
  memoryDocuments,
  notStatedRecord,
} from '../langgraph/testing/fakes.js';

const FIELDS = [{ name: 'monthly fee', meaning: 'the recurring fee', unit: 'USD per month', alsoCalled: [] }];
const DOCS = [fakeDocument('Lease 1', 'Monthly fee is $100.'), fakeDocument('Lease 2', 'Monthly fee is $200.')];

function rig(options: { gate?: Promise<void> } = {}) {
  const helper = new FakeHelper();
  const looker = new FakeHelper();
  looker.modelId = ANSWER_ID;
  looker.scripts.look = () => ({ records: [{ ...notStatedRecord('monthly fee'), status: 'unclear' as const }] });
  helper.scripts.worker = () => ({
    records: [foundRecord('monthly fee', 'Monthly fee is $100.')],
    isAmendment: false, ownTitle: '', parties: [], amends: [],
  });
  const memory = memoryDocuments(DOCS);
  const pending: Promise<unknown>[] = [];
  const runtime: JobRuntime = {
    checkpointer: getCheckpointer(),
    resolveModels: async () => ({ helper, looker, answerer: new FakeAnswerer(), answerThinks: false, usesDemoKey: false }),
    documents: () => ({
      ...memory.access,
      loadWhole: async (id) => {
        await options.gate;
        return memory.access.loadWhole(id);
      },
    }),
    background: (job) => {
      pending.push(job);
    },
  };
  return { runtime, settled: () => Promise.all(pending.splice(0)) };
}

/** Rows of this thread in every table of the checkpoint schema. */
async function checkpointRows(threadId: string): Promise<number> {
  const tables = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
     WHERE table_schema = $1 AND column_name = 'thread_id'`,
    [CHECKPOINT_SCHEMA]
  );
  expect(tables.rows.length).toBeGreaterThan(0);
  let total = 0;
  for (const { table_name: table } of tables.rows) {
    const result = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM "${CHECKPOINT_SCHEMA}"."${table}" WHERE thread_id = $1`,
      [threadId]
    );
    total += Number(result.rows[0]?.n ?? 0);
  }
  return total;
}

async function reachable(): Promise<boolean> {
  try {
    await db.select().from(users).limit(1);
    await getCheckpointer().getTuple({ configurable: { thread_id: crypto.randomUUID() } });
    return true;
  } catch {
    return false;
  }
}

describe('deleting data removes job steps too', () => {
  let up = false;
  const userIds: string[] = [];
  const threads: string[] = [];

  async function newUser(): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      email: `del-${crypto.randomBytes(4).toString('hex')}@groundly.test`,
      name: 'Deletion',
      passwordHash: 'not-used',
    });
    userIds.push(id);
    return id;
  }

  async function startJob(userId: string, runtime: JobRuntime): Promise<string> {
    const job = await createJob({
      runtime,
      userId,
      sessionKeys: undefined,
      request: createJobSchema.parse({ question: 'Compare all leases', modelId: 'gemini-4-hydrogen', fields: FIELDS }),
    });
    threads.push(job.id);
    return job.id;
  }

  beforeAll(async () => {
    up = await reachable();
  }, 30_000);

  afterAll(async () => {
    if (up) {
      for (const id of threads) {
        await getCheckpointer().deleteThread(id).catch(() => undefined);
      }
      for (const id of userIds) {
        await db.delete(users).where(eq(users.id, id)).catch(() => undefined);
      }
      await getCheckpointer().end();
    }
    await pool.end();
  }, 30_000);

  it('account deletion removes every checkpoint row of the user\'s jobs', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser();
    const r = rig();
    const first = await startJob(user, r.runtime);
    const second = await startJob(user, r.runtime);
    expect(await checkpointRows(first)).toBeGreaterThan(0);

    await deleteAccountData(user, r.runtime);

    expect(await checkpointRows(first)).toBe(0);
    expect(await checkpointRows(second)).toBe(0);
    expect(await db.select().from(users).where(eq(users.id, user))).toHaveLength(0);
  });

  it('keeps the account when the saved steps cannot be removed, but not when the schema is missing', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser();
    const r = rig();
    const id = await startJob(user, r.runtime);
    const failing = (error: Error): JobRuntime => ({
      ...r.runtime,
      checkpointer: Object.assign(Object.create(r.runtime.checkpointer), {
        deleteThread: async () => {
          throw error;
        },
      }),
    });

    await expect(deleteAccountData(user, failing(new Error('connection reset')))).rejects.toThrow('connection reset');
    expect(await db.select().from(users).where(eq(users.id, user))).toHaveLength(1);
    expect(await checkpointRows(id)).toBeGreaterThan(0);

    const missing = Object.assign(new Error('relation does not exist'), { code: '42P01' });
    expect(isMissingRelation(missing)).toBe(true);
    expect(isMissingRelation(new Error('relation does not exist'))).toBe(false);
    await deleteAccountData(user, failing(missing));
    expect(await db.select().from(users).where(eq(users.id, user))).toHaveLength(0);
  });

  it('deleting a document blanks the result and review of a finished job and drops open threads', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser();
    const r = rig();
    const open = await startJob(user, r.runtime);
    const finished = await startJob(user, r.runtime);
    await resumeJob({ runtime: r.runtime, userId: user, jobId: finished, request: { action: 'approve' }, sessionKeys: undefined });
    await r.settled();
    await updateJob(user, finished, { status: 'done', result: { answer: 'Lease 1 costs $100', citations: [], totalTokens: 1, costUsd: 0 }, review: ['quote from Lease 1'] });
    const documentId = DOCS[0]?.documentId ?? '';
    expect((await findJob(user, open))?.documentIds).toContain(documentId);

    const ids = await withTenantDb(user, (tx) => scrubJobsOfDocument(tx, user, documentId));
    await removeJobThreads(r.runtime, ids);

    expect(ids.sort()).toEqual([open, finished].sort());
    const row = await findJob(user, finished);
    expect(row?.result).toBeNull();
    expect(row?.review).toEqual([]);
    expect(row?.status).toBe('cancelled');
    expect(await checkpointRows(open)).toBe(0);
    expect(await checkpointRows(finished)).toBe(0);
  });

  it('leaves a job that never read the document alone, and a failure inside the transaction rolls the scrub back', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser();
    const r = rig();
    const id = await startJob(user, r.runtime);
    const ids = await withTenantDb(user, (tx) => scrubJobsOfDocument(tx, user, crypto.randomUUID()));
    expect(ids).toEqual([]);
    expect((await findJob(user, id))?.status).toBe('awaiting_approval');

    const documentId = DOCS[0]?.documentId ?? '';
    await expect(
      withTenantDb(user, async (tx) => {
        await scrubJobsOfDocument(tx, user, documentId);
        throw new Error('delete failed later');
      })
    ).rejects.toThrow('delete failed later');
    expect((await findJob(user, id))?.status).toBe('awaiting_approval');
  });

  it('a step that finishes after its job was cancelled leaves no checkpoint and does not revive the job', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const r = rig({ gate });
    const id = await startJob(user, r.runtime);
    await resumeJob({ runtime: r.runtime, userId: user, jobId: id, request: { action: 'approve' }, sessionKeys: undefined });

    // Another server cancels the job and removes its steps while workers still read.
    await updateJob(user, id, { status: 'cancelled' });
    await getCheckpointer().deleteThread(id);
    release();
    await r.settled();

    expect(await checkpointRows(id)).toBe(0);
    expect((await findJob(user, id))?.status).toBe('cancelled');
  });
});
