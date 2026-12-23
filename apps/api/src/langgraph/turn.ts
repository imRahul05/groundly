import './config.js';
import {
  REASONING_EFFORTS,
  type ChatImageAttachment,
  type TraceStep,
} from '@groundly/shared';
import { retrieveGroundedContext } from '../services/rag.js';
import type { AnswerModel, HelperModel } from './ports.js';
import type { ResolvedLanguageModel } from '../services/providers.js';
import { loadSearchOutline, type SearchOutline } from '../services/search-outline.js';
import { fitsWholeContext, type TenantMeta } from '../services/tenant-meta.js';
import type { SessionKeyOverrides } from '../services/vault.js';
import type { ConversationHistory } from '../services/chat-history.js';
import { isPlainFirstQuestion } from '../services/prompt-router.js';
import { GRAPH_TIMEOUT_MS } from './config.js';
import { createDocumentAccess } from './documents.js';
import { runRagGraph, type RagGraphDeps, type RagGraphResult } from './graph.js';
import type { UsageLedger } from './ledger.js';
import { createAiSdkAnswerer, createAiSdkHelper } from './models.js';

export interface LangGraphTurnParams {
  userId: string;
  question: string;
  history: ConversationHistory;
  documentIds: string[] | undefined;
  versionIds?: string[] | undefined;
  /** Images passed directly to a vision-capable selected model (zero extra hop). */
  attachedImages?: readonly ChatImageAttachment[] | undefined;
  sessionKeys: SessionKeyOverrides | undefined;
  abortSignal: AbortSignal;
  /** Already resolved by the route, which enforced the free-tier rule. */
  answerModel: ResolvedLanguageModel;
  /** The provider's cheap model, resolved the same way. */
  helperModel: ResolvedLanguageModel;
  /** Filled by every model call, so a failed turn can still be counted. */
  ledger: UsageLedger;
  documentTitles: string[];
  /** The documents in scope, read when the turn started; reused by every search round. */
  tenantMeta?: TenantMeta;
  conversationId: string;
  onStep: (step: TraceStep) => void;
  onCitations: RagGraphDeps['onCitations'];
  onText: RagGraphDeps['onText'];
  onReasoning: RagGraphDeps['onReasoning'];
  reserveTokens?: RagGraphDeps['reserveTokens'];
  remainingTokens?: RagGraphDeps['remainingTokens'];
}

export interface GraphModels {
  answerer: AnswerModel;
  helper: HelperModel;
  /** The chosen answer model at low reasoning, for the second look. */
  looker: HelperModel;
  answerThinks: boolean;
}

/** AI SDK models for the selected answer model and the provider's cheap helper. */
export function createGraphModels(params: {
  answerModel: ResolvedLanguageModel;
  helperModel: ResolvedLanguageModel;
  attachedImages?: readonly ChatImageAttachment[] | undefined;
}): GraphModels {
  const { answerModel, helperModel, attachedImages } = params;
  return {
    answerer: createAiSdkAnswerer(answerModel, attachedImages),
    helper: createAiSdkHelper(helperModel),
    // The same model and key as the answer (so the same free-tier rule),
    // asked for structured output at low reasoning when it can reason.
    looker: createAiSdkHelper(
      answerModel,
      answerModel.modelOption.supportsReasoning ? REASONING_EFFORTS.LOW : undefined
    ),
    answerThinks: answerModel.reasoning !== REASONING_EFFORTS.OFF,
  };
}

/** Runs one question through the LangGraph pipeline with the user's chosen model and key. */
export async function runLangGraphTurn(
  params: LangGraphTurnParams
): Promise<RagGraphResult> {
  const { userId } = params;
  const models = createGraphModels(params);

  // A document set small enough to send whole needs no outline to plan with.
  const outline: SearchOutline =
    params.tenantMeta && fitsWholeContext(params.tenantMeta)
      ? { text: '', isSmall: true }
      : await loadSearchOutline({
          userId,
          documentIds: params.documentIds,
          versionIds: params.versionIds,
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
    cacheScope: params.conversationId,
    plainFirstQuestion: params.history.turns.length === 0 && outline.isSmall && isPlainFirstQuestion(params.question),
    helperLabel: params.helperModel.modelOption.label,
    answerLabel: params.answerModel.modelOption.label,
    retrieve: (request) =>
      retrieveGroundedContext({
        userId,
        query: request.query,
        documentIds: params.documentIds,
        versionIds: params.versionIds,
        sessionOverrides: params.sessionKeys,
        abortSignal: signal,
        plan: request.plan,
        tenantMeta: params.tenantMeta,
      }),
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
    remainingTokens: params.remainingTokens,
    signal,
  });
}
