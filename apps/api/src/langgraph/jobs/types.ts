import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { CitationItem } from '@groundly/shared';
import type { JobEstimate, JobFieldSpec, JobResult } from '../../db/schema.js';
import type { SessionKeyOverrides } from '../../services/vault.js';
import type { AnswerModel, DocumentAccess, HelperModel } from '../ports.js';
import type { CreateJobRequest } from './schemas.js';

export interface JobModels {
  answerer: AnswerModel;
  helper: HelperModel;
  looker: HelperModel;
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
