import type { UIMessageStreamWriter } from 'ai';
import { answerQuestion, type AnswerRequest } from '../answer/engine.js';
import { createUIStreamSink } from '../answer/ui-stream-sink.js';
import type { GroundlyStreamMessage } from './types.js';

export interface ChatTurnRequest extends AnswerRequest {
  writer: UIMessageStreamWriter<GroundlyStreamMessage>;
}

/** Runs one web chat question and streams it to the browser. */
export async function runChatTurn(request: ChatTurnRequest): Promise<void> {
  const { writer, ...answerRequest } = request;
  await answerQuestion(answerRequest, createUIStreamSink(writer));
}
