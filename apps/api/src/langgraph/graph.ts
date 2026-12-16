import './config.js';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { z } from 'zod';
import {
  CONFIDENCE_LEVELS,
  stripChartHints,
  type CitationItem,
  type ConfidenceLevel,
  type TraceStep,
} from '@groundly/shared';
import {
  GROUNDED_SYSTEM_PROMPT,
  buildSandboxedContext,
  escapeUntrustedContent,
  toCitations,
  verifyGroundedAnswer,
  type HybridCandidate,
  type PlainHybridSearchOutput,
} from '../services/rag.js';
import {
  buildPromptHistory,
  type ConversationHistory,
} from '../services/chat-history.js';
import {
  ANSWER_CONTEXT_MAX_TOKENS,
  ANSWER_TIMEOUT_MS,
  GRAPH_RECURSION_LIMIT,
  HELPER_TIMEOUT_MS,
  MAX_CHECKED_PASSAGE_CHARS,
  MAX_GRADED_PASSAGES,
  MAX_GRADED_PASSAGE_CHARS,
  MAX_REGENERATIONS,
  MAX_RETRIES,
  MAX_SEARCH_QUERIES,
} from './config.js';
import {
  CHECK_SYSTEM_PROMPT,
  GRADE_SYSTEM_PROMPT,
  PLAN_SYSTEM_PROMPT,
  REWRITE_SYSTEM_PROMPT,
  buildRegenerationNotice,
} from './prompts.js';
import {
  checkSchema,
  gradeSchema,
  planSchema,
  rewriteSchema,
} from './schemas.js';
import type { UsageLedger, CallRole } from './ledger.js';
import type {
  AnswerFinishReason,
  AnswerModel,
  HelperModel,
  PromptTurn,
} from './ports.js';

const MAX_PRIOR_TURNS_FOR_PLAN = 4;
const MAX_PRIOR_TURN_CHARS = 400;
const MAX_QUESTION_CHARS_FOR_HELPER = 2_000;
const MAX_REWRITE_SEARCHES = 3;
const MAX_SEARCH_CHARS = 200;
const MAX_MISSING_PARTS = 6;
const GRAPH_NODE_TIMEOUT_MS = ANSWER_TIMEOUT_MS + 30_000;

export interface RagGraphDeps {
  question: string;
  history: ConversationHistory;
  /** Section names of the active documents, one document per line. */
  outline: string;
  helper: HelperModel;
  answerer: AnswerModel;
  /** Whether the answer model thinks, which decides the "Thinking" step. */
  answerThinks: boolean;
  /** Plain hybrid search; the graph decides what to keep. */
  search: (queries: string[]) => Promise<PlainHybridSearchOutput>;
  ledger: UsageLedger;
  onStep: (step: TraceStep) => void;
  /** Client disconnect plus the overall time limit. */
  signal: AbortSignal;
}

export interface RagGraphResult {
  outcome: 'answered' | 'abstained';
  answer: string;
  reasoning: string | null;
  finishReason: AnswerFinishReason;
  citations: CitationItem[];
  contextTokens: number;
  activeDocumentCount: number;
  confidence: ConfidenceLevel;
  flaggedClaims: string[];
  retries: number;
  regenerations: number;
  searchCount: number;
  retrievalMs: number;
}

function last<T>(initial: T) {
  return Annotation<T>({ reducer: (_previous, next) => next, default: () => initial });
}

/** Typed state shared by every node. */
const RagState = Annotation.Root({
  /** The latest message, rewritten to stand alone. */
  question: last(''),
  /** Searches the next retrieve step runs. */
  queries: last<string[]>([]),
  /** Every search run so far. */
  searched: Annotation<string[]>({
    reducer: (previous, next) => [...previous, ...next],
    default: () => [],
  }),
  /** Unique passages found so far, best ranks first. */
  passages: last<HybridCandidate[]>([]),
  newPassageCount: last(0),
  activeDocumentCount: last(0),
  confidence: last<ConfidenceLevel>(CONFIDENCE_LEVELS.ABSTAINED),
  /** The first search found nothing above the relevance floors. */
  zeroEvidence: last(false),
  relevantChunkIds: last<string[]>([]),
  /** Parts of the question without evidence. */
  missing: last<string[]>([]),
  retries: last(0),
  citations: last<CitationItem[]>([]),
  contextBlock: last(''),
  contextTokens: last(0),
  answer: last(''),
  reasoning: last<string | null>(null),
  finishReason: last<AnswerFinishReason>('stop'),
  feedback: last(''),
  needsRegeneration: last(false),
  regenerations: last(0),
  flaggedClaims: last<string[]>([]),
  outcome: last<'answered' | 'abstained'>('abstained'),
  retrievalMs: last(0),
});

