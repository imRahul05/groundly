import { Command, type BaseCheckpointSaver } from '@langchain/langgraph';
import type { CitationItem } from '@groundly/shared';
import { withTenantDb } from '../../db/client.js';
import type { JobEstimate, JobFieldSpec, JobResult } from '../../db/schema.js';
import { UserFacingError } from '../../lib/errors.js';
import { hydrateCitations } from '../../services/citations.js';
import {
  assertDemoChatAllowed,
  reserveDemoTokens,
  settleDemoTokens,
} from '../../services/demo-quota.js';
import type { SessionKeyOverrides } from '../../services/vault.js';
import { GRAPH_RECURSION_LIMIT, GRAPH_TIMEOUT_MS, WORKER_CONCURRENCY } from '../config.js';
import { UsageLedger } from '../ledger.js';
import type { AnswerModel, DocumentAccess, HelperModel } from '../ports.js';
import { buildJobGraph } from './graph.js';
import type { JobStateType, JobUpdate } from './state.js';
import {
  interruptSchema,
  type CreateJobRequest,
  type Decision,
  type ResumeJobRequest,
} from './schemas.js';
import {
  bumpDone,
  findJob,
  insertJob,
  isOpen,
  openJobIdsForDocument,
  updateJob,
  type JobRow,
} from './store.js';

export interface JobModels {
  answerer: AnswerModel;
  helper: HelperModel;
  answerThinks: boolean;
  /** Demo jobs spend the shared budget, so they are booked and settled. */
  usesDemoKey: boolean;
}

/** Everything a job needs from outside, so tests can supply fakes. */
export interface JobRuntime {
  checkpointer: BaseCheckpointSaver;
  resolveModels(params: {
    userId: string;
    modelId: string;
    reasoning: CreateJobRequest['reasoningEffort'];
    sessionKeys: SessionKeyOverrides | undefined;
  }): Promise<JobModels>;
  documents(params: {
    userId: string;
    documentIds: string[] | undefined;
    sessionKeys: SessionKeyOverrides | undefined;
    signal: AbortSignal;
  }): DocumentAccess;
  /** Runs a long step after the response was sent. */
  background(job: Promise<unknown>): void;
}

export interface JobView {
  id: string;
  status: string;
  question: string;
  done: number;
  total: number;
  fields: JobFieldSpec[];
  estimate: JobEstimate | null;
  /** Conflicts and unclear items waiting for the user. */
  review: string[];
  result: (Omit<JobResult, 'citations'> & { citations: CitationItem[] }) | null;
  errorMessage: string | null;
}

/** Steps being run by this process; cancel aborts them. */
const running = new Map<string, AbortController>();

/** Booked for the steps after the workers, which are small. */
const WRITE_STEP_RESERVATION_TOKENS = 20_000;

async function toView(userId: string, row: JobRow): Promise<JobView> {
  let result: JobView['result'] = null;
  if (row.result) {
    const stored = row.result;
    const [citations] = await withTenantDb(userId, (tx) =>
      hydrateCitations(tx, userId, [stored.citations])
    );
    result = { ...stored, citations: citations ?? [] };
  }
  return {
    id: row.id,
    status: row.status,
    question: row.question,
    done: row.done,
    total: row.total,
    fields: row.fields,
    estimate: row.estimate,
    review: row.review,
    result,
    errorMessage: row.errorMessage,
  };
}

async function requireJob(userId: string, jobId: string): Promise<JobRow> {
  const row = await findJob(userId, jobId);
  if (!row) {
    throw new UserFacingError('Job not found', 404);
  }
  return row;
}

/** Drops the saved steps of a job. Only called after the job was found. */
async function dropThread(runtime: JobRuntime, jobId: string): Promise<void> {
  await runtime.checkpointer.deleteThread(jobId);
}

type StepInput =
  | { kind: 'start'; update: JobUpdate }
  | { kind: 'resume'; decision: Decision }
  /** Picks up from the last checkpoint after a failure or a restart. */
  | { kind: 'restart' };

/**
 * Runs the graph until it finishes or pauses, then records where it stopped.
 * A step that fails keeps its checkpoint, so `continue` can pick it up again.
 */
