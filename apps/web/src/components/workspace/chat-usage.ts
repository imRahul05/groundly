import type { TokenUsageMetrics } from '@groundly/shared';
import { extractMessageView, type GroundlyUIMessage } from './chat-message-view';

export interface ChatUsage {
  latestUsage: TokenUsageMetrics | null;
  /** Null when some answers in the chat have no recorded cost. */
  chatCostUsd: number | null;
}

/** Latest answer's usage and the cost of the whole chat. */
export function summarizeChatUsage(
  messages: readonly GroundlyUIMessage[]
): ChatUsage {
  let latestUsage: TokenUsageMetrics | null = null;
  let chatCostUsd: number | null = 0;
  for (const message of messages) {
    const { usage } = extractMessageView(message);
    if (!usage) continue;
    latestUsage = usage;
    chatCostUsd =
      chatCostUsd === null || usage.costUsd === undefined
        ? null
        : chatCostUsd + usage.costUsd;
  }
  return { latestUsage, chatCostUsd };
}
