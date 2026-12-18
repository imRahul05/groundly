import type { UIMessageStreamWriter } from 'ai';
import type { GroundlyStreamMessage } from '../chat/types.js';
import type { AnswerSink } from './sink.js';

const TEXT_BLOCK_IDS = { reply: 'direct-reply', notice: 'answer-notice' } as const;

/** Turns answer progress into the AI SDK stream the web chat reads. */
export function createUIStreamSink(
  writer: UIMessageStreamWriter<GroundlyStreamMessage>
): AnswerSink {
  let reasoningOpen = false;
  let answerOpen = false;
  const closeReasoning = (): void => {
    if (reasoningOpen) {
      writer.write({ type: 'reasoning-end', id: 'reasoning' });
      reasoningOpen = false;
    }
  };

  return {
    start(conversation) {
      writer.write({ type: 'start' });
      writer.write({ type: 'data-conversation', data: conversation });
    },
    trace(step) {
      writer.write({ type: 'data-trace', data: step });
    },
    citations(items, confidence) {
      writer.write({ type: 'data-citations', data: { items, confidence } });
    },
    reasoningDelta(delta) {
      if (!reasoningOpen) {
        writer.write({ type: 'reasoning-start', id: 'reasoning' });
        reasoningOpen = true;
      }
      writer.write({ type: 'reasoning-delta', id: 'reasoning', delta });
    },
    answerDelta(delta) {
      closeReasoning();
      if (!answerOpen) {
        writer.write({ type: 'text-start', id: 'answer' });
        answerOpen = true;
      }
      writer.write({ type: 'text-delta', id: 'answer', delta });
    },
    liveOutputDone() {
      closeReasoning();
      if (answerOpen) {
        writer.write({ type: 'text-end', id: 'answer' });
        answerOpen = false;
      }
    },
    textBlock(kind, text) {
      const id = TEXT_BLOCK_IDS[kind];
      writer.write({ type: 'text-start', id });
      writer.write({ type: 'text-delta', id, delta: text });
      writer.write({ type: 'text-end', id });
    },
    verification(result) {
      writer.write({ type: 'data-verification', data: result });
    },
    finish(result) {
      writer.write({
        type: 'data-messageIds',
        data: {
          userMessageId: result.userMessageId,
          assistantMessageId: result.assistantMessageId,
        },
      });
      writer.write({ type: 'data-usage', data: result.usage });
      writer.write({ type: 'finish', finishReason: 'stop' });
    },
  };
}
