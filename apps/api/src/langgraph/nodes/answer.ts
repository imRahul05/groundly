import { stripChartHints } from '@groundly/shared';
import {
  GROUNDED_SYSTEM_PROMPT,
  buildSandboxedContext,
  escapeUntrustedContent,
  verifyGroundedAnswer,
} from '../../services/rag.js';
import { findWeaklySupportedClaims } from '../../services/claim-check.js';
import {
  ANSWER_CONTEXT_MAX_TOKENS,
  ANSWER_CONTEXT_MAX_TOKENS_EVERY_ITEM,
  ANSWER_TIMEOUT_MS,
  MAX_CHECKED_PASSAGE_CHARS,
} from '../config.js';
import { pluralize, type HelperCaller, type RagGraphDeps } from '../context.js';
import { fitEvidenceToBudget, numberCitations } from '../evidence.js';
import { CLAIM_CHECK_SYSTEM_PROMPT, buildFactNotes } from '../prompts.js';
import { claimCheckSchema } from '../schemas.js';
import type { State, Update } from '../state.js';
import { buildPromptTurns } from './prompt.js';

export function generateNode(deps: RagGraphDeps) {
  return async (state: State): Promise<Update> => {
    const isRetry = state.emptyRetries > 0;
    const budget = state.wantsEveryItem
      ? ANSWER_CONTEXT_MAX_TOKENS_EVERY_ITEM
      : ANSWER_CONTEXT_MAX_TOKENS;
    const fit = fitEvidenceToBudget(state.evidence, state.facts, budget);
    const citations = numberCitations(fit.kept);
    const contextBlock = buildSandboxedContext(citations);

    if (!isRetry) {
      if (fit.cut.length > 0) {
        // Counts only: what was cut is never logged.
        console.info(
          `[langgraph] trimmed evidence passagesCut=${fit.cut.length} passagesKept=${fit.kept.length} tokensBefore=${fit.tokensBefore} tokensAfter=${fit.tokensAfter}`
        );
      }
      const documents = new Set(fit.kept.map((p) => p.item.documentId)).size;
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: `Picked ${pluralize(fit.kept.length, 'passage')} from ${pluralize(documents, 'document')} (${fit.tokensAfter.toLocaleString('en-US')} tokens). Ran ${pluralize(state.searched.length, 'search')}${state.rounds > 0 ? ` in ${state.rounds + 1} rounds` : ''}.`,
        status: 'done',
        durationMs: state.retrievalMs,
      });
      deps.onCitations(citations, state.confidence);
    }

    const started = Date.now();
    deps.onStep(
      deps.answerThinks
        ? { id: 'think', label: 'Thinking', detail: '', status: 'running' }
        : { id: 'generate', label: 'Answer', detail: 'Writing the answer.', status: 'running' }
    );
    const result = await deps.answerer.generate({
      system: GROUNDED_SYSTEM_PROMPT,
      turns: buildPromptTurns({
        history: deps.history,
        contextBlock,
        question: deps.question,
        notes: buildFactNotes(
          state.facts.filter((f) => f.status === 'missing').map((f) => f.fact),
          state.facts.filter((f) => f.status === 'conflicting').map((f) => f.fact)
        ),
      }),
      signal: AbortSignal.any([deps.signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]),
      onText: deps.onText,
      onReasoning: deps.onReasoning,
    });
    deps.ledger.record('generate', deps.answerer.modelId, result.usage);

    if (deps.answerThinks) {
      deps.onStep({ id: 'think', label: 'Thinking', detail: '', status: 'done', durationMs: Date.now() - started });
    }
    deps.onStep({
      id: 'generate',
      label: 'Answer',
      detail: 'Written from the passages found.',
      status: 'done',
      durationMs: Date.now() - started,
    });
    const isEmpty = result.text.trim().length === 0;
    return {
      citations,
      contextTokens: fit.tokensAfter,
      answer: result.text,
      reasoning: result.reasoning,
      finishReason: result.finishReason,
      emptyRetries: isEmpty ? state.emptyRetries + 1 : state.emptyRetries,
      outcome: 'answered',
    };
  };
}

/** After the answer is shown: flags cited sentences the passages do not support. */
export function checkNode(deps: RagGraphDeps, callHelper: HelperCaller) {
  return async (state: State): Promise<Update> => {
    if (
      state.answer.trim().length === 0 ||
      verifyGroundedAnswer(state.answer, state.citations).wasSelfAbstained
    ) {
      return {};
    }
    const claims = findWeaklySupportedClaims(stripChartHints(state.answer), state.citations);
    if (claims.length === 0) {
      return {};
    }
    const started = Date.now();
    const passages = [...new Set(claims.flatMap((c) => c.passages))];
    const prompt = [
      ...passages.map(
        (p) =>
          `<untrusted_passage id="${p.index}">\n${escapeUntrustedContent(p.content.slice(0, MAX_CHECKED_PASSAGE_CHARS))}\n</untrusted_passage>`
      ),
      'Claims:',
      ...claims.map(
        (c, i) => `${i + 1}. (passages ${c.passages.map((p) => p.index).join(', ')}) ${c.text}`
      ),
    ].join('\n');
    const result = await callHelper('check', claimCheckSchema, CLAIM_CHECK_SYSTEM_PROMPT, prompt);
    if (!result) {
      return {};
    }
    const flagged = [...new Set(result.unsupported)].flatMap((n) => claims[n - 1]?.text ?? []);
    deps.onStep({
      id: 'claim-check',
      label: 'Checked claims against sources',
      detail:
        flagged.length > 0
          ? `${flagged.length} statement(s) may not be supported by the cited passage. Open the source to confirm.`
          : `Double-checked ${claims.length} statement(s) against the cited passages.`,
      status: 'done',
      durationMs: Date.now() - started,
      ...(flagged.length > 0 ? { flaggedClaims: flagged } : {}),
    });
    return { flaggedClaims: flagged };
  };
}

export function abstainNode(deps: RagGraphDeps) {
  return async (state: State): Promise<Update> => {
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
}
