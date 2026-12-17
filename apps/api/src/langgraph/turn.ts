import './config.js';
import {
  LLM_PROVIDERS,
  REASONING_EFFORTS,
  getMaxOutputTokens,
  type TraceStep,
} from '@groundly/shared';
import { retrieveGroundedContext } from '../services/rag.js';
import type { AnswerModel, HelperModel } from './ports.js';
import type { ResolvedLanguageModel } from '../services/providers.js';
import { loadSearchOutline } from '../services/search-outline.js';
import { resolveProviderKey, type SessionKeyOverrides } from '../services/vault.js';
import type { ConversationHistory } from '../services/chat-history.js';
import { UserFacingError } from '../lib/errors.js';
import { GRAPH_TIMEOUT_MS } from './config.js';
import { createDocumentAccess } from './documents.js';
import { runRagGraph, type RagGraphDeps, type RagGraphResult } from './graph.js';
import type { UsageLedger } from './ledger.js';
import {
  HELPER_SETTINGS,
  createGoogleChat,
  createLangChainAnswerer,
  createLangChainHelper,
  toThinkingLevel,
} from './models.js';

export interface LangGraphTurnParams {
  userId: string;
  question: string;
  history: ConversationHistory;
  documentIds: string[] | undefined;
  sessionKeys: SessionKeyOverrides | undefined;
  abortSignal: AbortSignal;
  /** Already resolved by the route, which enforced the free-tier rule. */
  answerModel: ResolvedLanguageModel;
  /** The provider's cheap model, resolved the same way. */
  helperModel: ResolvedLanguageModel;
  /** Filled by every model call, so a failed turn can still be counted. */
  ledger: UsageLedger;
  documentTitles: string[];
  onStep: (step: TraceStep) => void;
  onCitations: RagGraphDeps['onCitations'];
  onText: RagGraphDeps['onText'];
  onReasoning: RagGraphDeps['onReasoning'];
  reserveTokens?: RagGraphDeps['reserveTokens'];
}

export interface GraphModels {
  answerer: AnswerModel;
  helper: HelperModel;
  /** The chosen answer model at low reasoning, for the second look. */
  looker: HelperModel;
  answerThinks: boolean;
}

/** LangChain models for the selected answer model and the cheap helper. */
export async function createGraphModels(params: {
  userId: string;
  sessionKeys: SessionKeyOverrides | undefined;
  answerModel: ResolvedLanguageModel;
  helperModel: ResolvedLanguageModel;
}): Promise<GraphModels> {
  const { answerModel, helperModel, userId } = params;
  if (
    answerModel.modelOption.provider !== LLM_PROVIDERS.GOOGLE ||
    helperModel.modelOption.provider !== LLM_PROVIDERS.GOOGLE
  ) {
    throw new UserFacingError(
      'The LangGraph engine only works with Google models. Pick a Gemini model or set RAG_ENGINE=native.',
      400
    );
  }

  // The route resolved the same key to apply the free-tier rule; LangChain
  // needs the raw key because it cannot take an AI SDK model object. The key
  // lives only in these model objects, never in graph state or checkpoints.
  const key = await resolveProviderKey(userId, LLM_PROVIDERS.GOOGLE, params.sessionKeys);
  if (!key) {
    throw new UserFacingError(
      'No API key configured for google. Open API Key Vault to add your key.'
    );
  }

  const answerThinkingLevel = toThinkingLevel(answerModel.reasoning);
  const answerer = createLangChainAnswerer(
    createGoogleChat({
      apiKey: key.apiKey,
      modelId: answerModel.modelOption.id,
      thinkingLevel: answerThinkingLevel,
      includeThoughts: answerThinkingLevel !== null,
      maxOutputTokens: getMaxOutputTokens(answerModel.reasoning),
      temperature: answerModel.temperature,
      // The AI SDK retries twice by default.
      maxRetries: 2,
    })
  );
  // "minimal" thinking, which the native helpers use, cannot be requested
  // through LangChain, so helpers think at the lowest level it offers.
  const helper = createLangChainHelper(
    createGoogleChat({
      apiKey: key.apiKey,
      modelId: helperModel.modelOption.id,
      thinkingLevel: toThinkingLevel(REASONING_EFFORTS.LOW),
      includeThoughts: false,
      temperature: undefined,
      ...HELPER_SETTINGS,
    })
  );
  // The same model and key as the answer (so the same free-tier rule),
  // asked for structured output at low reasoning.
  const looker = createLangChainHelper(
    createGoogleChat({
      apiKey: key.apiKey,
      modelId: answerModel.modelOption.id,
      thinkingLevel: toThinkingLevel(REASONING_EFFORTS.LOW),
      includeThoughts: false,
      temperature: undefined,
      ...HELPER_SETTINGS,
    })
  );
  return { answerer, helper, looker, answerThinks: answerThinkingLevel !== null };
}

/** Runs one question through the LangGraph pipeline with Google models. */
export async function runLangGraphTurn(
  params: LangGraphTurnParams
): Promise<RagGraphResult> {
  const { userId } = params;
  const models = await createGraphModels(params);

  const outline = await loadSearchOutline({
    userId,
    documentIds: params.documentIds,
  }).catch(() => {
    console.warn('[langgraph] could not load section names for planning');
    return { text: '', isSmall: true };
  });

  const signal = AbortSignal.any([
    params.abortSignal,
    AbortSignal.timeout(GRAPH_TIMEOUT_MS),
  ]);

  return runRagGraph({
    question: params.question,
    history: params.history,
    outline: outline.text,
    documentTitles: params.documentTitles,
    helper: models.helper,
    looker: models.looker,
    answerer: models.answerer,
    answerThinks: models.answerThinks,
    retrieve: async (request) => {
      const found = await retrieveGroundedContext({
        userId,
        query: request.query,
        documentIds: params.documentIds,
        sessionOverrides: params.sessionKeys,
        abortSignal: signal,
        plan: Promise.resolve({
          searches: request.searches,
          wantsEveryItem: request.wantsEveryItem,
        }),
      });
      return {
        citations: found.citations,
        shouldAbstain: found.shouldAbstain,
        confidence: found.confidence,
        activeDocumentCount: found.activeDocumentCount,
      };
    },
    documents: createDocumentAccess({
      userId,
      documentIds: params.documentIds,
      sessionOverrides: params.sessionKeys,
      abortSignal: signal,
    }),
    ledger: params.ledger,
    onStep: params.onStep,
    onCitations: params.onCitations,
    onText: params.onText,
    onReasoning: params.onReasoning,
    reserveTokens: params.reserveTokens,
    signal,
  });
}