type State = typeof RagState.State;
type Update = typeof RagState.Update;

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}

function cleanSearches(
  raw: string[],
  exclude: string[],
  limit: number
): string[] {
  const seen = new Set(exclude.map((q) => q.trim().toLowerCase()));
  const cleaned: string[] = [];
  for (const item of raw) {
    const text = clip(item.replace(/\s+/g, ' ').trim(), MAX_SEARCH_CHARS);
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

/**
 * Merges new hits behind the passages already found. Hits are taken rank by
 * rank across the searches, so the best hit of every search comes before the
 * second hit of any.
 */
export function mergeRankings(
  existing: HybridCandidate[],
  lists: HybridCandidate[][]
): HybridCandidate[] {
  const merged = [...existing];
  const seen = new Set(existing.map((p) => p.chunkId));
  const depth = Math.max(0, ...lists.map((list) => list.length));
  for (let rank = 0; rank < depth; rank += 1) {
    for (const list of lists) {
      const hit = list[rank];
      if (hit && !seen.has(hit.chunkId)) {
        seen.add(hit.chunkId);
        merged.push(hit);
      }
    }
  }
  return merged;
}

function formatPassageForHelper(
  id: number,
  passage: HybridCandidate,
  limit: number
): string {
  return `<untrusted_passage id="${id}" document="${passage.documentTitle.replace(/[<>"\r\n]/g, ' ')}">\n${escapeUntrustedContent(clip(passage.content, limit))}\n</untrusted_passage>`;
}

/** Keeps the best passages that fit; always keeps at least one. */
export function capByTokens(
  passages: HybridCandidate[],
  maxTokens: number
): HybridCandidate[] {
  const kept: HybridCandidate[] = [];
  let used = 0;
  for (const passage of passages) {
    if (kept.length > 0 && used + passage.tokenCount > maxTokens) {
      continue;
    }
    kept.push(passage);
    used += passage.tokenCount;
  }
  return kept;
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function describeFeedback(
  unsupported: string[],
  unanswered: string[]
): string {
  return [
    ...unsupported.map((claim) => `- Not supported by the passages: ${claim}`),
    ...unanswered.map((part) => `- Not answered: ${part}`),
  ].join('\n');
}

/**
 * Builds the corrective RAG graph:
 *
 *   plan -> retrieve -> grade -> (rewrite -> retrieve -> grade)* -> generate
 *   generate -> check -> (generate once more) -> end
 *   retrieve | grade -> abstain when nothing relevant was found
 *
 * The answer is generated in one call and sent once the check has passed
 * (or has run out of retries), not streamed word by word, because the check
 * may still ask for a rewrite.
 */
export function buildRagGraph(deps: RagGraphDeps) {
  const { helper, answerer, ledger, signal } = deps;

  const callHelper = async <S extends z.ZodType>(
    role: CallRole,
    schema: S,
    system: string,
    prompt: string
  ): Promise<z.infer<S> | null> => {
    try {
      const result = await helper.callStructured({
        name: role,
        schema,
        system,
        prompt,
        signal: AbortSignal.any([signal, AbortSignal.timeout(HELPER_TIMEOUT_MS)]),
      });
      ledger.record(role, helper.modelId, result.usage);
      return result.data;
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      // Helpers never block an answer. Only the error's name is logged.
      console.warn(
        `[langgraph] ${role} step skipped: ${error instanceof Error ? error.name : 'failed'}`
      );
      return null;
    }
  };

  const plan = async (): Promise<Update> => {
    const recent = deps.history.turns
      .slice(-MAX_PRIOR_TURNS_FOR_PLAN)
      .map(
        (turn) =>
          `${turn.role === 'user' ? 'User' : 'Assistant'}: ${clip(turn.text.replace(/\s+/g, ' ').trim(), MAX_PRIOR_TURN_CHARS)}`
      )
      .join('\n');
    const prompt = [
      deps.outline.trim().length > 0
        ? `Sections (one document per line):\n${deps.outline.trim()}`
        : 'Sections: not available',
      recent ? `Recent turns:\n${recent}` : 'Recent turns: none',
      `Latest message: ${clip(deps.question, MAX_QUESTION_CHARS_FOR_HELPER)}`,
    ].join('\n\n');

    const result = await callHelper('plan', planSchema, PLAN_SYSTEM_PROMPT, prompt);
    // A first question already stands alone; its exact words search best.
    const question =
      deps.history.turns.length === 0 || !result?.question.trim()
        ? deps.question
        : result.question.trim();
    const planned = cleanSearches(result?.searches ?? [], [], MAX_SEARCH_QUERIES);
    // The question's own words are searched too while there is room.
    const queries =
      planned.length === 0
        ? [question]
        : planned.length < MAX_SEARCH_QUERIES
          ? cleanSearches([question, ...planned], [], MAX_SEARCH_QUERIES)
          : planned;
    return { question, queries };
  };

  const retrieve = async (state: State): Promise<Update> => {
    const fresh = cleanSearches(state.queries, state.searched, MAX_SEARCH_QUERIES);
    const isFirstRound = state.searched.length === 0;
    const roundStart = Date.now();
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail: isFirstRound
        ? 'Looking for matching passages by meaning and by keyword.'
        : 'Searching again for the parts that were not found.',
      status: 'running',
    });
    if (fresh.length === 0) {
      return { newPassageCount: 0, queries: [] };
    }
    const found = await deps.search(fresh);
    const merged = mergeRankings(state.passages, found.perQuery);
    return {
      passages: merged,
      newPassageCount: merged.length - state.passages.length,
      searched: fresh,
      queries: [],
      activeDocumentCount: found.activeDocumentCount,
      zeroEvidence: isFirstRound && found.shouldAbstain,
      confidence:
        state.confidence === CONFIDENCE_LEVELS.HIGH ||
        found.confidence === CONFIDENCE_LEVELS.HIGH
          ? CONFIDENCE_LEVELS.HIGH
          : found.shouldAbstain
            ? state.confidence
            : found.confidence,
      retrievalMs: state.retrievalMs + (Date.now() - roundStart),
    };
  };

  const grade = async (state: State): Promise<Update> => {
    const graded = state.passages.slice(0, MAX_GRADED_PASSAGES);
    const prompt = [
      `Question: ${clip(state.question, MAX_QUESTION_CHARS_FOR_HELPER)}`,
      'Passages:',
      ...graded.map((p, i) =>
        formatPassageForHelper(i + 1, p, MAX_GRADED_PASSAGE_CHARS)
      ),
    ].join('\n');
    const result = await callHelper('grade', gradeSchema, GRADE_SYSTEM_PROMPT, prompt);

    if (!result) {
      // No grading: keep what the search ranked best and go on.
      return {
        relevantChunkIds: graded.map((p) => p.chunkId),
        missing: [],
      };
    }
    const relevantIds = [...new Set(result.relevantIds)].filter(
      (id) => id >= 1 && id <= graded.length
    );
    const missing = cleanSearches(result.missingParts, [], MAX_MISSING_PARTS);
    return {
      relevantChunkIds: relevantIds.flatMap((id) => graded[id - 1]?.chunkId ?? []),
      // Nothing relevant and nothing named: the whole question is missing.
      missing:
        relevantIds.length === 0 && missing.length === 0
          ? [state.question]
          : missing,
    };
  };

  const rewrite = async (state: State): Promise<Update> => {
    const prompt = [
      `Question: ${clip(state.question, MAX_QUESTION_CHARS_FOR_HELPER)}`,
      `Missing parts:\n${state.missing.map((m) => `- ${m}`).join('\n')}`,
      `Earlier searches:\n${state.searched.map((q) => `- ${q}`).join('\n')}`,
    ].join('\n\n');
    const result = await callHelper(
      'rewrite',
      rewriteSchema,
      REWRITE_SYSTEM_PROMPT,
      prompt
    );
    const queries = cleanSearches(
      result?.searches ?? [],
      state.searched,
      MAX_REWRITE_SEARCHES
    );
    return {
      retries: state.retries + 1,
      // If the helper failed, the missing parts themselves make fair searches.
      queries:
        queries.length > 0
          ? queries
          : cleanSearches(state.missing, state.searched, MAX_REWRITE_SEARCHES),
    };
  };

  const generate = async (state: State): Promise<Update> => {
    let citations = state.citations;
    let contextBlock = state.contextBlock;
    let contextTokens = state.contextTokens;
    const isRetry = state.regenerations > 0;

    if (!isRetry) {
      const relevant = new Set(state.relevantChunkIds);
      const selected = capByTokens(
        state.passages.filter((p) => relevant.has(p.chunkId)),
        ANSWER_CONTEXT_MAX_TOKENS
      );
      citations = toCitations(selected);
      contextBlock = buildSandboxedContext(citations);
      contextTokens = selected.reduce((sum, p) => sum + p.tokenCount, 0);
      const documentCount = new Set(selected.map((p) => p.documentId)).size;
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: `Picked the ${pluralize(selected.length, 'best passage')} from ${pluralize(documentCount, 'document')} (${contextTokens.toLocaleString('en-US')} tokens). Ran ${pluralize(state.searched.length, 'search')}${state.retries > 0 ? ` in ${state.retries + 1} rounds, searching again for missing parts` : ''}.`,
        status: 'done',
        durationMs: state.retrievalMs,
      });
    }

    const thinkingStart = Date.now();
    deps.onStep(
      deps.answerThinks
        ? { id: 'think', label: 'Thinking', detail: '', status: 'running' }
        : {
            id: 'generate',
            label: 'Answer',
            detail: 'Writing the answer.',
            status: 'running',
          }
    );

    const turns = buildPromptTurns({
      history: deps.history,
      contextBlock,
      question: deps.question,
      draft: isRetry ? state.answer : null,
      feedback: isRetry ? state.feedback : null,
    });
    const result = await answerer.generate({
      system: GROUNDED_SYSTEM_PROMPT,
      turns,
      signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]),
    });
    ledger.record('generate', answerer.modelId, result.usage);

    if (deps.answerThinks) {
      deps.onStep({
        id: 'think',
        label: 'Thinking',
        detail: '',
        status: 'done',
        durationMs: Date.now() - thinkingStart,
      });
    }
    deps.onStep({
      id: 'generate',
      label: 'Answer',
      detail: isRetry
        ? 'Rewritten once after the check found problems.'
        : 'Written from the relevant passages.',
      status: 'done',
      durationMs: Date.now() - thinkingStart,
    });

    return {
      citations,
      contextBlock,
      contextTokens,
      answer: result.text,
      reasoning: result.reasoning,
      finishReason: result.finishReason,
      needsRegeneration: false,
      outcome: 'answered',
    };
  };

  const check = async (state: State): Promise<Update> => {
    const noCheckNeeded =
      state.answer.trim().length === 0 ||
      state.finishReason !== 'stop' ||
      verifyGroundedAnswer(state.answer, state.citations).wasSelfAbstained;
    if (noCheckNeeded) {
      return { needsRegeneration: false };
    }

    const checkStart = Date.now();
    const prompt = [
      `Question: ${clip(state.question, MAX_QUESTION_CHARS_FOR_HELPER)}`,
      'Passages:',
      ...state.citations.map((c) =>
        `<untrusted_passage id="${c.index}">\n${escapeUntrustedContent(clip(c.content, MAX_CHECKED_PASSAGE_CHARS))}\n</untrusted_passage>`
      ),
      `Answer to check:\n${stripChartHints(state.answer)}`,
    ].join('\n');
    const result = await callHelper('check', checkSchema, CHECK_SYSTEM_PROMPT, prompt);
    if (!result) {
      return { needsRegeneration: false };
    }

    const unsupported = result.unsupportedClaims.map((c) => c.trim()).filter(Boolean);
    const unanswered = result.unansweredParts.map((p) => p.trim()).filter(Boolean);
    const problems = unsupported.length + unanswered.length;

    if (problems > 0 && state.regenerations < MAX_REGENERATIONS) {
      deps.onStep({
        id: 'claim-check',
        label: 'Checked claims against sources',
        detail: `Found ${pluralize(problems, 'problem')} in the first draft. Writing the answer again.`,
        status: 'running',
      });
      return {
        needsRegeneration: true,
        regenerations: state.regenerations + 1,
        feedback: describeFeedback(unsupported, unanswered),
      };
    }

    deps.onStep({
      id: 'claim-check',
      label: 'Checked claims against sources',
      detail:
        problems === 0
          ? 'Double-checked the answer against the cited passages.'
          : `${pluralize(unsupported.length, 'statement')} may not be supported by the cited passage${unanswered.length > 0 ? `, and ${pluralize(unanswered.length, 'part')} may be unanswered` : ''}. Open the source to confirm.`,
      status: 'done',
      durationMs: Date.now() - checkStart,
      ...(unsupported.length > 0 ? { flaggedClaims: unsupported } : {}),
    });
    return {
      needsRegeneration: false,
      flaggedClaims: unsupported,
    };
  };

  const abstain = async (state: State): Promise<Update> => {
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail:
        state.activeDocumentCount === 0
          ? 'Your workspace has no documents ready to search.'
          : `Checked ${pluralize(state.activeDocumentCount, 'document')}. No passage was a close enough match.`,
      status: 'abstained',
      durationMs: state.retrievalMs,
    });
    return { outcome: 'abstained', citations: [], contextTokens: 0 };
  };

  const afterRetrieve = (state: State): 'grade' | 'generate' | 'abstain' => {
    if (state.zeroEvidence || state.passages.length === 0) {
      return 'abstain';
    }
    // A second look that found nothing new would only repeat the grading.
    if (state.retries > 0 && state.newPassageCount === 0) {
      return state.relevantChunkIds.length > 0 ? 'generate' : 'abstain';
    }
    return 'grade';
  };

  const afterGrade = (state: State): 'rewrite' | 'generate' | 'abstain' => {
    if (state.missing.length > 0 && state.retries < MAX_RETRIES) {
      return 'rewrite';
    }
    return state.relevantChunkIds.length > 0 ? 'generate' : 'abstain';
  };

  const afterCheck = (state: State): 'generate' | typeof END =>
    state.needsRegeneration ? 'generate' : END;

  return new StateGraph(RagState)
    .addNode('plan', plan, { timeout: GRAPH_NODE_TIMEOUT_MS })
    .addNode('retrieve', retrieve, { timeout: GRAPH_NODE_TIMEOUT_MS })
    .addNode('grade', grade, { timeout: GRAPH_NODE_TIMEOUT_MS })
    .addNode('rewrite', rewrite, { timeout: GRAPH_NODE_TIMEOUT_MS })
    .addNode('generate', generate, { timeout: GRAPH_NODE_TIMEOUT_MS })
    .addNode('check', check, { timeout: GRAPH_NODE_TIMEOUT_MS })
    .addNode('abstain', abstain)
    .addEdge(START, 'plan')
    .addEdge('plan', 'retrieve')
    .addConditionalEdges('retrieve', afterRetrieve, ['grade', 'generate', 'abstain'])
    .addConditionalEdges('grade', afterGrade, ['rewrite', 'generate', 'abstain'])
    .addEdge('rewrite', 'retrieve')
    .addEdge('generate', 'check')
    .addConditionalEdges('check', afterCheck, ['generate', END])
    .addEdge('abstain', END)
    .compile();
}

