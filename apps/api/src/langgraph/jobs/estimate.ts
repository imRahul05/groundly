import { estimateCostUsd } from '@groundly/shared';
import type { JobEstimate } from '../../db/schema.js';
import { WHOLE_DOCUMENT_MAX_TOKENS } from '../config.js';
import type { DocumentInfo } from '../ports.js';

const WORKER_OVERHEAD_TOKENS = 2_500;
const WORKER_OUTPUT_TOKENS = 800;
const MATRIX_TOKENS_PER_CELL = 120;
const ANSWER_OUTPUT_TOKENS = 2_000;

/** A rough forecast shown before the user approves. It is not a limit. */
export function estimateJob(params: {
  documents: DocumentInfo[];
  fieldCount: number;
  helperModelId: string;
  answerModelId: string;
}): JobEstimate {
  const { documents, fieldCount } = params;
  const readTokens = documents.reduce(
    (sum, d) => sum + Math.min(d.tokenCount, WHOLE_DOCUMENT_MAX_TOKENS) + WORKER_OVERHEAD_TOKENS,
    0
  );
  const workerOut = documents.length * WORKER_OUTPUT_TOKENS;
  const answerIn = documents.length * fieldCount * MATRIX_TOKENS_PER_CELL;
  const workerCost = estimateCostUsd(params.helperModelId, {
    inputTokens: readTokens,
    outputTokens: workerOut,
  });
  const answerCost = estimateCostUsd(params.answerModelId, {
    inputTokens: answerIn,
    outputTokens: ANSWER_OUTPUT_TOKENS,
  });
  return {
    documents: documents.length,
    approxTokens: readTokens + workerOut + answerIn + ANSWER_OUTPUT_TOKENS,
    approxCostUsd: workerCost === null || answerCost === null ? null : workerCost + answerCost,
  };
}
