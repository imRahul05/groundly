import type { ModelMessage } from 'ai';
import { ANSWER_TIMEOUT_MS } from '../config.js';
import type { RagGraphDeps } from '../context.js';
import type { AnswerResult } from '../ports.js';

/**
 * Calls the answer model and shows its progress as the native path does:
 * "Thinking" until the first word, then "Answer" while it writes.
 */
export async function writeAnswer(
  deps: Pick<
    RagGraphDeps,
    'answerer' | 'answerThinks' | 'answerLabel' | 'onStep' | 'onText' | 'onReasoning' | 'ledger' | 'signal'
  >,
  call: { system: string; messages: ModelMessage[]; cacheScope: string }
): Promise<AnswerResult> {
  const started = Date.now();
  let writingStart: number | null = null;
  const startWriting = (): void => {
    writingStart = Date.now();
    deps.onStep({ id: 'generate', label: 'Answer', detail: `Using ${deps.answerLabel}.`, status: 'running' });
  };
  const finishThinking = (): void => {
    if (writingStart !== null) {
      return;
    }
    if (deps.answerThinks) {
      deps.onStep({ id: 'think', label: 'Thinking', detail: '', status: 'done', durationMs: Date.now() - started });
    }
    startWriting();
  };
  if (deps.answerThinks) {
    deps.onStep({ id: 'think', label: 'Thinking', detail: '', status: 'running' });
  } else {
    startWriting();
  }

  const result = await deps.answerer.generate({
    ...call,
    signal: AbortSignal.any([deps.signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]),
    onText: (delta) => {
      finishThinking();
      deps.onText(delta);
    },
    onReasoning: deps.onReasoning,
  });
  deps.ledger.record('generate', deps.answerer.modelId, result.usage);
  finishThinking();
  deps.onStep({
    id: 'generate',
    label: 'Answer',
    detail: `Written by ${deps.answerLabel}.`,
    status: 'done',
    durationMs: Date.now() - (writingStart ?? started),
  });
  return result;
}
