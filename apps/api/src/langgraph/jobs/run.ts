import { Command } from '@langchain/langgraph';
import type { SessionKeyOverrides } from '../../services/vault.js';
import { settleDemoTokens, reserveDemoTokens } from '../../services/demo-quota.js';
import { GRAPH_RECURSION_LIMIT, GRAPH_TIMEOUT_MS, WORKER_CONCURRENCY } from '../config.js';
import { UsageLedger } from '../ledger.js';
import { buildJobGraph } from './graph.js';
import { interruptSchema, type Decision } from './schemas.js';
import type { JobStateType, JobUpdate } from './state.js';
import { addUsage, findJob, bumpDone, updateJob, type JobRow } from './store.js';
import type { JobModels, JobRuntime } from './types.js';

/** Steps being run by this process; cancel aborts them. */
export const running = new Map<string, AbortController>();

/** Booked for the steps after the workers, which are small. */
export const WRITE_STEP_RESERVATION_TOKENS = 20_000;


/** Drops the saved steps of a job. Only called after the job was found. */
export async function dropThread(runtime: JobRuntime, jobId: string): Promise<void> {
  await runtime.checkpointer.deleteThread(jobId);
}

export type StepInput =
  | { kind: 'start'; update: JobUpdate }
  | { kind: 'resume'; decision: Decision }
  /** Picks up from the last checkpoint after a failure or a restart. */
  | { kind: 'restart' };

/**
 * Runs the graph until it finishes or pauses, then records where it stopped.
 * A step that fails keeps its checkpoint, so `continue` can pick it up again.
 */
export async function runStep(params: {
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
      looker: models.looker,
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
    const stillThere = await findJob(userId, job.id);
    if (!stillThere || stillThere.status === 'cancelled') {
      // Cancelled or deleted while this step ran, maybe on another server: the
      // job must not come back, and `finally` drops whatever the step saved.
      await settle(models, userId, params.reservation, ledger.totals().answerTokens + ledger.totals().helperTokens);
      return;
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
    // Added up across every step of the job, resumes included.
    const spent = await addUsage(userId, job.id, { tokens, costUsd: cost });
    console.info(
      `[langgraph-job] step=${interrupted?.kind ?? 'finished'} documents=${state.documents.length} workers=${totals.workerCalls} secondLooks=${state.secondLooks} secondLookFinds=${state.secondLookFinds} helperCalls=${totals.helperCalls} answerCalls=${totals.answerCalls} tokens=${tokens}`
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
          totalTokens: spent.tokens,
          costUsd: spent.costUsd,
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
    const failedTokens = totals.answerTokens + totals.helperTokens;
    await addUsage(userId, job.id, {
      tokens: failedTokens,
      costUsd:
        totals.answerCostUsd === null || totals.helperCostUsd === null
          ? null
          : totals.answerCostUsd + totals.helperCostUsd,
    }).catch(() => undefined);
    await settle(models, userId, params.reservation, failedTokens);
    console.error(`[langgraph-job] step failed: ${error instanceof Error ? error.name : 'error'}`);
  } finally {
    running.delete(job.id);
    await dropThreadOfEndedJob(runtime, userId, job.id);
  }
}

/**
 * A step still running when its job was cancelled or deleted may have saved a
 * checkpoint after the thread was dropped; drop it again once the step ends.
 */
async function dropThreadOfEndedJob(runtime: JobRuntime, userId: string, jobId: string): Promise<void> {
  try {
    const current = await findJob(userId, jobId);
    if (!current || current.status === 'cancelled') {
      await dropThread(runtime, jobId);
    }
  } catch (error) {
    console.error(`[langgraph-job] could not clean up after a stopped step: ${error instanceof Error ? error.name : 'error'}`);
  }
}

export async function reserve(models: JobModels, userId: string, tokens: number): Promise<number> {
  if (!models.usesDemoKey) {
    return 0;
  }
  await reserveDemoTokens(userId, tokens);
  return tokens;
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


/**
 * Stops this process's run of a job without cancelling it, e.g. on shutdown.
 * Finished workers are kept; `continue` picks up from them.
 */
export function interruptRun(jobId: string): void {
  running.get(jobId)?.abort();
}
