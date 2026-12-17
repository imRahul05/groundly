import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  createUIMessageStream,
  pipeUIMessageStreamToResponse,
  streamText,
  type FinishReason,
  type UIMessage,
} from 'ai';
import {
  CONFIDENCE_LEVELS,
  chatRequestSchema,
  estimateCostUsd,
  getMaxOutputTokens,
  getModelById,
  type CitationItem,
  type CitationVerification,
  type ConfidenceLevel,
  type MessageIdsPayload,
  type TokenUsageMetrics,
  type TraceStep,
  REASONING_EFFORTS,
} from '@groundly/shared';
import { withTenantDb } from '../db/client.js';
import {
  conversations,
  documents,
  documentVersions,
  messages,
} from '../db/schema.js';
import {
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import {
  GROUNDED_SYSTEM_PROMPT,
  retrieveGroundedContext,
  verifyGroundedAnswer,
  type SearchPlan,
} from '../services/rag.js';
import {
  FreeTierModelError,
  resolveFastRouterModel,
  resolveLanguageModel,
  type ResolvedLanguageModel,
} from '../services/providers.js';
import {
  ROUTER_ACTIONS,
  detectObviousGarbagePrompt,
  detectSimpleGreeting,
  isPlainFirstQuestion,
  routeUserPrompt,
  type PromptRouteResult,
} from '../services/prompt-router.js';
import {
  loadSearchOutline,
  type SearchOutline,
} from '../services/search-outline.js';
import {
  buildRetrievalQuery,
  extractTextFromIncomingMessage,
  loadConversationHistory,
  type ConversationHistory,
} from '../services/chat-history.js';
import { checkClaims } from '../services/claim-check.js';
import { toStoredCitations } from '../services/citations.js';
import {
  buildGroundedMessages,
  withPromptCacheKey,
} from '../services/prompt-builder.js';
import {
  assertChatRateAllowed,
  assertDemoChatAllowed,
  estimateDemoReservation,
  reserveDemoTokens,
  settleDemoTokens,
} from '../services/demo-quota.js';
import { runInBackground } from '../lib/background.js';
import { env } from '../config/env.js';
import {
  ANSWER_CONTEXT_MAX_TOKENS,
  MAX_CHAT_DOCUMENTS,
} from '../langgraph/config.js';
import { UsageLedger } from '../langgraph/ledger.js';
import { runLangGraphTurn } from '../langgraph/turn.js';
import {
  sendRouteError,
  toClientErrorMessage,
  UserFacingError,
} from '../lib/errors.js';

/** Longest question accepted, roughly 4,000 tokens. */
const MAX_QUESTION_CHARS = 16_000;
/** Give up when a model has produced nothing, or stalls, for this long. */
const FIRST_CHUNK_TIMEOUT_MS = 120_000;
const STALLED_STREAM_TIMEOUT_MS = 60_000;
/** Titles the router may see; it trims them to its own character budget. */
const MAX_ROUTER_DOC_TITLES = 50;
/** Cached input costs about a tenth of fresh input on every provider here. */
const CACHED_TOKEN_DISCOUNT = 0.9;

export const chatRouter = Router();
chatRouter.use(requireAuth);

export type GroundlyStreamMessage = UIMessage<
  never,
  {
    conversation: { id: string; title: string };
    trace: TraceStep;
    citations: { items: CitationItem[]; confidence: ConfidenceLevel };
    verification: CitationVerification;
    messageIds: MessageIdsPayload;
    usage: TokenUsageMetrics;
  }
>;

function toSearchPlan(route: PromptRouteResult | null): SearchPlan {
  return {
    searches: route?.extraSearches ?? [],
    wantsEveryItem: route?.wantsEveryItem ?? false,
  };
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Explains an answer that ended early; null when it completed normally. */
function getIncompleteAnswerNotice(
  text: string,
  finishReason: FinishReason
): string | null {
  if (finishReason === 'length') {
    return '\n\n_This answer reached the length limit and was cut off. Ask me to continue, or ask a narrower question._';
  }
  if (text.trim().length === 0) {
    return finishReason === 'content-filter'
      ? 'The AI provider blocked this answer. Try rephrasing the question or switching models.'
      : 'The model returned an empty answer. Please try again or switch models.';
  }
  return null;
}

function buildAbstentionText(activeDocumentCount: number): string {
  return activeDocumentCount === 0
    ? 'You do not have any indexed documents ready yet. Upload a PDF, DOCX, CSV, or Markdown file in the left panel to start asking grounded questions.'
    : `I could not find reliable evidence in your ${activeDocumentCount} active document(s) to answer this question. Rather than guessing, I have abstained. Try rephrasing with terms from the document or uploading a document that covers this topic.`;
}

interface StartedTurn {
  id: string;
  title: string;
  userMessageId: string;
  history: ConversationHistory;
  activeDocTitles: string[];
}

/** Finds or creates the conversation and stores the user's message. */
async function startTurn(params: {
  userId: string;
  conversationId: string | undefined;
  userQuery: string;
  documentIds: string[] | undefined;
}): Promise<StartedTurn> {
  const { userId, conversationId, userQuery, documentIds } = params;

  return withTenantDb(userId, async (tx) => {
    await assertChatRateAllowed(tx, userId);

    const [existing] = conversationId
      ? await tx
          .select({ id: conversations.id, title: conversations.title })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, conversationId),
              eq(conversations.userId, userId)
            )
          )
          .limit(1)
      : [];

    let conversation = existing;
    let history: ConversationHistory = { turns: [], skippedCount: 0 };
    if (conversation) {
      history = await loadConversationHistory(tx, conversation.id, userId);
      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(eq(conversations.id, conversation.id));
    } else {
      [conversation] = await tx
        .insert(conversations)
        .values({ userId, title: userQuery.slice(0, 64) })
        .returning({ id: conversations.id, title: conversations.title });
    }
    if (!conversation) {
      throw new Error('Failed to create conversation');
    }

    const [insertedUserMsg] = await tx
      .insert(messages)
      .values({
        conversationId: conversation.id,
        userId,
        role: 'user',
        content: userQuery,
      })
      .returning({ id: messages.id });
    if (!insertedUserMsg) {
      throw new Error('Failed to persist user message');
    }

    const activeDocs = await tx
      .select({ title: documents.title })
      .from(documents)
      .innerJoin(
        documentVersions,
        eq(documentVersions.id, documents.activeVersionId)
      )
      .where(
        and(
          eq(documents.userId, userId),
          eq(documentVersions.userId, userId),
          eq(documentVersions.isActive, true),
          eq(documentVersions.status, 'ready'),
          ...(documentIds && documentIds.length > 0
            ? [inArray(documents.id, documentIds)]
            : [])
        )
      )
      .orderBy(desc(documents.updatedAt))
      .limit(MAX_ROUTER_DOC_TITLES);

    return {
      id: conversation.id,
      title: conversation.title,
      userMessageId: insertedUserMsg.id,
      history,
      activeDocTitles: activeDocs.map((doc) => doc.title),
    };
  });
}

