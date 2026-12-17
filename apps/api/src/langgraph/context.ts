import type { z } from 'zod';
import type { CitationItem, ConfidenceLevel, TraceStep } from '@groundly/shared';
import type { ConversationHistory } from '../services/chat-history.js';
import { HELPER_TIMEOUT_MS } from './config.js';
import type { CallRole, UsageLedger } from './ledger.js';
import type {
  AnswerModel,
  DocumentAccess,
  HelperModel,
  RetrievalResult,
  RetrieveRequest,
} from './ports.js';

export interface RagGraphDeps {
  question: string;
  history: ConversationHistory;
  /** Section names of the active documents, one document per line. */
  outline: string;
  documentTitles: string[];
  /** The conversation id: groups prompts that share a prefix when no context key exists. */
  cacheScope: string;
  /** A first question that plainly asks something is searched without planning. */
  plainFirstQuestion: boolean;
  /** Names shown in the trace. */
  helperLabel: string;
  answerLabel: string;
  helper: HelperModel;
  /** The user's chosen model at low reasoning, for the second look at a document. */
  looker: HelperModel;
  answerer: AnswerModel;
  /** Whether the answer model thinks, which decides the "Thinking" step. */
  answerThinks: boolean;
  /** The native retrieval, including its context completion. */
  retrieve: (request: RetrieveRequest) => Promise<RetrievalResult>;
  documents: DocumentAccess;
  ledger: UsageLedger;
  onStep: (step: TraceStep) => void;
  /** Called once the passages the answer will cite are fixed. */
  onCitations: (citations: CitationItem[], confidence: ConfidenceLevel) => void;
  onText: (delta: string) => void;
  onReasoning: (delta: string) => void;
  /** Books more of the user's token budget before a large job. */
  reserveTokens?: (tokens: number) => Promise<void>;
  /** Tokens the user may still spend on the shared key; null when they are not limited. */
  remainingTokens?: () => Promise<number | null>;
  /** Client disconnect plus the overall time limit. */
  signal: AbortSignal;
}

/** Runs one helper call; a failure returns null so the graph goes on. */
export type HelperDeps = Pick<RagGraphDeps, 'helper' | 'ledger' | 'signal'>;

export function createHelperCaller(deps: HelperDeps) {
  /** Roles whose last call was blocked by the provider's safety filter. */
  const blocked = new Set<CallRole>();
  async function callHelper<S extends z.ZodType>(
    role: CallRole,
    schema: S,
    system: string,
    prompt: string,
    timeoutMs: number = HELPER_TIMEOUT_MS
  ): Promise<z.infer<S> | null> {
    try {
      const result = await deps.helper.callStructured({
        name: role,
        schema,
        system,
        prompt,
        signal: AbortSignal.any([deps.signal, AbortSignal.timeout(timeoutMs)]),
      });
      deps.ledger.record(role, deps.helper.modelId, result.usage);
      if (result.blocked) {
        blocked.add(role);
      }
      return result.data;
    } catch (error) {
      if (deps.signal.aborted) {
        throw error;
      }
      // Helpers never block an answer. Only the error's name is logged.
      console.warn(
        `[langgraph] ${role} step skipped: ${error instanceof Error ? error.name : 'failed'}`
      );
      return null;
    }
  }
  return Object.assign(callHelper, { blocked });
}

export type HelperCaller = ReturnType<typeof createHelperCaller>;

export function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}

export function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function cleanSearches(
  raw: string[],
  exclude: string[],
  limit: number
): string[] {
  const seen = new Set(exclude.map((q) => q.trim().toLowerCase()));
  const cleaned: string[] = [];
  for (const item of raw) {
    const text = clip(item.replace(/\s+/g, ' ').trim(), 200);
    const key = text.toLowerCase();
    if (text === '' || seen.has(key)) {
      continue;
    }
    seen.add(key);
    cleaned.push(text);
    if (cleaned.length === limit) {
      break;
    }
  }
  return cleaned;
}
