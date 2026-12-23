import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { createUIMessageStream, pipeUIMessageStreamToResponse } from 'ai';
import { chatRequestSchema } from '@groundly/shared';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { extractTextFromIncomingMessage } from '../services/chat-history.js';
import { resolveVisionPlan } from '../services/vision/vision-router.js';
import { runChatTurn } from '../chat/run-turn.js';
import { startTurn, type StartedTurn } from '../chat/start-turn.js';
import type { GroundlyStreamMessage } from '../chat/types.js';
import { sendRouteError, toClientErrorMessage } from '../lib/errors.js';
import { trackGroundlyChatTurn } from '../services/usage-stats.js';

export type { GroundlyStreamMessage } from '../chat/types.js';

/** Longest question accepted, roughly 4,000 tokens. */
const MAX_QUESTION_CHARS = 16_000;

export const chatRouter = Router();
chatRouter.use(requireAuth);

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

  const {
    conversationId,
    modelId,
    reasoningEffort,
    documentIds,
    versionIds,
    images,
    visionMode,
    referenceUrls,
    enableWebSearch,
  } = parsed.data;
  const hasImages = Boolean(images && images.length > 0);
  const hasReferenceUrls = Boolean(referenceUrls && referenceUrls.length > 0);
  const visionPlan = resolveVisionPlan({ modelId, visionMode, hasImages });
  if (visionPlan.strategy === 'unsupported') {
    res.status(400).json({ error: visionPlan.reason });
    return;
  }

  // Only the newest user message is taken from the request body; earlier
  // turns are loaded from the database below.
  const latestUserMsg = [...parsed.data.messages]
    .reverse()
    .find((m) => m.role === 'user');
  const rawUserQuery = latestUserMsg
    ? extractTextFromIncomingMessage(latestUserMsg)
    : '';
  const userQuery =
    rawUserQuery.length > 0
      ? rawUserQuery
      : hasImages
        ? 'Analyze the attached image(s).'
        : hasReferenceUrls
          ? 'Summarize the attached reference link(s).'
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
      versionIds,
    });
  } catch (err) {
    sendRouteError(res, err, 'Could not start this chat turn');
    return;
  }

  trackGroundlyChatTurn(authReq.user.userId, modelId);

  const stream = createUIMessageStream<GroundlyStreamMessage>({
    execute: ({ writer }) =>
      runChatTurn({
        writer,
        userId: authReq.user.userId,
        sessionKeys: authReq.sessionKeys,
        modelId,
        reasoningEffort,
        documentIds,
        versionIds,
        images,
        visionMode,
        referenceUrls,
        enableWebSearch,
        userQuery,
        turn: convRecord,
        assistantMessageId,
        signal: abortController.signal,
      }),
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
