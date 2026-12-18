import type { TraceStep } from '@groundly/shared';
import type { Response } from 'express';
import { toPublicAnswer, toPublicCitation } from '../access/service.js';
import type { AnswerSink } from './sink.js';

/** A sink that only reports trace steps, for callers that want the final answer. */
export function createQuietSink(onStep?: (step: TraceStep) => void): AnswerSink {
  const noop = (): void => undefined;
  return {
    start: noop,
    trace: (step) => onStep?.(step),
    citations: noop,
    reasoningDelta: noop,
    answerDelta: noop,
    liveOutputDone: noop,
    textBlock: noop,
    verification: noop,
    finish: noop,
  };
}

/** Writes one server-sent event. */
export function writeSseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Streams an answer to another app as server-sent events:
 * `conversation`, `step`, `citations`, `delta` (answer text), `verification`
 * and finally `done` with the whole answer. Errors are sent as `error`.
 */
export function createSseSink(res: Response): AnswerSink {
  return {
    start: (conversation) => writeSseEvent(res, 'conversation', conversation),
    trace: (step) =>
      writeSseEvent(res, 'step', {
        id: step.id,
        label: step.label,
        detail: step.detail,
        status: step.status,
      }),
    citations: (items, confidence) =>
      writeSseEvent(res, 'citations', { citations: items.map(toPublicCitation), confidence }),
    reasoningDelta: () => undefined,
    answerDelta: (delta) => writeSseEvent(res, 'delta', { text: delta }),
    liveOutputDone: () => undefined,
    textBlock: (_kind, text) => writeSseEvent(res, 'delta', { text }),
    verification: (result) => writeSseEvent(res, 'verification', result),
    finish: (result) => writeSseEvent(res, 'done', toPublicAnswer(result)),
  };
}
