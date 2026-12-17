import type { UIMessage } from 'ai';
import type {
  CitationItem,
  CitationVerification,
  ConfidenceLevel,
  MessageIdsPayload,
  TokenUsageMetrics,
  TraceStep,
} from '@groundly/shared';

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