async function runStep(params: {
  runtime: JobRuntime;
  userId: string;
  job: JobRow;
  models: JobModels;
  sessionKeys: SessionKeyOverrides | undefined;
  input: StepInput;
  reservation: number;
}): Promise<void> {
  const { runtime, userId, job, models, input } = params;
  const abort = new AbortController();
  running.set(job.id, abort);
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(GRAPH_TIMEOUT_MS)]);
  const ledger = new UsageLedger();
  const graph = buildJobGraph(
    {
      helper: models.helper,
      answerer: models.answerer,
      answerThinks: models.answerThinks,
      documents: runtime.documents({
        userId,
        documentIds: job.scopeDocumentIds.length > 0 ? job.scopeDocumentIds : undefined,
        sessionKeys: params.sessionKeys,
        signal,
      }),
      ledger,
      signal,
      onProgress: () => bumpDone(userId, job.id),
    },
    runtime.checkpointer
  );
  const config = {
    configurable: { thread_id: job.id },
    maxConcurrency: WORKER_CONCURRENCY,
    recursionLimit: GRAPH_RECURSION_LIMIT,
    signal,
  };

  try {
    if (input.kind === 'start') {
      await graph.invoke(input.update, config);
    } else if (input.kind === 'resume') {
      await graph.invoke(new Command({ resume: input.decision }), config);
    } else {
      await graph.invoke(null, config);
    }
    const snapshot = await graph.getState({ configurable: { thread_id: job.id } });
    const state: JobStateType = snapshot.values;
    const interrupted = snapshot.tasks
      .flatMap((task) => task.interrupts)
      .map((item) => interruptSchema.safeParse(item.value))
      .find((parsed) => parsed.success)?.data;
    const totals = ledger.totals();
    const tokens = totals.answerTokens + totals.helperTokens;
    const cost =
      totals.answerCostUsd === null || totals.helperCostUsd === null
        ? null
        : totals.answerCostUsd + totals.helperCostUsd;
    console.info(
      `[langgraph-job] step=${interrupted?.kind ?? 'finished'} documents=${state.documents.length} workers=${totals.workerCalls} workerRetries=${state.workerRetries} helperCalls=${totals.helperCalls} answerCalls=${totals.answerCalls} tokens=${tokens}`
    );

    if (state.failure) {
      await updateJob(userId, job.id, { status: 'failed', errorMessage: state.failure });
      await dropThread(runtime, job.id);
    } else if (state.cancelled) {
      await updateJob(userId, job.id, { status: 'cancelled' });
      await dropThread(runtime, job.id);
    } else if (interrupted?.kind === 'approval') {
      await updateJob(userId, job.id, {
        status: 'awaiting_approval',
        documentIds: state.documents.map((d) => d.documentId),
        fields: state.fields,
        total: state.documents.length,
        estimate: state.estimate,
      });
    } else if (interrupted?.kind === 'review') {
      await updateJob(userId, job.id, { status: 'awaiting_review', review: interrupted.items });
    } else if (state.answer) {
      // The result is saved before the checkpoints go; a crash in between
      // leaves a finished job and a harmless thread that cancel can still drop.
      await updateJob(userId, job.id, {
        status: 'done',
        done: state.documents.length,
        review: [],
        result: {
          answer: state.answer,
          citations: state.citations,
          totalTokens: tokens,
          costUsd: cost,
        },
      });
      await dropThread(runtime, job.id);
    }
    await settle(models, userId, params.reservation, tokens);
  } catch (error) {
    const current = await findJob(userId, job.id);
    // A cancelled job keeps the status cancel gave it.
    if (current && current.status !== 'cancelled') {
      await updateJob(userId, job.id, {
        status: 'failed',
        errorMessage: signal.aborted
          ? 'The job took too long or was stopped. Resume it to continue.'
          : 'The job stopped because of an error. Resume it to continue.',
      });
    }
    const totals = ledger.totals();
    await settle(models, userId, params.reservation, totals.answerTokens + totals.helperTokens);
    console.error(`[langgraph-job] step failed: ${error instanceof Error ? error.name : 'error'}`);
  } finally {
    running.delete(job.id);
  }
}

async function settle(
  models: JobModels,
  userId: string,
  reservation: number,
  actualTokens: number
): Promise<void> {
  if (models.usesDemoKey && reservation > 0) {
    await settleDemoTokens(userId, reservation, actualTokens);
  }
}

async function reserve(models: JobModels, userId: string, tokens: number): Promise<number> {
  if (!models.usesDemoKey) {
    return 0;
  }
  await reserveDemoTokens(userId, tokens);
  return tokens;
}

