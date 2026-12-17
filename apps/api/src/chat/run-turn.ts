import type { UIMessageStreamWriter } from 'ai';
import {
  CONFIDENCE_LEVELS,
  getModelById,
  type CitationItem,
  type ConfidenceLevel,
  type TokenUsageMetrics,
  type TraceStep,
} from '@groundly/shared';
import { withTenantDb } from '../db/client.js';
import { messages } from '../db/schema.js';
import { ANSWER_CONTEXT_MAX_TOKENS } from '../langgraph/config.js';
import { UsageLedger } from '../langgraph/ledger.js';
import { runLangGraphTurn } from '../langgraph/turn.js';
import { toStoredCitations } from '../services/citations.js';
import {
  assertDemoChatAllowed,
  estimateDemoReservation,
  getRemainingDemoTokens,
} from '../services/demo-quota.js';
import {
  detectObviousGarbagePrompt,
  detectSimpleGreeting,
} from '../services/prompt-router.js';
import {
  FreeTierModelError,
  resolveFastRouterModel,
  resolveLanguageModel,
} from '../services/providers.js';
import { verifyGroundedAnswer } from '../services/rag.js';
import type { SessionKeyOverrides } from '../services/vault.js';
import { runInBackground } from '../lib/background.js';
import { toClientErrorMessage, UserFacingError } from '../lib/errors.js';
import { buildAbstentionText, getIncompleteAnswerNotice } from './answer-text.js';
import type { StartedTurn } from './start-turn.js';
import { DemoBooking } from './turn-account.js';
import type { GroundlyStreamMessage } from './types.js';

export interface ChatTurnRequest {
  writer: UIMessageStreamWriter<GroundlyStreamMessage>;
  userId: string;
  sessionKeys: SessionKeyOverrides | undefined;
  modelId: string;
  reasoningEffort: Parameters<typeof resolveLanguageModel>[2];
  documentIds: string[] | undefined;
  userQuery: string;
  turn: StartedTurn;
  assistantMessageId: string;
  /** Fires when the client disconnects or presses stop. */
  signal: AbortSignal;
}