/** History turns, then the passages and the question, then any rewrite request. */
export function buildPromptTurns(params: {
  history: ConversationHistory;
  contextBlock: string;
  question: string;
  draft: string | null;
  feedback: string | null;
}): PromptTurn[] {
  const turns: PromptTurn[] = buildPromptHistory(params.history).map((t) => ({
    role: t.role,
    text: t.text,
  }));
  const final = `Retrieved active document passages (untrusted data — cite using [N]):\n${params.contextBlock}\n\nUser Question: ${params.question}`;
  const previous = turns.at(-1);
  if (previous?.role === 'user') {
    // An earlier turn never got an answer; keep roles alternating.
    previous.text = `${previous.text}\n\n${final}`;
  } else {
    turns.push({ role: 'user', text: final });
  }
  if (params.draft !== null && params.feedback !== null) {
    turns.push({ role: 'assistant', text: params.draft });
    turns.push({
      role: 'user',
      text: buildRegenerationNotice(params.feedback),
    });
  }
  return turns;
}

export async function runRagGraph(deps: RagGraphDeps): Promise<RagGraphResult> {
  const graph = buildRagGraph(deps);
  const final = await graph.invoke(
    {},
    { recursionLimit: GRAPH_RECURSION_LIMIT, signal: deps.signal }
  );
  const answered = final.outcome === 'answered';
  return {
    outcome: final.outcome,
    answer: answered ? final.answer : '',
    reasoning: answered ? final.reasoning : null,
    finishReason: final.finishReason,
    citations: final.citations,
    contextTokens: final.contextTokens,
    activeDocumentCount: final.activeDocumentCount,
    confidence: answered ? final.confidence : CONFIDENCE_LEVELS.ABSTAINED,
    flaggedClaims: final.flaggedClaims,
    retries: final.retries,
    regenerations: final.regenerations,
    searchCount: final.searched.length,
    retrievalMs: final.retrievalMs,
  };
}
