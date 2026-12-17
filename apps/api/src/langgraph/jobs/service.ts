import { UserFacingError } from '../../lib/errors.js';
import { assertDemoChatAllowed } from '../../services/demo-quota.js';
import type { SessionKeyOverrides } from '../../services/vault.js';
import {
  WRITE_STEP_RESERVATION_TOKENS,
  dropThread,
  reserve,
  runStep,
  type StepInput,
  running,
  interruptRun,
} from './run.js';
import type { CreateJobRequest, Decision, ResumeJobRequest } from './schemas.js';
import { claimJob, findJob, insertJob, isOpen, openJobIdsForDocument, updateJob, type JobRow } from './store.js';
import type { JobModels, JobRuntime, JobView } from './types.js';
import { toView } from './view.js';

export { interruptRun };
export type { JobModels, JobRuntime, JobView } from './types.js';

async function requireJob(userId: string, jobId: string): Promise<JobRow> {
  const row = await findJob(userId, jobId);
  if (!row) {
    throw new UserFacingError('Job not found', 404);
  }
  return row;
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
  const approving = request.action === 'approve';
  const restarting = request.action === 'continue' && job.status !== 'awaiting_review';
  // One conditional UPDATE decides who runs: a second caller gets nothing back.
  const claimed = await claimJob(
    userId,
    jobId,
    {
      from: approving ? ['awaiting_approval'] : restarting ? ['failed'] : ['awaiting_review'],
      allowStale: restarting,
    },
    {
      errorMessage: null,
      ...(approving ? { done: 0 } : {}),
      ...(request.action === 'approve' && request.fields ? { fields: request.fields } : {}),
    }
  );
  if (!claimed) {
    throw new UserFacingError(
      `This job is ${job.status.replace('_', ' ')}; it cannot be ${approving ? 'approved' : 'continued'} now.`,
      409
    );
  }

  let models: JobModels;
  let reservation: number;
  try {
    models = await runtime.resolveModels({
      userId,
      modelId: job.modelId,
      reasoning: job.reasoning as CreateJobRequest['reasoningEffort'],
      sessionKeys: params.sessionKeys,
    });
    if (models.usesDemoKey) {
      await assertDemoChatAllowed(userId);
    }
    reservation = await reserve(
      models,
      userId,
      approving ? (job.estimate?.approxTokens ?? 0) : WRITE_STEP_RESERVATION_TOKENS
    );
  } catch (error) {
    // Give the job back so the user can try again.
    await updateJob(userId, jobId, { status: job.status });
    throw error;
  }
  const input: StepInput = restarting
    ? { kind: 'restart' }
    : { kind: 'resume', decision: decisionOf(request) };
  runtime.background(
    runStep({ runtime, userId, job: claimed, models, sessionKeys: params.sessionKeys, input, reservation })
  );
  return getJob(userId, jobId);
}

