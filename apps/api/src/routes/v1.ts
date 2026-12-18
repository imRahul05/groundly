import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  askAsCaller,
  askInputSchema,
  listCallerDocuments,
  searchAsCaller,
  searchInputSchema,
  toPublicAnswer,
} from '../access/service.js';
import { createQuietSink, createSseSink, writeSseEvent } from '../answer/other-sinks.js';
import { callerRateLimit, requireCaller, type CallerRequest } from '../middleware/caller-auth.js';
import { sendRouteError, toClientErrorMessage, UserFacingError } from '../lib/errors.js';

/**
 * Groundly as a service: other apps call these with a Groundly access key
 * (`Authorization: Bearer gly_...`) and get answers grounded in the key
 * owner's documents, with citations.
 */
export const v1Router = Router();
v1Router.use(requireCaller('api'), callerRateLimit);

const answerRequestSchema = askInputSchema.extend({
  stream: z.boolean().optional(),
});

function badRequest(res: Response, error: z.ZodError): void {
  res.status(400).json({ error: 'Invalid request', details: error.flatten().fieldErrors });
}

/** Aborts when the caller goes away before the answer is finished. */
function abortOnClose(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller.signal;
}

v1Router.get('/documents', async (req: Request, res: Response) => {
  try {
    const items = await listCallerDocuments((req as CallerRequest).caller);
    res.json({ documents: items });
  } catch (err) {
    sendRouteError(res, err, 'Could not list documents');
  }
});

v1Router.post('/search', async (req: Request, res: Response) => {
  const parsed = searchInputSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    badRequest(res, parsed.error);
    return;
  }
  try {
    const result = await searchAsCaller(
      (req as CallerRequest).caller,
      parsed.data,
      abortOnClose(res)
    );
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, 'Could not search your documents');
  }
});

/**
 * Answers a question. Returns JSON by default; with `"stream": true` (or
 * `Accept: text/event-stream`) streams server-sent events instead.
 */
v1Router.post('/answers', async (req: Request, res: Response) => {
  const parsed = answerRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    badRequest(res, parsed.error);
    return;
  }
  const caller = (req as CallerRequest).caller;
  const { stream: wantsStream, ...input } = parsed.data;
  const stream = wantsStream ?? (req.headers.accept ?? '').includes('text/event-stream');
  const signal = abortOnClose(res);

  if (!stream) {
    try {
      const result = await askAsCaller(caller, input, createQuietSink(), signal);
      res.json(toPublicAnswer(result));
    } catch (err) {
      if (!signal.aborted) {
        sendRouteError(res, err, 'Could not answer this question');
      }
    }
    return;
  }

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  // no-transform stops compressing proxies from holding the stream back.
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  try {
    await askAsCaller(caller, input, createSseSink(res), signal);
  } catch (err) {
    if (!signal.aborted) {
      const status = err instanceof UserFacingError ? err.status : 500;
      if (status >= 500) {
        console.error('[v1] answer failed:', err);
      }
      writeSseEvent(res, 'error', { status, error: toClientErrorMessage(err) });
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});
