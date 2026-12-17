import type { CitationItem } from '@groundly/shared';
import { extractMessageView, type GroundlyUIMessage } from './chat-message-view';

export interface ChatOverview {
  questionCount: number;
  /** Documents any answer in this chat cited, newest first. */
  citedDocumentIds: string[];
  totalTokens: number;
  /** Statements the newest checked answer could not tie to a passage. */
  flaggedClaims: string[];
}

/** Figures for the Overview card; no React here, so it stays easy to test. */
export function summarizeChatOverview(
  messages: readonly GroundlyUIMessage[]
): ChatOverview {
  let questionCount = 0;
  let totalTokens = 0;
  let flaggedClaims: string[] = [];
  const cited: CitationItem[] = [];

  for (const message of messages) {
    if (message.role === 'user') {
      questionCount += 1;
      continue;
    }
    if (message.role !== 'assistant') continue;
    const view = extractMessageView(message);
    totalTokens += view.usage?.totalTokens ?? 0;
    cited.unshift(...view.citations);
    const check = view.trace.find((step) => step.id === 'claim-check');
    if (check) {
      flaggedClaims = check.flaggedClaims ?? [];
    }
  }

  return {
    questionCount,
    citedDocumentIds: Array.from(new Set(cited.map((c) => c.documentId))),
    totalTokens,
    flaggedClaims,
  };
}
