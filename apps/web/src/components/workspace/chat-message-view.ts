import type { UIMessage } from 'ai';
import {
  CONFIDENCE_LEVELS,
  type CitationItem,
  type CitationVerification,
  type ConfidenceLevel,
  type MessageIdsPayload,
  type PersistedMessage,
  type TokenUsageMetrics,
  type TraceStep,
} from '@groundly/shared';

/**
 * Chat message types and pure helpers shared by the workspace shell and the
 * per-message renderer. No React here, so these stay easy to test and reuse.
 */

export type GroundlyUIMessage = UIMessage<
  never,
  {
    conversation: { id: string; title: string };
    trace: TraceStep;
    citations: { items: CitationItem[]; confidence: ConfidenceLevel };
    usage: TokenUsageMetrics;
    verification: CitationVerification;
    messageIds: MessageIdsPayload;
  }
>;

export interface ExtractedMessageView {
  text: string;
  reasoning: string;
  trace: TraceStep[];
  citations: CitationItem[];
  confidence: ConfidenceLevel | null;
  usage: TokenUsageMetrics | null;
  verification: CitationVerification | null;
  persistedAssistantId: string | null;
}

export interface VerificationNotice {
  label: string;
  title: string;
}

export function formatCompactQuota(value: number): string {
  if (value >= 1000) {
    const thousands = value / 1000;
    const formatted =
      thousands >= 10 || Number.isInteger(thousands)
        ? Math.round(thousands).toString()
        : thousands.toFixed(1);
    return `${formatted}k`;
  }
  return value.toLocaleString();
}

export function getVerificationNotice(
  verification: CitationVerification | null
): VerificationNotice | null {
  if (!verification || verification.wasSelfAbstained) {
    return null;
  }

  const details: string[] = [];
  if (verification.invalidIndices.length > 0) {
    details.push(
      `Invalid citation reference(s): [${verification.invalidIndices.join(', ')}]`
    );
  }
  if (verification.unverifiedNumbers.length > 0) {
    const sample = verification.unverifiedNumbers.slice(0, 5).join(', ');
    details.push(`Unverified figure(s): ${sample}`);
  }
  if (verification.hasUncitedFactualClaims) {
    details.push('Contains factual statement(s) without inline citations');
  }

  if (details.length === 0) {
    return null;
  }

  const label =
    verification.invalidIndices.length > 0
      ? 'Invalid citation'
      : verification.unverifiedNumbers.length > 0
        ? 'Verify figures'
        : 'Uncited claim detected';

  return {
    label,
    title: details.join(' · '),
  };
}

export function extractMessageView(msg: GroundlyUIMessage): ExtractedMessageView {
  let text = '';
  let reasoning = '';
  const traceMap = new Map<string, TraceStep>();
  let citations: CitationItem[] = [];
  let confidence: ConfidenceLevel | null = null;
  let usage: TokenUsageMetrics | null = null;
  let verification: CitationVerification | null = null;
  let persistedAssistantId: string | null = null;

  for (const part of msg.parts) {
    if (part.type === 'text') {
      text += part.text;
    } else if (part.type === 'reasoning') {
      reasoning += part.text;
    } else if (part.type === 'data-trace') {
      traceMap.set(part.data.id, part.data);
    } else if (part.type === 'data-citations') {
      citations = part.data.items;
      confidence = part.data.confidence;
    } else if (part.type === 'data-usage') {
      usage = part.data;
    } else if (part.type === 'data-verification') {
      verification = part.data;
    } else if (part.type === 'data-messageIds') {
      persistedAssistantId = part.data.assistantMessageId;
    }
  }

  return {
    text,
    reasoning,
    trace: Array.from(traceMap.values()),
    citations,
    confidence,
    usage,
    verification,
    persistedAssistantId,
  };
}

export function extractConversationDocumentIds(
  persisted: PersistedMessage[]
): string[] {
  const seen = new Set<string>();
  for (const msg of persisted) {
    for (const citation of msg.citations) {
      if (citation.documentId) {
        seen.add(citation.documentId);
      }
    }
  }
  return Array.from(seen);
}

export function mapPersistedToUiMessages(
  persisted: PersistedMessage[]
): GroundlyUIMessage[] {
  return persisted.map((m) => {
    const parts: GroundlyUIMessage['parts'] = [];
    for (const step of m.trace) {
      parts.push({ type: 'data-trace', data: step });
    }
    if (m.citations.length > 0 || m.confidence) {
      parts.push({
        type: 'data-citations',
        data: {
          items: m.citations,
          confidence: m.confidence ?? CONFIDENCE_LEVELS.MEDIUM,
        },
      });
    }
    if (m.reasoning) {
      parts.push({ type: 'reasoning', text: m.reasoning });
    }
    parts.push({ type: 'text', text: m.content });
    if (m.usage) {
      parts.push({ type: 'data-usage', data: m.usage });
    }
    return {
      id: m.id,
      role: m.role,
      parts,
    };
  });
}
