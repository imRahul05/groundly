import { LLM_PROVIDERS } from '@groundly/shared';
import { runInBackground } from '../../lib/background.js';
import { resolveFastRouterModel, resolveLanguageModel } from '../../services/providers.js';
import { createDocumentAccess } from '../documents.js';
import { createGraphModels } from '../turn.js';
import { getCheckpointer } from './checkpoints.js';
import type { JobRuntime } from './service.js';

/** Real models, real documents, real checkpoints. */
export function createProductionRuntime(): JobRuntime {
  return {
    checkpointer: getCheckpointer(),
    resolveModels: async ({ userId, modelId, reasoning, sessionKeys }) => {
      // Same resolver as chat, so the free-tier and key rules are the same.
      const answerModel = await resolveLanguageModel(userId, modelId, reasoning, sessionKeys);
      const helperModel = await resolveFastRouterModel(
        userId,
        answerModel.modelOption.provider,
        sessionKeys,
        answerModel.modelOption.id
      );
      const models = createGraphModels({ answerModel, helperModel });
      return {
        ...models,
        usesDemoKey:
          answerModel.keySource === 'demo' &&
          answerModel.modelOption.provider !== LLM_PROVIDERS.NVIDIA,
      };
    },
    documents: ({ userId, documentIds, sessionKeys, signal }) =>
      createDocumentAccess({
        userId,
        documentIds,
        sessionOverrides: sessionKeys,
        abortSignal: signal,
      }),
    background: (job) => runInBackground(job, 'langgraph-job'),
  };
}