chatRouter.post('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsed = chatRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid chat request',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { conversationId, modelId, reasoningEffort, documentIds } = parsed.data;
  // Only the newest user message is taken from the request body; earlier
  // turns are loaded from the database below.
  const latestUserMsg = [...parsed.data.messages]
    .reverse()
    .find((m) => m.role === 'user');
  const userQuery = latestUserMsg
    ? extractTextFromIncomingMessage(latestUserMsg)
    : '';

  if (userQuery.length === 0) {
    res.status(400).json({ error: 'A non-empty user message is required' });
    return;
  }
  if (userQuery.length > MAX_QUESTION_CHARS) {
    res.status(400).json({
      error: `That message is too long (limit ${MAX_QUESTION_CHARS.toLocaleString()} characters). Upload long text as a document instead.`,
    });
    return;
  }

  const assistantMessageId = crypto.randomUUID();

  // Wire AbortController to client disconnect to cancel upstream LLM/embedding calls
  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  let convRecord: StartedTurn;
  try {
    convRecord = await startTurn({
      userId: authReq.user.userId,
      conversationId,
      userQuery,
      documentIds,
    });
  } catch (err) {
    sendRouteError(res, err, 'Could not start this chat turn');
    return;
  }

  const retrievalQuery = buildRetrievalQuery(
    convRecord.history.turns,
    userQuery
  );

  const stream = createUIMessageStream<GroundlyStreamMessage>({
    execute: async ({ writer }) => {
      const recordedTrace: TraceStep[] = [];
      let activeStepId = 'retrieve';
      let activeStepLabel = 'Hybrid retrieval';
      let demoReservation = 0;
      let demoSettled = false;
      let isDemoKey = false;
      /** Router and claim-check tokens spent besides the answer itself. */
      let overheadTokens = 0;
      /** Null once any call has no known price, so a total is never too low. */
      let overheadCostUsd: number | null = 0;
      const addOverhead = (tokens: number, costUsd: number | null): void => {
        overheadTokens += tokens;
        overheadCostUsd =
          overheadCostUsd === null || costUsd === null
            ? null
            : overheadCostUsd + costUsd;
      };
      const settleDemo = (answerTokens: number): void => {
        if (!isDemoKey || demoSettled) {
          return;
        }
        demoSettled = true;
        runInBackground(
          settleDemoTokens(
            authReq.user.userId,
            demoReservation,
            answerTokens + overheadTokens
          ),
          'demo-quota'
        );
      };
      /** The user's own choices, so reopening the chat restores them. */
      const requestedSettings = {
        requestedModelId: getModelById(modelId).id,
        requestedReasoning: reasoningEffort,
        scopeDocumentIds: documentIds ?? [],
      };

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

      /** Finishes a turn that needs no generated answer. */
      const replyDirectly = async (reply: {
        text: string;
        confidence: ConfidenceLevel | null;
        modelId: string;
        inputTokens?: number;
        outputTokens?: number;
      }): Promise<void> => {
        const usage: TokenUsageMetrics = {
          inputTokens: reply.inputTokens ?? 0,
          outputTokens: reply.outputTokens ?? 0,
          reasoningTokens: 0,
          contextChunkTokens: 0,
          totalTokens: overheadTokens,
          overheadTokens,
          ...(overheadCostUsd !== null ? { costUsd: overheadCostUsd } : {}),
          contextWindow: getModelById(reply.modelId).contextWindow,
          wasAbstained: reply.confidence === CONFIDENCE_LEVELS.ABSTAINED,
          modelId: reply.modelId,
          ...requestedSettings,
        };
        writeText('direct-reply', reply.text);
        await withTenantDb(authReq.user.userId, (tx) =>
          tx.insert(messages).values({
            id: assistantMessageId,
            conversationId: convRecord.id,
            userId: authReq.user.userId,
            role: 'assistant',
            content: reply.text,
            citations: [],
            trace: recordedTrace,
            usage,
            confidence: reply.confidence,
          })
        );
        settleDemo(0);
        writer.write({
          type: 'data-messageIds',
          data: {
            userMessageId: convRecord.userMessageId,
            assistantMessageId,
          },
        });
        writer.write({ type: 'data-usage', data: usage });
        writer.write({ type: 'finish', finishReason: 'stop' });
      };

      try {
        writer.write({ type: 'start' });
        writer.write({
          type: 'data-conversation',
          data: { id: convRecord.id, title: convRecord.title },
        });

        // Resolve the model first so an over-limit demo user is stopped before
        // any demo embedding calls are spent. A missing key is reported only
        // after the abstention check, as before.
        let resolvedModel: Awaited<ReturnType<typeof resolveLanguageModel>> | null =
          null;
        let modelResolutionError: unknown = null;
        try {
          resolvedModel = await resolveLanguageModel(
            authReq.user.userId,
            modelId,
            reasoningEffort,
            authReq.sessionKeys
          );
        } catch (err) {
          // Stop here, so no shared-key search is spent on a refused request.
          if (err instanceof FreeTierModelError) {
            throw err;
          }
          modelResolutionError = err;
        }

        if (resolvedModel?.keySource === 'demo') {
          await assertDemoChatAllowed(authReq.user.userId);
          isDemoKey = true;
        }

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

        let retrievalStart = Date.now();
        const startRetrieval = (
          query: string,
          plan: Promise<SearchPlan>
        ) => {
          retrievalStart = Date.now();
          pushTrace({
            id: 'retrieve',
            label: 'Document search',
            detail:
              'Looking for matching passages by meaning and by keyword.',
            status: 'running',
          });
          return retrieveGroundedContext({
            userId: authReq.user.userId,
            query,
            plan,
            documentIds,
            sessionOverrides: authReq.sessionKeys,
            abortSignal: abortController.signal,
          });
        };

        const isFirstQuestion = convRecord.history.turns.length === 0;
        const isPlainQuestion =
          isFirstQuestion && isPlainFirstQuestion(userQuery);
        const helperModel = resolvedModel
          ? await resolveFastRouterModel(
              authReq.user.userId,
              resolvedModel.modelOption.provider,
              authReq.sessionKeys
            )
          : null;

        if (env.RAG_ENGINE === 'langgraph') {
          if (!resolvedModel || !helperModel) {
            throw modelResolutionError;
          }
          const activeModel = resolvedModel;

          // Several model calls are made; the real total settles the booking.
          if (activeModel.keySource === 'demo') {
            const reservation = estimateDemoReservation(
              ANSWER_CONTEXT_MAX_TOKENS
            );
            await reserveDemoTokens(authReq.user.userId, reservation);
            demoReservation = reservation;
          }

          const ledger = new UsageLedger();
          // Tokens reach the client as the model writes them. Reasoning is
          // closed when the answer text starts.
          let reasoningOpen = false;
          let textOpen = false;
          const closeReasoning = (): void => {
            if (reasoningOpen) {
              writer.write({ type: 'reasoning-end', id: 'reasoning' });
              reasoningOpen = false;
            }
          };
          let turn: Awaited<ReturnType<typeof runLangGraphTurn>>;
          try {
            turn = await runLangGraphTurn({
              userId: authReq.user.userId,
              question: userQuery,
              history: convRecord.history,
              documentIds,
              sessionKeys: authReq.sessionKeys,
              abortSignal: abortController.signal,
              answerModel: activeModel,
              helperModel,
              ledger,
              documentTitles: convRecord.activeDocTitles,
              conversationId: convRecord.id,
              onStep: pushTrace,
              onCitations: (items, confidence) =>
                writer.write({
                  type: 'data-citations',
                  data: { items, confidence },
                }),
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
                writer.write({ type: 'text-delta', id: 'answer', delta });
              },
              reserveTokens:
                activeModel.keySource === 'demo'
                  ? async (tokens) => {
                      await reserveDemoTokens(authReq.user.userId, tokens);
                      demoReservation += tokens;
                    }
                  : undefined,
            });
          } catch (error) {
            // Stopping early is never free, as with a stopped stream.
            if (abortController.signal.aborted) {
              settleDemo(demoReservation);
            }
            throw error;
          }
          closeReasoning();
          if (textOpen) {
            writer.write({ type: 'text-end', id: 'answer' });
          }

          const totals = ledger.totals();
          addOverhead(totals.helperTokens, totals.helperCostUsd);
          // One line per answer; counts only, never question or document text.
          console.info(
            `[langgraph] outcome=${turn.outcome} scope=${turn.scope} modelCalls=${totals.modelCalls} helperCalls=${totals.helperCalls} answerCalls=${totals.answerCalls} searches=${turn.searchCount} rounds=${turn.rounds} documents=${turn.documentCount} workers=${totals.workerCalls} secondLooks=${turn.secondLooks} secondLookFinds=${turn.secondLookFinds} answerTokens=${totals.answerTokens} helperTokens=${totals.helperTokens}`
          );

          if (turn.outcome === 'too_many_documents') {
            pushTrace({
              id: 'abstain',
              label: 'Too many documents for one chat turn',
              detail: `This question covers ${turn.documentCount} documents. Start a background job instead.`,
              status: 'abstained',
              durationMs: 0,
            });
            writer.write({
              type: 'data-citations',
              data: { items: [], confidence: CONFIDENCE_LEVELS.ABSTAINED },
            });
            await replyDirectly({
              text: `This question needs the same facts from ${turn.documentCount} documents, which is too many for one chat message (the limit is ${MAX_CHAT_DOCUMENTS}). Start a background job for it, or limit the question to fewer documents.`,
              confidence: CONFIDENCE_LEVELS.ABSTAINED,
              modelId: requestedSettings.requestedModelId,
            });
            return;
          }

          if (turn.outcome === 'abstained') {
            pushTrace({
              id: 'abstain',
              label: 'Checked your documents',
              detail:
                'No matching passages found — skipped answer generation to avoid guessing.',
              status: 'abstained',
              durationMs: 0,
            });
            writer.write({
              type: 'data-citations',
              data: { items: [], confidence: CONFIDENCE_LEVELS.ABSTAINED },
            });
            await replyDirectly({
              text: buildAbstentionText(turn.activeDocumentCount),
              confidence: CONFIDENCE_LEVELS.ABSTAINED,
              modelId: requestedSettings.requestedModelId,
            });
            return;
          }

          const notice = getIncompleteAnswerNotice(
            turn.answer,
            turn.finishReason
          );
          if (notice) {
            writeText('answer-notice', notice);
          }
          const text = turn.answer + (notice ?? '');
          const verification = verifyGroundedAnswer(text, turn.citations);
          const finalConfidence: ConfidenceLevel = verification.wasSelfAbstained
            ? CONFIDENCE_LEVELS.ABSTAINED
            : turn.confidence;
          writer.write({ type: 'data-verification', data: verification });
          if (finalConfidence !== turn.confidence) {
            writer.write({
              type: 'data-citations',
              data: { items: turn.citations, confidence: finalConfidence },
            });
          }

          const { answer } = totals;
          const answerTokens = totals.answerTokens;
          const metrics: TokenUsageMetrics = {
            inputTokens: answer.inputTokens,
            outputTokens: answer.outputTokens,
            reasoningTokens: answer.reasoningTokens,
            contextChunkTokens: turn.contextTokens,
            totalTokens: answerTokens + overheadTokens,
            cachedInputTokens: answer.cachedInputTokens,
            overheadTokens,
            ...(answerTokens > 0 &&
            totals.answerCostUsd !== null &&
            overheadCostUsd !== null
              ? { costUsd: totals.answerCostUsd + overheadCostUsd }
              : {}),
            contextWindow: activeModel.modelOption.contextWindow,
            wasAbstained: verification.wasSelfAbstained,
            modelId: activeModel.modelOption.id,
            ...requestedSettings,
          };

          await withTenantDb(authReq.user.userId, (tx) =>
            tx.insert(messages).values({
              id: assistantMessageId,
              conversationId: convRecord.id,
              userId: authReq.user.userId,
              role: 'assistant',
              content: text,
              reasoning: turn.reasoning,
              citations: toStoredCitations(turn.citations),
              trace: recordedTrace,
              usage: metrics,
              confidence: finalConfidence,
            })
          );
          settleDemo(
            answerTokens > 0
              ? answerTokens - answer.cachedInputTokens * CACHED_TOKEN_DISCOUNT
              : demoReservation
          );
          writer.write({
            type: 'data-messageIds',
            data: {
              userMessageId: convRecord.userMessageId,
              assistantMessageId,
            },
          });
          writer.write({ type: 'data-usage', data: metrics });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }

        // The provider's cheapest model handles small talk and abuse, rewrites
        // follow-ups, and plans extra searches from the documents' section
        // names. It fails open: any error means "search the question as is".
        const planTurn = async (): Promise<PromptRouteResult | null> => {
          if (!helperModel) {
            return null;
          }
          const outline = await loadSearchOutline({
            userId: authReq.user.userId,
            documentIds,
          }).catch((): SearchOutline => {
            console.warn('[chat] could not load section names for planning');
            return { text: '', isSmall: true };
          });
          if (isPlainQuestion && outline.isSmall) {
            return null;
          }
          return routeUserPrompt({
            userQuery,
            priorTurns: convRecord.history.turns,
            activeDocTopics: convRecord.activeDocTitles.map((title) => ({
              title,
            })),
            outline: outline.text,
            routerModel: helperModel,
            abortSignal: abortController.signal,
          });
        };
        const planning = planTurn();

        // A first question is searched exactly as written, so the search can
        // start while the plan is still being made. Follow-ups wait for it
        // because it rewrites "and the lowest?" into a full question.
        const earlyRetrieval = isFirstQuestion
          ? startRetrieval(
              userQuery,
              planning.then(toSearchPlan)
            )
          : null;
        // Handled when awaited below; this only silences the early rejection.
        earlyRetrieval?.catch(() => undefined);

        const route = await planning;
        if (route && helperModel) {
          addOverhead(
            route.routerTotalTokens,
            estimateCostUsd(route.routerModelId, {
              inputTokens: route.routerInputTokens,
              outputTokens: route.routerOutputTokens,
            })
          );

          // A plain question was only sent here to plan its searches.
          if (
            !isPlainQuestion &&
            route.action !== ROUTER_ACTIONS.RETRIEVE &&
            route.reply
          ) {
            const isRefusal = route.action === ROUTER_ACTIONS.REFUSE;
            if (earlyRetrieval) {
              pushTrace({
                id: 'retrieve',
                label: 'Document search',
                detail: 'Not needed for this message.',
                status: 'done',
                durationMs: route.durationMs,
              });
            }
            pushTrace({
              id: 'route',
              label: isRefusal ? 'Checked request' : 'Quick chat',
              detail: isRefusal
                ? `Declined this request — answered directly via ${helperModel.modelOption.label}.`
                : `No document search needed — replied directly via ${helperModel.modelOption.label}.`,
              status: isRefusal ? 'abstained' : 'done',
              durationMs: route.durationMs,
            });
            await replyDirectly({
              text: route.reply,
              confidence: isRefusal ? CONFIDENCE_LEVELS.ABSTAINED : null,
              modelId: route.routerModelId,
              inputTokens: route.routerInputTokens,
              outputTokens: route.routerOutputTokens,
            });
            return;
          }
        }

        const retrieval = await (earlyRetrieval ??
          startRetrieval(
            route?.searchQuery ?? retrievalQuery,
            Promise.resolve(toSearchPlan(route))
          ));

        const retrievalMs = Date.now() - retrievalStart;

        if (retrieval.shouldAbstain) {
          const reasonDetail =
            retrieval.activeDocumentCount === 0
              ? 'Your workspace has no documents ready to search.'
              : `Checked ${pluralize(retrieval.activeDocumentCount, 'document')}. No passage was a close enough match.`;

          pushTrace({
            id: 'retrieve',
            label: 'Document search',
            detail: reasonDetail,
            status: 'abstained',
            durationMs: retrievalMs,
          });

          pushTrace({
            id: 'abstain',
            label: 'Checked your documents',
            detail:
              'No matching passages found — skipped answer generation to avoid guessing.',
            status: 'abstained',
            durationMs: 0,
          });

          writer.write({
            type: 'data-citations',
            data: { items: [], confidence: CONFIDENCE_LEVELS.ABSTAINED },
          });

          await replyDirectly({
            text: buildAbstentionText(retrieval.activeDocumentCount),
            confidence: CONFIDENCE_LEVELS.ABSTAINED,
            modelId: requestedSettings.requestedModelId,
          });
          return;
        }

        pushTrace({
          id: 'retrieve',
          label: 'Document search',
          detail: retrieval.isFullContext
            ? `Short enough to read in full (${retrieval.contextChunkTokens.toLocaleString('en-US')} tokens).`
            : `Picked the ${pluralize(retrieval.citations.length, 'best passage')} from ${pluralize(retrieval.activeDocumentCount, 'document')} (${retrieval.contextChunkTokens.toLocaleString('en-US')} tokens${retrieval.wasReranked ? ', reranked' : ''}).${retrieval.searchCount > 1 ? ` Ran ${retrieval.searchCount} searches to cover every part of the question.` : ''}`,
          status: 'done',
          durationMs: retrievalMs,
        });

        writer.write({
          type: 'data-citations',
          data: {
            items: retrieval.citations,
            confidence: retrieval.confidence,
          },
        });

        activeStepId = 'generate';
        activeStepLabel = 'Answer';

        if (!resolvedModel) {
          throw modelResolutionError;
        }
        const activeModel = resolvedModel;

        // Book an estimate against the shared demo budget before generating.
        if (activeModel.keySource === 'demo') {
          const reservation = estimateDemoReservation(
            retrieval.contextChunkTokens
          );
          await reserveDemoTokens(authReq.user.userId, reservation);
          demoReservation = reservation;
        }

        let partialText = '';
        let writingStart: number | null = null;
        const startWriting = (): void => {
          writingStart = Date.now();
          pushTrace({
            id: 'generate',
            label: 'Answer',
            detail: `Using ${activeModel.modelOption.label}.`,
            status: 'running',
          });
        };

        // Timed from the call, not from the first thought: Gemini thinks in
        // silence and sends its thought summary only just before the answer.
        const thinkingStart = Date.now();
        const finishThinking = (): void => {
          if (writingStart !== null) {
            return;
          }
          pushTrace({
            id: 'think',
            label: 'Thinking',
            detail: '',
            status: 'done',
            durationMs: Date.now() - thinkingStart,
          });
          startWriting();
        };
        if (activeModel.reasoning === REASONING_EFFORTS.OFF) {
          startWriting();
        } else {
          pushTrace({
            id: 'think',
            label: 'Thinking',
            detail: '',
            status: 'running',
          });
        }

        const providerOptions = withPromptCacheKey(
          activeModel.modelOption.provider,
          activeModel.providerOptions,
          retrieval.contextKey ?? convRecord.id
        );

        const result = streamText({
          model: activeModel.model,
          system: GROUNDED_SYSTEM_PROMPT,
          messages: buildGroundedMessages({
            history: convRecord.history,
            contextBlock: retrieval.contextBlock,
            isFullContext: retrieval.isFullContext,
            userQuery,
          }),
          maxOutputTokens: getMaxOutputTokens(activeModel.reasoning),
          timeout: {
            firstChunkMs: FIRST_CHUNK_TIMEOUT_MS,
            chunkMs: STALLED_STREAM_TIMEOUT_MS,
          },
          reasoning: activeModel.reasoning,
          abortSignal: abortController.signal,
          onChunk: ({ chunk }) => {
            if (chunk.type === 'text-delta') {
              finishThinking();
              partialText += chunk.text;
            }
          },
          onError: ({ error }) => {
            console.error('[chat] generation failed:', error);
            // The provider call failed: refund the reservation. The error
            // itself reaches the client through the UI stream's onError.
            settleDemo(0);
          },
          onAbort: () => {
            // The user stopped the reply (or the connection dropped). Keep the
            // demo reservation so stopping early is never free, and save what
            // was streamed so the stored chat matches what the user saw.
            settleDemo(demoReservation);
            const stoppedText = partialText.trim();
            if (stoppedText.length === 0) {
              return;
            }
            runInBackground(
              withTenantDb(authReq.user.userId, async (tx) => {
                await tx.insert(messages).values({
                  id: assistantMessageId,
                  conversationId: convRecord.id,
                  userId: authReq.user.userId,
                  role: 'assistant',
                  content: stoppedText,
                  citations: toStoredCitations(retrieval.citations),
                  trace: recordedTrace,
                  usage: null,
                  confidence: retrieval.confidence,
                });
              }),
              'chat-abort'
            );
          },
          ...(activeModel.temperature !== undefined
            ? { temperature: activeModel.temperature }
            : {}),
          ...(Object.keys(providerOptions).length > 0
            ? { providerOptions }
            : {}),
          onFinish: async ({ text: modelText, reasoningText, usage, finishReason }) => {
            finishThinking();
            const writingMs = Date.now() - (writingStart ?? thinkingStart);
            const notice = getIncompleteAnswerNotice(modelText, finishReason);
            if (notice) {
              writeText('answer-notice', notice);
            }
            const text = modelText + (notice ?? '');
            const verification = verifyGroundedAnswer(
              text,
              retrieval.citations
            );
            const finalConfidence: ConfidenceLevel =
              verification.wasSelfAbstained
                ? CONFIDENCE_LEVELS.ABSTAINED
                : retrieval.confidence;

            pushTrace({
              id: 'generate',
              label: 'Answer',
              detail: `Written by ${activeModel.modelOption.label}.`,
              status: verification.wasSelfAbstained ? 'abstained' : 'done',
              durationMs: writingMs,
            });

            writer.write({ type: 'data-verification', data: verification });

            if (helperModel && !verification.wasSelfAbstained) {
              const checkStart = Date.now();
              const check = await checkClaims({
                answer: modelText,
                citations: retrieval.citations,
                model: helperModel,
                abortSignal: abortController.signal,
              });
              addOverhead(check.tokens, check.costUsd);
              if (check.checkedCount > 0) {
                const flagged = check.flaggedClaims.length;
                pushTrace({
                  id: 'claim-check',
                  label: 'Checked claims against sources',
                  detail:
                    flagged > 0
                      ? `${flagged} statement(s) may not be supported by the cited passage. Open the source to confirm.`
                      : `Double-checked ${check.checkedCount} statement(s) against the cited passages.`,
                  status: 'done',
                  durationMs: Date.now() - checkStart,
                  ...(flagged > 0
                    ? { flaggedClaims: check.flaggedClaims }
                    : {}),
                });
              }
            }

            if (finalConfidence !== retrieval.confidence) {
              writer.write({
                type: 'data-citations',
                data: {
                  items: retrieval.citations,
                  confidence: finalConfidence,
                },
              });
            }

            const inputTokens = usage.inputTokens ?? 0;
            const outputTokens = usage.outputTokens ?? 0;
            const reasoningTokens =
              usage.outputTokenDetails?.reasoningTokens ?? 0;
            const answerTokens = usage.totalTokens ?? inputTokens + outputTokens;
            const cachedInputTokens =
              usage.inputTokenDetails?.cacheReadTokens ?? 0;

            const answerCostUsd = estimateCostUsd(activeModel.modelOption.id, {
              inputTokens,
              outputTokens,
              cachedInputTokens,
              cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
            });

            const metrics: TokenUsageMetrics = {
              inputTokens,
              outputTokens,
              reasoningTokens,
              contextChunkTokens: retrieval.contextChunkTokens,
              totalTokens: answerTokens + overheadTokens,
              cachedInputTokens,
              overheadTokens,
              // No usage reported means the price is unknown, not zero.
              ...(answerTokens > 0 &&
              answerCostUsd !== null &&
              overheadCostUsd !== null
                ? { costUsd: answerCostUsd + overheadCostUsd }
                : {}),
              contextWindow: activeModel.modelOption.contextWindow,
              wasAbstained: verification.wasSelfAbstained,
              modelId: activeModel.modelOption.id,
              ...requestedSettings,
            };

            await withTenantDb(authReq.user.userId, async (tx) => {
              await tx.insert(messages).values({
                id: assistantMessageId,
                conversationId: convRecord.id,
                userId: authReq.user.userId,
                role: 'assistant',
                content: text,
                reasoning: reasoningText ?? null,
                citations: toStoredCitations(retrieval.citations),
                trace: recordedTrace,
                usage: metrics,
                confidence: finalConfidence,
              });
            });
            // Cached input is billed at what it costs. Some providers report
            // no usage; keep the estimate rather than refunding it then.
            settleDemo(
              answerTokens > 0
                ? answerTokens - cachedInputTokens * CACHED_TOKEN_DISCOUNT
                : demoReservation
            );

            writer.write({
              type: 'data-messageIds',
              data: {
                userMessageId: convRecord.userMessageId,
                assistantMessageId,
              },
            });
            writer.write({ type: 'data-usage', data: metrics });
          },
        });

        writer.merge(
          result.toUIMessageStream({
            sendReasoning: true,
            sendStart: false,
          })
        );
      } catch (error) {
        settleDemo(0);
        if (!abortController.signal.aborted) {
          if (!(error instanceof UserFacingError)) {
            console.error('[chat] request failed:', error);
          }
          pushTrace({
            id: activeStepId,
            label: activeStepLabel,
            detail: toClientErrorMessage(error),
            status: 'error',
          });
        }
        throw error;
      }
    },
    onError: (error) => toClientErrorMessage(error),
  });

  pipeUIMessageStreamToResponse({
    response: res,
    stream,
    // Without no-transform, a compressing proxy such as `next start` holds the
    // whole answer back until it is finished.
    headers: { 'Cache-Control': 'no-cache, no-transform' },
  });
});
