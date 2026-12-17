import type { CitationItem } from '@groundly/shared';
import {
  extractMessageView,
  type ExtractedMessageView,
  type GroundlyUIMessage,
} from './chat-message-view';

/** Passages an answer relied on; when nothing was checked, every passage it was given. */
export function getCitedSources(view: ExtractedMessageView): CitationItem[] {
  const cited = view.verification
    ? view.citations.filter((c) => view.verification?.citedIndices.includes(c.index))
    : view.citations;
  return cited.length > 0 ? cited : view.citations;
}

export interface AnswerContext {
  /** The passages of the answer the clicked citation belongs to. */
  sources: CitationItem[];
  /** The question that answer replied to; null when it cannot be found. */
  question: string | null;
}

function questionBefore(
  messages: readonly GroundlyUIMessage[],
  assistantIndex: number
): string | null {
  for (let i = assistantIndex - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role === 'user') {
      return extractMessageView(message).text.trim() || null;
    }
  }
  return null;
}

/** The answer a citation came from, searching the newest answers first. */
export function findAnswerContext(
  messages: readonly GroundlyUIMessage[],
  citation: CitationItem
): AnswerContext {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== 'assistant') continue;
    const view = extractMessageView(message);
    if (view.citations.some((c) => c.chunkId === citation.chunkId)) {
      const sources = getCitedSources(view);
      return {
        sources: sources.some((c) => c.chunkId === citation.chunkId)
          ? sources
          : [...sources, citation],
        question: questionBefore(messages, i),
      };
    }
  }
  return { sources: [citation], question: null };
}

/** Sources of the newest answer that has any, for the panel when nothing is open. */
export function getLatestAnswerContext(
  messages: readonly GroundlyUIMessage[]
): AnswerContext | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== 'assistant') continue;
    const sources = getCitedSources(extractMessageView(message));
    if (sources.length > 0) {
      return { sources, question: questionBefore(messages, i) };
    }
  }
  return null;
}
