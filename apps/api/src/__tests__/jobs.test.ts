import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, pool, withTenantDb } from '../db/client.js';
import { jobs, users } from '../db/schema.js';
import { UserFacingError } from '../lib/errors.js';
import { getCheckpointer } from '../langgraph/jobs/checkpoints.js';
import { createJobSchema, resumeJobSchema } from '../langgraph/jobs/schemas.js';
import {
  cancelJob,
  cancelJobsForDocument,
  createJob,
  getJob,
  interruptRun,
  resumeJob,
  type JobRuntime,
  type JobView,
} from '../langgraph/jobs/service.js';
import {
  ANSWER_ID,
  FakeAnswerer,
  FakeHelper,
  fakeDocument,
  foundRecord,
  memoryDocuments,
  notStatedRecord,
  workerOutput,
  type FakeDocument,
} from '../langgraph/testing/fakes.js';

const FIELDS = [
  { name: 'notice period', meaning: 'days of notice', unit: 'days', alsoCalled: [] },
  { name: 'monthly fee', meaning: 'the recurring fee', unit: 'USD per month', alsoCalled: [] },
];
const FILLER = 'This long sentence of the contract must never be copied into a checkpoint.';

function titleOf(prompt: string): string {
  return /Document: (.*)/.exec(prompt)?.[1]?.trim() ?? '';
}

function docs(count: number): FakeDocument[] {
  return Array.from({ length: count }, (_, i) =>
    fakeDocument(`Lease ${i + 1}`, `${FILLER} Notice period is ${30 + i} days. Monthly fee is $${100 + i}.`)
  );
}

interface Rig {
  runtime: JobRuntime;
  helper: FakeHelper;
  answerer: FakeAnswerer;
  pending: Promise<unknown>[];
  settled: () => Promise<void>;
  workerCalls: (title: string) => number;
  hang: Set<string>;
}

function rig(documents: FakeDocument[]): Rig {
  const helper = new FakeHelper();
  const looker = new FakeHelper();
  looker.modelId = ANSWER_ID;
  looker.scripts.look = () => ({
    records: FIELDS.map((f) => ({ ...notStatedRecord(f.name), status: 'unclear' as const })),
  });
  const answerer = new FakeAnswerer();
  const pending: Promise<unknown>[] = [];
  const hang = new Set<string>();
  helper.scripts.worker = (prompt) => {
    const doc = documents.find((d) => d.title === titleOf(prompt));
    const text = doc?.passages[0]?.content ?? '';
    const quote = text.slice(text.indexOf('Notice period'));
    return {
      records: FIELDS.map((f) => foundRecord(f.name, quote)),
      isAmendment: false, ownTitle: '', parties: [],
      amends: [],
    };
  };
  const memory = memoryDocuments(documents);
  const runtime: JobRuntime = {
    checkpointer: getCheckpointer(),
    resolveModels: async () => ({ helper, looker, answerer, answerThinks: false, usesDemoKey: false }),
    documents: ({ signal }) => ({
      ...memory.access,
      loadWhole: async (id) => {
        const title = documents.find((d) => d.documentId === id)?.title ?? '';
        if (hang.has(title)) {
          await new Promise<void>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          });
        }
        return memory.access.loadWhole(id);
      },
    }),
    background: (job) => {
      pending.push(job);
    },
  };
  return {
    runtime,
    helper,
    answerer,
    pending,
    settled: async () => {
      await Promise.all(pending.splice(0));
    },
    workerCalls: (title) => (helper.prompts.worker ?? []).filter((p) => titleOf(p) === title).length,
    hang,
  };
}

async function threadExists(jobId: string): Promise<boolean> {
  const tuple = await getCheckpointer().getTuple({ configurable: { thread_id: jobId } });
  return tuple !== undefined;
}

