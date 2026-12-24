import type { CitationItem, TraceStep } from '@groundly/shared';
import {
  parseReasoningSteps,
  stripMarkdownInline,
  type ReasoningStep,
} from '@/lib/format';

/** Pure mapping from a turn's trace and reasoning to what the timeline shows. */

export type ActivityTone = 'neutral' | 'warning' | 'error';
export type ActivityKind = 'route' | 'search' | 'think' | 'write' | 'check';

export interface ActivityRow {
  id: string;
  kind: ActivityKind;
  label: string;
  detail: string;
  tone: ActivityTone;
  isActive: boolean;
  /** The user stopped the reply during this step. */
  wasStopped: boolean;
  durationMs: number | null;
  /** Documents read so far; set only while a per-document read is running. */
  progress: ReadProgress | null;
}

export interface ReadProgress {
  done: number;
  total: number;
}

export interface ActivitySource {
  documentId: string;
  title: string;
  pagesLabel: string;
  firstPassage: CitationItem;
}

export interface ActivityView {
  headline: string;
  /** Coarse stage for screen readers; changes far less often than headline. */
  stage: string;
  tone: ActivityTone;
  rows: ActivityRow[];
  sources: ActivitySource[];
  thoughts: ReasoningStep[];
  /** Answer sentences the claim check could not tie to a passage. */
  flaggedClaims: string[];
  /** Sum of the timed steps; 0 while the turn runs. */
  totalMs: number;
}

interface ActivityInput {
  steps: TraceStep[];
  reasoning: string;
  citations: CitationItem[];
  isLive: boolean;
  hasAnswer: boolean;
}

/** Trace step ids the API sends, in the order they are shown. */
const STEP_KINDS: ReadonlyArray<readonly [string, ActivityKind]> = [
  ['route', 'route'],
  ['retrieve', 'search'],
  ['think', 'think'],
  ['generate', 'write'],
  ['claim-check', 'check'],
];

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function groupSources(citations: CitationItem[]): ActivitySource[] {
  const passagesByDocument = new Map<string, CitationItem[]>();
  for (const citation of citations) {
    const passages = passagesByDocument.get(citation.documentId) ?? [];
    passagesByDocument.set(citation.documentId, [...passages, citation]);
  }
  return Array.from(passagesByDocument.entries()).flatMap(
    ([documentId, passages]) => {
      const firstPassage = passages[0];
      if (!firstPassage) {
        return [];
      }
      const pages = Array.from(new Set(passages.map((p) => p.pageNumber))).sort(
        (a, b) => a - b
      );
      const shownPages = pages.slice(0, 4).join(', ');
      return [
        {
          documentId,
          title: firstPassage.documentTitle,
          pagesLabel: `p. ${shownPages}${pages.length > 4 ? '…' : ''}`,
          firstPassage,
        },
      ];
    }
  );
}

/** The document being read: one past those finished, never past the total. */
export function currentDocumentNumber({ done, total }: ReadProgress): number {
  return Math.min(done + 1, total);
}

/** Share of documents finished, 0 to 100. */
export function readPercent({ done, total }: ReadProgress): number {
  return total > 0 ? Math.round((Math.min(done, total) / total) * 100) : 0;
}

function describeRow(
  kind: ActivityKind,
  step: TraceStep,
  state: {
    isActive: boolean;
    wasStopped: boolean;
    documentCount: number;
    progress: ReadProgress | null;
  }
): string {
  if (step.status === 'error') {
    return kind === 'search' ? 'Could not search your documents' : 'Could not finish the answer';
  }
  switch (kind) {
    case 'route':
      return step.status === 'abstained'
        ? 'Declined without searching'
        : 'Replied without searching';
    case 'search':
      if (state.isActive) {
        return state.progress
          ? `Reading document ${currentDocumentNumber(state.progress)} of ${state.progress.total}`
          : 'Searching your documents';
      }
      if (state.wasStopped) return 'Stopped while searching';
      if (step.status === 'abstained') return 'Found no matching passages';
      return state.documentCount > 0
        ? `Read ${pluralize(state.documentCount, 'document')}`
        : 'Searched your documents';
    case 'think':
      if (state.isActive) return 'Thinking';
      return state.wasStopped ? 'Stopped while thinking' : 'Thought it through';
    case 'write':
      if (state.isActive) return 'Writing the answer';
      if (state.wasStopped) return 'Stopped before finishing';
      return step.status === 'abstained'
        ? 'Found no answer in the passages'
        : 'Wrote the answer';
    case 'check':
      return step.flaggedClaims?.length
        ? `${pluralize(step.flaggedClaims.length, 'statement')} to double-check`
        : 'Checked the answer against its sources';
  }
}

function getRowTone(step: TraceStep): ActivityTone {
  if (step.status === 'error') return 'error';
  return step.status === 'abstained' || step.flaggedClaims?.length
    ? 'warning'
    : 'neutral';
}