/** Runs one question through the graph, streams it, and saves the answer. */
export async function runChatTurn(request: ChatTurnRequest): Promise<void> {
  const { writer, userId, turn, assistantMessageId, signal, userQuery } = request;
  const recordedTrace: TraceStep[] = [];
  const ledger = new UsageLedger();
  const requestedSettings = {
    requestedModelId: getModelById(request.modelId).id,
    requestedReasoning: request.reasoningEffort,
    scopeDocumentIds: request.documentIds ?? [],
  };
  let booking = new DemoBooking(userId, false, ledger);
  // What the user has seen so far, kept so a stopped answer can be saved.
  let partialText = '';
  let shownCitations: CitationItem[] = [];
  let shownConfidence: ConfidenceLevel = CONFIDENCE_LEVELS.ABSTAINED;

  const pushTrace = (step: TraceStep): void => {
    const idx = recordedTrace.findIndex((s) => s.id === step.id);
    if (idx >= 0) {
      recordedTrace[idx] = step;
    } else {
      recordedTrace.push(step);
    }
    writer.write({ type: 'data-trace', data: step });
  };
  const writeText = (id: string, text: string): void => {
    writer.write({ type: 'text-start', id });
    writer.write({ type: 'text-delta', id, delta: text });
    writer.write({ type: 'text-end', id });
  };
  const overhead = (): { tokens: number; costUsd: number | null } => {
    const totals = ledger.totals();
    return { tokens: totals.helperTokens, costUsd: totals.helperCostUsd };
  };

  const finishWith = async (params: {
    text: string;
    reasoning?: string | null;
    citations: CitationItem[];
    confidence: ConfidenceLevel | null;
    usage: TokenUsageMetrics;
    settleTokens: number;
  }): Promise<void> => {
    await withTenantDb(userId, (tx) =>
      tx.insert(messages).values({
        id: assistantMessageId,
        conversationId: turn.id,
        userId,
        role: 'assistant',
        content: params.text,
        reasoning: params.reasoning ?? null,
        citations: toStoredCitations(params.citations),
        trace: recordedTrace,
        usage: params.usage,
        confidence: params.confidence,
      })
    );
    booking.settle(params.settleTokens);
    writer.write({
      type: 'data-messageIds',
      data: { userMessageId: turn.userMessageId, assistantMessageId },
    });
    writer.write({ type: 'data-usage', data: params.usage });
    writer.write({ type: 'finish', finishReason: 'stop' });
  };

  /** Finishes a turn that needs no generated answer. */
  const replyDirectly = async (reply: {
    text: string;
    confidence: ConfidenceLevel | null;
    modelId: string;
  }): Promise<void> => {
    const spent = overhead();
    const helperCalls = ledger.calls.filter((c) => c.role !== 'generate');
    const usage: TokenUsageMetrics = {
      inputTokens: helperCalls.reduce((sum, c) => sum + c.usage.inputTokens, 0),
      outputTokens: helperCalls.reduce((sum, c) => sum + c.usage.outputTokens, 0),
      reasoningTokens: 0,
      contextChunkTokens: 0,
      totalTokens: spent.tokens,
      overheadTokens: spent.tokens,
      ...(spent.costUsd !== null ? { costUsd: spent.costUsd } : {}),
      contextWindow: getModelById(reply.modelId).contextWindow,
      wasAbstained: reply.confidence === CONFIDENCE_LEVELS.ABSTAINED,
      modelId: reply.modelId,
      ...requestedSettings,
    };
    writeText('direct-reply', reply.text);
    await finishWith({
      text: reply.text,
      citations: [],
      confidence: reply.confidence,
      usage,
      settleTokens: 0,
    });
  };

  try {
    writer.write({ type: 'start' });
    writer.write({
      type: 'data-conversation',
      data: { id: turn.id, title: turn.title },
    });

    // Resolved first, so an over-limit demo user is stopped before any shared
    // key is spent and a model outside the free tier is refused at once.
    const answerModel = await resolveLanguageModel(
      userId,
      request.modelId,
      request.reasoningEffort,
      request.sessionKeys
    );
    const isDemoKey = answerModel.keySource === 'demo';
    if (isDemoKey) {
      await assertDemoChatAllowed(userId);
    }
    booking = new DemoBooking(userId, isDemoKey, ledger);

    const garbageReply = detectObviousGarbagePrompt(userQuery);
    const instantReply = garbageReply ?? detectSimpleGreeting(userQuery);
    if (instantReply) {
      pushTrace({
        id: 'route',
        label: garbageReply ? 'Checked request' : 'Quick chat',
        detail: garbageReply
          ? 'This does not read as a question — answered directly (0 tokens spent).'
          : 'No document search needed — answered directly (0 tokens spent).',
        status: garbageReply ? 'abstained' : 'done',
        durationMs: 0,
      });
      await replyDirectly({
        text: instantReply,
        confidence: garbageReply ? CONFIDENCE_LEVELS.ABSTAINED : null,
        modelId: requestedSettings.requestedModelId,
      });
      return;
    }

    const helperModel = await resolveFastRouterModel(
      userId,
      answerModel.modelOption.provider,
      request.sessionKeys
    );
    // Several model calls are made; the real total settles the booking.
    await booking.reserve(estimateDemoReservation(ANSWER_CONTEXT_MAX_TOKENS));

    let reasoningOpen = false;
    let textOpen = false;
    const closeReasoning = (): void => {
      if (reasoningOpen) {
        writer.write({ type: 'reasoning-end', id: 'reasoning' });
        reasoningOpen = false;
      }
    };
    const result = await runLangGraphTurn({
      userId,
      question: userQuery,
      history: turn.history,
      documentIds: request.documentIds,
      sessionKeys: request.sessionKeys,
      abortSignal: signal,
      answerModel,
      helperModel,
      ledger,
      documentTitles: turn.activeDocTitles,
      conversationId: turn.id,
      onStep: pushTrace,
      onCitations: (items, confidence) => {
        shownCitations = items;
        shownConfidence = confidence;
        writer.write({ type: 'data-citations', data: { items, confidence } });
      },
      onReasoning: (delta) => {
        if (!reasoningOpen) {
          writer.write({ type: 'reasoning-start', id: 'reasoning' });
          reasoningOpen = true;
        }
        writer.write({ type: 'reasoning-delta', id: 'reasoning', delta });
      },
      onText: (delta) => {
        closeReasoning();
        if (!textOpen) {
          writer.write({ type: 'text-start', id: 'answer' });
          textOpen = true;
        }
        partialText += delta;
        writer.write({ type: 'text-delta', id: 'answer', delta });
      },
      reserveTokens: isDemoKey ? (tokens) => booking.reserve(tokens) : undefined,
      remainingTokens: isDemoKey ? () => getRemainingDemoTokens(userId) : undefined,
    });
    closeReasoning();
    if (textOpen) {
      writer.write({ type: 'text-end', id: 'answer' });
    }

    const totals = ledger.totals();
    // One line per answer; counts only, never question or document text.
    console.info(
      `[langgraph] outcome=${result.outcome} scope=${result.scope} modelCalls=${totals.modelCalls} helperCalls=${totals.helperCalls} answerCalls=${totals.answerCalls} searches=${result.searchCount} rounds=${result.rounds} documents=${result.documentCount} workers=${totals.workerCalls} secondLooks=${result.secondLooks} secondLookFinds=${result.secondLookFinds} answerTokens=${totals.answerTokens} helperTokens=${totals.helperTokens}`
    );

    if (result.outcome === 'greeting' || result.outcome === 'refused') {
      await replyDirectly({
        text: result.reply,
        confidence: result.outcome === 'refused' ? CONFIDENCE_LEVELS.ABSTAINED : null,
        modelId: helperModel.modelOption.id,
      });
      return;
    }

    if (result.outcome === 'too_many_documents' || result.outcome === 'abstained') {
      const tooMany = result.outcome === 'too_many_documents';
      pushTrace({
        id: 'abstain',
        label: tooMany ? 'Too many documents for one question' : 'Checked your documents',
        detail: tooMany
          ? `This question covers ${result.documentCount} documents. Pick fewer with the document filter.`
          : 'No matching passages found — skipped answer generation to avoid guessing.',
        status: 'abstained',
        durationMs: 0,
      });
      writer.write({
        type: 'data-citations',
        data: { items: [], confidence: CONFIDENCE_LEVELS.ABSTAINED },
      });
      await replyDirectly({
        text: tooMany ? result.reply : buildAbstentionText(result.activeDocumentCount),
        confidence: CONFIDENCE_LEVELS.ABSTAINED,
        modelId: requestedSettings.requestedModelId,
      });
      return;
    }

    const notice = getIncompleteAnswerNotice(result.answer, result.finishReason);
    if (notice) {
      writeText('answer-notice', notice);
    }
    const text = result.answer + (notice ?? '');
    const verification = verifyGroundedAnswer(text, result.citations);
    const finalConfidence: ConfidenceLevel = verification.wasSelfAbstained
      ? CONFIDENCE_LEVELS.ABSTAINED
      : result.confidence;
    if (verification.wasSelfAbstained) {
      const written = recordedTrace.find((s) => s.id === 'generate');
      if (written) {
        pushTrace({ ...written, status: 'abstained' });
      }
    }
    writer.write({ type: 'data-verification', data: verification });
    if (finalConfidence !== result.confidence) {
      writer.write({
        type: 'data-citations',
        data: { items: result.citations, confidence: finalConfidence },
      });
    }

    const { answer, answerTokens } = totals;
    const spent = overhead();
    const metrics: TokenUsageMetrics = {
      inputTokens: answer.inputTokens,
      outputTokens: answer.outputTokens,
      reasoningTokens: answer.reasoningTokens,
      contextChunkTokens: result.contextTokens,
      totalTokens: answerTokens + spent.tokens,
      cachedInputTokens: answer.cachedInputTokens,
      overheadTokens: spent.tokens,
      // No usage reported means the price is unknown, not zero.
      ...(answerTokens > 0 && totals.answerCostUsd !== null && spent.costUsd !== null
        ? { costUsd: totals.answerCostUsd + spent.costUsd }
        : {}),
      contextWindow: answerModel.modelOption.contextWindow,
      wasAbstained: verification.wasSelfAbstained,
      modelId: answerModel.modelOption.id,
      ...requestedSettings,
    };
    await finishWith({
      text,
      reasoning: result.reasoning,
      citations: result.citations,
      confidence: finalConfidence,
      usage: metrics,
      settleTokens: booking.billableAnswerTokens(answerTokens, answer.cachedInputTokens),
    });
  } catch (error) {
    if (signal.aborted) {
      // The user stopped the reply (or the connection dropped). Keep the demo
      // reservation so stopping early is never free, and save what was
      // streamed so the stored chat matches what the user saw.
      booking.settle(booking.reservation);
      const stoppedText = partialText.trim();
      if (stoppedText.length > 0) {
        runInBackground(
          withTenantDb(userId, (tx) =>
            tx.insert(messages).values({
              id: assistantMessageId,
              conversationId: turn.id,
              userId,
              role: 'assistant',
              content: stoppedText,
              citations: toStoredCitations(shownCitations),
              trace: recordedTrace,
              usage: null,
              confidence: shownConfidence,
            })
          ),
          'chat-abort'
        );
      }
    } else {
      booking.settle(0);
      if (!(error instanceof UserFacingError) && !(error instanceof FreeTierModelError)) {
        console.error('[chat] request failed:', error);
      }
      const running = [...recordedTrace].reverse().find((s) => s.status === 'running');
      pushTrace({
        id: running?.id ?? 'retrieve',
        label: running?.label ?? 'Document search',
        detail: toClientErrorMessage(error),
        status: 'error',
      });
    }
    throw error;
  }
}
