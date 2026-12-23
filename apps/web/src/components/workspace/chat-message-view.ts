import type { UIMessage } from 'ai';
import {
  CONFIDENCE_LEVELS,
  MODEL_CATALOG,
  getProviderModelOption,
  type CitationItem,
  type CitationVerification,
  type ConfidenceLevel,
  type ExternalCitation,
  type MessageIdsPayload,
  type ModelId,
  type PersistedMessage,
  type ReasoningEffort,
  type ScopedVersionRef,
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

export interface AttachedImageView {
  url: string;
  filename: string;
  mediaType: string;
}

export interface ExtractedMessageView {
  text: string;
  reasoning: string;
  attachedImages: AttachedImageView[];
  trace: TraceStep[];
  citations: CitationItem[];
  externalSources: ExternalCitation[];
  confidence: ConfidenceLevel | null;
  usage: TokenUsageMetrics | null;
  verification: CitationVerification | null;
  persistedAssistantId: string | null;
}

export interface VerificationNotice {
  label: string;
  title: string;
}

/** Model the user picked for an answer, even if a helper model replied. */
export function getAnswerModelId(view: ExtractedMessageView): string | null {
  return view.usage?.requestedModelId ?? view.usage?.modelId ?? null;
}

/** Label for a stored model id; null once a model has left the catalog. */
export function findModelLabel(modelId: string | null): string | null {
  if (!modelId) return null;
  return (
    MODEL_CATALOG.find((m) => m.id === modelId)?.label ??
    getProviderModelOption(modelId)?.label ??
    null
  );
}

export interface ConversationSettings {
  modelId: ModelId;
  reasoning: ReasoningEffort;
  scopeDocumentIds: string[];
  scopeVersions: ScopedVersionRef[];
}

/** What was selected when the chat was last used; null for older chats. */
export function extractConversationSettings(
  persisted: PersistedMessage[]
): ConversationSettings | null {
  for (const { usage } of [...persisted].reverse()) {
    const requested = usage?.requestedModelId ?? '';
    const model =
      MODEL_CATALOG.find((m) => m.id === requested) ??
      getProviderModelOption(requested);
    if (usage && model) {
      return {
        modelId: model.id,
        reasoning: usage.requestedReasoning ?? model.defaultReasoning,
        scopeDocumentIds: usage.scopeDocumentIds ?? [],
        scopeVersions: usage.scopeVersions ?? [],
      };
    }
  }
  return null;
}

export function getVerificationNotice(
  verification: CitationVerification | null,
  trace: TraceStep[]
): VerificationNotice | null {
  if (!verification || verification.wasSelfAbstained) {
    return null;
  }
  const flaggedClaims = trace.flatMap((step) => step.flaggedClaims ?? []);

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
  if (flaggedClaims.length > 0) {
    details.push(`Not clearly supported by its source: “${flaggedClaims[0]}”`);
  }

  if (details.length === 0) {
    return null;
  }

  const label =
    verification.invalidIndices.length > 0
      ? 'Invalid citation'
      : verification.unverifiedNumbers.length > 0
        ? 'Verify figures'
        : flaggedClaims.length > 0
          ? 'Check source'
          : 'Uncited claim detected';

  return {
    label,
    title: details.join(' · '),
  };
}

export function extractMessageView(msg: GroundlyUIMessage): ExtractedMessageView {
  let text = '';
  let reasoning = '';
  const attachedImages: AttachedImageView[] = [];
  const traceMap = new Map<string, TraceStep>();
  let citations: CitationItem[] = [];
  let confidence: ConfidenceLevel | null = null;
  let usage: TokenUsageMetrics | null = null;
  let verification: CitationVerification | null = null;
  let persistedAssistantId: string | null = null;

  for (const part of msg.parts) {
    if (part.type === 'text') {
      text += part.text;
    } else if (part.type === 'file' && part.mediaType.startsWith('image/')) {
      attachedImages.push({
        url: part.url,
        filename: part.filename ?? 'Image',
        mediaType: part.mediaType,
      });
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

  const traceList = Array.from(traceMap.values());
  const externalSources = traceList.flatMap(
    (step) => step.externalSources ?? []
  );

  return {
    text,
    reasoning,
    attachedImages,
    trace: traceList,
    citations,
    externalSources,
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
    if (m.verification) {
      parts.push({ type: 'data-verification', data: m.verification });
    }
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