function summarize(
  rows: ActivityRow[],
  documentCount: number,
  steps: TraceStep[]
): string {
  const failed = rows.find((row) => row.tone === 'error');
  if (failed) return failed.label;

  const stopped = rows.find((row) => row.wasStopped);
  if (stopped) return stopped.label;

  const route = rows.find((row) => row.kind === 'route');
  if (route) return route.label;

  const unanswered = rows.find(
    (row) => row.tone === 'warning' && row.kind !== 'check'
  );
  if (unanswered) return unanswered.label;

  if (documentCount > 0) {
    return `Read ${pluralize(documentCount, 'document')}`;
  }

  const searchedDocs = steps.some(
    (step) => step.id === 'retrieve' || step.id.startsWith('doc-search-')
  );
  if (searchedDocs) {
    return 'Searched your documents';
  }

  const linkCount = steps.filter(
    (step) => step.id.startsWith('read-url-') && step.status === 'done'
  ).length;
  const webSearchCount = steps.filter(
    (step) => step.id.startsWith('web-search-') && step.status === 'done'
  ).length;

  if (linkCount > 0 && webSearchCount > 0) {
    return `Checked the web & ${pluralize(linkCount, 'link')}`;
  }
  if (linkCount > 0) {
    return `Read ${pluralize(linkCount, 'link')}`;
  }
  if (webSearchCount > 0) {
    return 'Checked the web';
  }

  return 'Thought it through';
}

export function buildActivity({
  steps,
  reasoning,
  citations,
  isLive,
  hasAnswer,
}: ActivityInput): ActivityView {
  const sources = groupSources(citations);
  const readProgress =
    steps.find((step) => step.id === 'retrieve')?.progress ?? null;
  // Documents read one by one are counted from progress; citations only show
  // the ones the answer used.
  const documentCount =
    readProgress && readProgress.done > 0
      ? Math.min(readProgress.done, readProgress.total)
      : sources.length;
  const thoughts = parseReasoningSteps(reasoning);

  // Chats saved before thinking was timed have reasoning but no 'think' step.
  const allSteps: TraceStep[] =
    thoughts.length > 0 && !steps.some((step) => step.id === 'think')
      ? [
          ...steps,
          { id: 'think', label: 'Thinking', detail: '', status: 'done' },
        ]
      : steps;

  const rows = STEP_KINDS.flatMap(([id, kind]): ActivityRow[] => {
    const step = allSteps.find((candidate) => candidate.id === id);
    if (!step) return [];
    const isRunning = step.status === 'running';

    return [
      {
        id,
        kind,
        label: describeRow(kind, step, {
          isActive: isLive && isRunning,
          wasStopped: !isLive && isRunning,
          documentCount,
          progress: isLive && isRunning ? readProgress : null,
        }),
        // Flagged statements are listed on their own, so the row stays short.
        detail: step.detail,
        tone: getRowTone(step),
        isActive: isLive && isRunning,
        wasStopped: !isLive && isRunning,
        durationMs: step.durationMs ? step.durationMs : null,
        progress:
          kind === 'search' && isLive && isRunning ? readProgress : null,
      },
    ];
  });

  const flaggedClaims = allSteps.flatMap((step) => step.flaggedClaims ?? []);
  const runningVision = allSteps.find(
    (step) => step.id === 'vision' && step.status === 'running'
  );
  const runningExternal = allSteps.find(
    (step) =>
      (step.id === 'external-search' || Boolean(step.subagent)) &&
      step.status === 'running'
  );
  const activeRow = rows.findLast((row) => row.isActive);
  // Not the "document 5 of 14" label: screen readers hear one message for the
  // whole read, not one per document.
  const stage =
    (runningVision ? 'Reading your image' : null) ??
    (runningExternal ? runningExternal.label : null) ??
    (activeRow?.progress ? 'Reading your documents' : activeRow?.label) ??
    (rows.length > 0 ? 'Preparing the answer' : 'Reading your question');

  if (isLive && !hasAnswer) {
    const currentThought = thoughts.findLast((thought) => thought.title)?.title;
    return {
      headline: runningVision
        ? 'Reading your image'
        : runningExternal
          ? runningExternal.label
          : activeRow?.kind === 'think' && currentThought
            ? stripMarkdownInline(currentThought)
            : (activeRow?.label ?? stage),
      stage,
      tone: 'neutral',
      rows,
      sources,
      thoughts,
      flaggedClaims,
      totalMs: 0,
    };
  }

  const totalMs = rows.reduce((sum, row) => sum + (row.durationMs ?? 0), 0);
  return {
    headline: summarize(rows, documentCount, allSteps),
    stage,
    tone: rows.some((row) => row.tone === 'error') ? 'error' : 'neutral',
    rows,
    sources,
    thoughts,
    flaggedClaims,
    totalMs,
  };
}