/** Starts a job and runs it to the approval question. */
export async function createJob(params: {
  runtime: JobRuntime;
  userId: string;
  request: CreateJobRequest;
  sessionKeys: SessionKeyOverrides | undefined;
}): Promise<JobView> {
  const { runtime, userId, request } = params;
  const models = await runtime.resolveModels({
    userId,
    modelId: request.modelId,
    reasoning: request.reasoningEffort,
    sessionKeys: params.sessionKeys,
  });
  if (models.usesDemoKey) {
    await assertDemoChatAllowed(userId);
  }
  const job = await insertJob(userId, {
    question: request.question,
    modelId: request.modelId,
    reasoning: request.reasoningEffort,
    scopeDocumentIds: request.documentIds ?? [],
    fields: request.fields ?? [],
  });
  const reservation = await reserve(models, userId, WRITE_STEP_RESERVATION_TOKENS);
  await runStep({
    runtime,
    userId,
    job,
    models,
    sessionKeys: params.sessionKeys,
    input: { kind: 'start', update: { question: request.question, fields: request.fields ?? [] } },
    reservation,
  });
  return toView(userId, await requireJob(userId, job.id));
}

export async function getJob(userId: string, jobId: string): Promise<JobView> {
  return toView(userId, await requireJob(userId, jobId));
}

/** Cancels a job and removes its saved steps. Safe to call twice. */
export async function cancelJob(runtime: JobRuntime, userId: string, jobId: string): Promise<void> {
  const job = await requireJob(userId, jobId);
  if (isOpen(job.status)) {
    await updateJob(userId, jobId, { status: 'cancelled' });
  }
  running.get(jobId)?.abort();
  await dropThread(runtime, jobId);
}

/** Cancels every unfinished job that reads this document. */
export async function cancelJobsForDocument(
  runtime: JobRuntime,
  userId: string,
  documentId: string
): Promise<number> {
  const ids = await openJobIdsForDocument(userId, documentId);
  for (const id of ids) {
    await cancelJob(runtime, userId, id);
  }
  return ids.length;
}

function decisionOf(request: ResumeJobRequest): Decision {
  return request.action === 'approve'
    ? { action: 'approve', fields: request.fields }
    : { action: request.action };
}

/**
 * Approve, continue after a review or a failure, or cancel. The long step
 * runs in the background; the answer is read with `getJob`.
 */
export async function resumeJob(params: {
  runtime: JobRuntime;
  userId: string;
  jobId: string;
  request: ResumeJobRequest;
  sessionKeys: SessionKeyOverrides | undefined;
}): Promise<JobView> {
  const { runtime, userId, jobId, request } = params;
  const job = await requireJob(userId, jobId);
  if (request.action === 'cancel') {
    await cancelJob(runtime, userId, jobId);
    return getJob(userId, jobId);
  }
  if (running.has(jobId)) {
    throw new UserFacingError('This job is already running.', 409);
  }
  const waitingFor = request.action === 'approve' ? 'awaiting_approval' : 'awaiting_review';
  const canRestart = request.action === 'continue' && (job.status === 'running' || job.status === 'failed');
  if (job.status !== waitingFor && !canRestart) {
    throw new UserFacingError(`This job is ${job.status.replace('_', ' ')}; it cannot be ${request.action === 'approve' ? 'approved' : 'continued'} now.`, 409);
  }

  const models = await runtime.resolveModels({
    userId,
    modelId: job.modelId,
    reasoning: job.reasoning as CreateJobRequest['reasoningEffort'],
    sessionKeys: params.sessionKeys,
  });
  if (models.usesDemoKey) {
    await assertDemoChatAllowed(userId);
  }
  const reservation = await reserve(
    models,
    userId,
    request.action === 'approve' ? (job.estimate?.approxTokens ?? 0) : WRITE_STEP_RESERVATION_TOKENS
  );
  await updateJob(userId, jobId, {
    status: 'running',
    errorMessage: null,
    ...(request.action === 'approve' ? { done: 0 } : {}),
    ...(request.action === 'approve' && request.fields ? { fields: request.fields } : {}),
  });
  const input: StepInput = canRestart
    ? { kind: 'restart' }
    : { kind: 'resume', decision: decisionOf(request) };
  runtime.background(
    runStep({ runtime, userId, job, models, sessionKeys: params.sessionKeys, input, reservation })
  );
  return getJob(userId, jobId);
}

/**
 * Stops this process's run of a job without cancelling it, e.g. on shutdown.
 * Finished workers are kept; `continue` picks up from them.
 */
export function interruptRun(jobId: string): void {
  running.get(jobId)?.abort();
}