async function until(check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition not reached');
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

describe('background jobs', () => {
  let up = false;
  const userIds: string[] = [];
  const threads: string[] = [];

  async function newUser(label: string): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      email: `job-${label}-${crypto.randomBytes(4).toString('hex')}@groundly.test`,
      name: `Job ${label}`,
      passwordHash: 'not-used',
    });
    userIds.push(id);
    return id;
  }

  async function start(userId: string, r: Rig, fields = FIELDS): Promise<JobView> {
    const job = await createJob({
      runtime: r.runtime,
      userId,
      sessionKeys: undefined,
      request: createJobSchema.parse({ question: 'Compare all leases', modelId: 'gemini-4-hydrogen', fields }),
    });
    threads.push(job.id);
    return job;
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

  it('validates requests', () => {
    expect(createJobSchema.safeParse({ question: '', modelId: 'x' }).success).toBe(false);
    expect(
      createJobSchema.safeParse({ question: 'q', modelId: 'x', fields: Array(7).fill(FIELDS[0]) }).success
    ).toBe(false);
    expect(resumeJobSchema.safeParse({ action: 'explode' }).success).toBe(false);
    expect(resumeJobSchema.safeParse({ action: 'cancel' }).success).toBe(true);
  });

  it('estimates, waits for approval, then reads every document and answers', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('flow');
    const r = rig(docs(3));

    const created = await start(user, r);
    expect(created.status).toBe('awaiting_approval');
    expect(created.total).toBe(3);
    expect(created.estimate?.documents).toBe(3);
    expect(created.estimate?.approxTokens).toBeGreaterThan(0);
    expect(r.helper.calls.worker ?? 0).toBe(0);
    expect(await threadExists(created.id)).toBe(true);

    const approved = await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'approve' },
    });
    expect(approved.status).toBe('running');
    await r.settled();

    const done = await getJob(user, created.id);
    expect(done.status).toBe('done');
    expect(done.done).toBe(3);
    expect(done.result?.answer).toContain('The fee is');
    expect(done.result?.totalTokens).toBeGreaterThan(0);
    expect(done.result?.citations.length).toBeGreaterThan(0);
    for (const doc of docs(3)) {
      expect(r.workerCalls(doc.title)).toBe(1);
    }
    expect(await threadExists(created.id)).toBe(false);
  });

  it('lets the user edit the field list when approving', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('edit');
    const r = rig(docs(2));
    const created = await start(user, r);
    await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'approve', fields: [FIELDS[1] ?? FIELDS[0]!] },
    });
    await r.settled();
    const prompt = r.helper.prompts.worker?.[0] ?? '';
    expect(prompt).toContain('monthly fee');
    expect(prompt).not.toContain('notice period');
    expect((await getJob(user, created.id)).fields).toHaveLength(1);
  });

  it('keeps no passage text, key or whole document in a checkpoint', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('state');
    const r = rig(docs(2));
    const created = await start(user, r);
    const tuple = await getCheckpointer().getTuple({ configurable: { thread_id: created.id } });
    const saved = JSON.stringify(tuple?.checkpoint.channel_values ?? {});
    expect(saved).not.toContain(FILLER);
    expect(saved.toLowerCase()).not.toContain('apikey');
    await cancelJob(r.runtime, user, created.id);
  });

  it('asks the user only when something is unclear, then continues', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('review');
    const documents = docs(2);
    const r = rig(documents);
    const good = r.helper.scripts.worker;
    r.helper.scripts.worker = (prompt, round) =>
      titleOf(prompt) === 'Lease 2'
        ? { records: [foundRecord('notice period', 'invented words'), notStatedRecord('monthly fee')], isAmendment: false, ownTitle: '', parties: [], amends: [] }
        : (good?.(prompt, round) ?? {});
    const created = await start(user, r);
    await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'approve' },
    });
    await r.settled();

    const waiting = await getJob(user, created.id);
    expect(waiting.status).toBe('awaiting_review');
    expect(waiting.review.join(' ')).toContain('Lease 2: "notice period" could not be read');
    expect(waiting.result).toBeNull();
    expect(r.answerer.requests).toHaveLength(0);
    expect(await threadExists(created.id)).toBe(true);

    await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'continue' },
    });
    await r.settled();
    const done = await getJob(user, created.id);
    expect(done.status).toBe('done');
    expect(r.answerer.requests).toHaveLength(1);
    // The documents were not read a second time after the review.
    expect(r.workerCalls('Lease 1')).toBe(1);
  });

  it('cancels at the approval question and removes the checkpoints', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('cancel');
    const r = rig(docs(2));
    const created = await start(user, r);
    const cancelled = await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'cancel' },
    });
    expect(cancelled.status).toBe('cancelled');
    expect(await threadExists(created.id)).toBe(false);
    expect(r.helper.calls.worker ?? 0).toBe(0);
    await expect(
      resumeJob({
        runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
        request: { action: 'approve' },
      })
    ).rejects.toBeInstanceOf(UserFacingError);
  });

  it('resumes after the process stops, without reading finished documents again', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('kill');
    const documents = docs(6);
    const r = rig(documents);
    // The last three never finish until the run is stopped.
    for (const title of ['Lease 4', 'Lease 5', 'Lease 6']) {
      r.hang.add(title);
    }
    const created = await start(user, r);
    await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'approve' },
    });
    await until(async () => (await getJob(user, created.id)).done >= 3);
    interruptRun(created.id);
    await r.settled();
    expect((await getJob(user, created.id)).status).toBe('failed');
    expect(await threadExists(created.id)).toBe(true);

    r.hang.clear();
    await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'continue' },
    });
    await r.settled();

    const done = await getJob(user, created.id);
    expect(done.status).toBe('done');
    for (const doc of documents) {
      expect(r.workerCalls(doc.title), doc.title).toBe(1);
    }
    expect(r.answerer.requests).toHaveLength(1);
    expect(await threadExists(created.id)).toBe(false);
  });

  it('lets only one of two parallel resumes run, and spends once', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('race');
    const documents = docs(3);
    const r = rig(documents);
    const created = await start(user, r);
    const attempt = () =>
      resumeJob({
        runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
        request: { action: 'approve' },
      });

    const outcomes = await Promise.allSettled([attempt(), attempt(), attempt()]);
    await r.settled();

    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const lost = outcomes.filter((o) => o.status === 'rejected');
    expect(lost).toHaveLength(2);
    for (const o of lost) {
      expect(o.reason).toMatchObject({ status: 409 });
    }
    expect((await getJob(user, created.id)).status).toBe('done');
    for (const doc of documents) {
      expect(r.workerCalls(doc.title)).toBe(1);
    }
    expect(r.answerer.requests).toHaveLength(1);
  });

  it('adds up tokens and cost across resumes', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('usage');
    const documents = docs(2);
    const r = rig(documents);
    const good = r.helper.scripts.worker;
    r.helper.scripts.worker = (prompt, round) =>
      titleOf(prompt) === 'Lease 2'
        ? workerOutput([foundRecord('notice period', 'invented words'), notStatedRecord('monthly fee')])
        : (good?.(prompt, round) ?? {});
    const created = await start(user, r);
    await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'approve' },
    });
    await r.settled();
    const rows = await withTenantDb(user, (tx) => tx.select({ usage: jobs.usage }).from(jobs).where(eq(jobs.id, created.id)));
    const afterWorkers = rows[0]?.usage.tokens ?? 0;
    expect(afterWorkers).toBeGreaterThan(0);

    await resumeJob({
      runtime: r.runtime, userId: user, jobId: created.id, sessionKeys: undefined,
      request: { action: 'continue' },
    });
    await r.settled();
    const done = await getJob(user, created.id);
    // Workers (3 calls) plus the answer, not just the last step.
    expect(done.result?.totalTokens).toBeGreaterThan(afterWorkers);
    expect(done.result?.totalTokens).toBe(3 * 1_050 + 4_700);
    expect(done.result?.costUsd).not.toBeNull();
  });

  it('never shows or touches another user\'s job or checkpoints', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const owner = await newUser('owner');
    const stranger = await newUser('stranger');
    const r = rig(docs(2));
    const created = await start(owner, r);

    await expect(getJob(stranger, created.id)).rejects.toMatchObject({ status: 404 });
    for (const action of ['approve', 'continue', 'cancel'] as const) {
      await expect(
        resumeJob({
          runtime: r.runtime, userId: stranger, jobId: created.id, sessionKeys: undefined,
          request: { action },
        })
      ).rejects.toMatchObject({ status: 404 });
    }
    await expect(cancelJob(r.runtime, stranger, created.id)).rejects.toMatchObject({ status: 404 });
    expect(await cancelJobsForDocument(r.runtime, stranger, 'any-doc')).toBe(0);
    expect(await threadExists(created.id)).toBe(true);
    const seen = await withTenantDb(stranger, (tx) => tx.select().from(jobs));
    expect(seen).toEqual([]);
    expect((await getJob(owner, created.id)).status).toBe('awaiting_approval');
    await cancelJob(r.runtime, owner, created.id);
  });

  it('cancels a job and drops its checkpoints when one of its documents is deleted', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('delete');
    const documents = docs(2);
    const r = rig(documents);
    const created = await start(user, r);
    expect(await threadExists(created.id)).toBe(true);

    const count = await cancelJobsForDocument(r.runtime, user, documents[0]?.documentId ?? '');

    expect(count).toBe(1);
    expect((await getJob(user, created.id)).status).toBe('cancelled');
    expect(await threadExists(created.id)).toBe(false);
  });

  it('stops with a clear message when there are no documents', async (ctx) => {
    if (!up) return ctx.skip('PostgreSQL is unreachable');
    const user = await newUser('empty');
    const r = rig([]);
    const created = await start(user, r);
    expect(created.status).toBe('failed');
    expect(created.errorMessage).toContain('No documents');
    expect(await threadExists(created.id)).toBe(false);
  });
});
