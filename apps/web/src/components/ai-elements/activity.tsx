'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Brain,
  ChevronRight,
  CircleSlash,
  FileText,
  MessageSquare,
  PenLine,
  Search,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { CitationItem, TraceStep } from '@groundly/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  buildActivity,
  type ActivityRow,
  type ReadProgress,
  type ActivitySource,
  type ActivityTone,
  readPercent,
} from '@/lib/activity';
import { formatDuration, type ReasoningStep } from '@/lib/format';
import { cn } from '@/lib/utils';

const MAX_VISIBLE_SOURCES = 5;

const ROW_ICONS: Record<ActivityRow['kind'], LucideIcon> = {
  route: MessageSquare,
  search: Search,
  think: Brain,
  write: PenLine,
  check: ShieldCheck,
};

const TONE_CLASSES: Record<ActivityTone, string> = {
  neutral: 'text-muted-foreground',
  warning: 'text-amber-700 dark:text-amber-400',
  error: 'text-destructive',
};

interface ActivityProps {
  steps: TraceStep[];
  reasoning: string;
  citations: CitationItem[];
  /** The turn is still running. */
  isLive: boolean;
  /** Answer text has started, so the timeline folds out of its way. */
  hasAnswer: boolean;
  onSelectCitation: (citation: CitationItem) => void;
}

/**
 * One line that says what the assistant is doing right now, and afterwards
 * what it did. Opens into the steps, the documents read and the thinking.
 */
export function Activity({
  steps,
  reasoning,
  citations,
  isLive,
  hasAnswer,
  onSelectCitation,
}: ActivityProps) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const isWorking = isLive && !hasAnswer;
  const activity = useMemo(
    () => buildActivity({ steps, reasoning, citations, isLive, hasAnswer }),
    [steps, reasoning, citations, isLive, hasAnswer]
  );

  if (!isWorking && activity.rows.length === 0) {
    return null;
  }

  const isOpen = (userExpanded ?? isWorking) && activity.rows.length > 0;

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={setUserExpanded}
      className="font-prose text-[13px]"
    >
      <CollapsibleTrigger
        disabled={activity.rows.length === 0}
        className={cn(
          'group -ml-1 flex max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
          TONE_CLASSES[activity.tone],
          activity.tone === 'neutral' && 'hover:text-foreground'
        )}
      >
        <span
          className={cn('truncate', isWorking && 'shimmer font-medium text-foreground/80')}
        >
          {activity.headline}
        </span>
        {isWorking && <ElapsedTime />}
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 opacity-60 transition-transform duration-200 motion-reduce:transition-none',
            isOpen && 'rotate-90'
          )}
        />
      </CollapsibleTrigger>
      <span role="status" className="sr-only">
        {isWorking ? activity.stage : ''}
      </span>

      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-200 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <ol className="pt-2.5 pb-1.5">
          {activity.rows.map((row, index) => (
            <Row
              key={row.id}
              row={row}
              isLast={index === activity.rows.length - 1}
            >
              {row.kind === 'search' && (
                <SourceList
                  sources={activity.sources}
                  onSelectCitation={onSelectCitation}
                />
              )}
              {row.kind === 'think' && activity.thoughts.length > 0 && (
                <Thoughts
                  thoughts={activity.thoughts}
                  isStreaming={row.isActive}
                />
              )}
            </Row>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Seconds since this turn started; mounted only while it runs. */
function ElapsedTime() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000
    );
    return () => clearInterval(timer);
  }, []);

  return seconds > 0 ? (
    <span aria-hidden="true" className="shrink-0 tabular-nums opacity-70">
      {seconds}s
    </span>
  ) : null;
}

interface RowProps {
  row: ActivityRow;
  isLast: boolean;
  children: ReactNode;
}

function Row({ row, isLast, children }: RowProps) {
  const Icon =
    row.tone === 'error'
      ? TriangleAlert
      : row.tone === 'warning' && row.kind !== 'check'
        ? CircleSlash
        : ROW_ICONS[row.kind];

  return (
    <li className="flex gap-2.5">
      <div className="flex flex-col items-center" aria-hidden="true">
        <Icon
          className={cn(
            'mt-[3px] size-3.5 shrink-0',
            TONE_CLASSES[row.tone],
            row.isActive && 'text-foreground'
          )}
        />
        {!isLast && <span className="mt-1.5 w-px flex-1 bg-border" />}
      </div>
      <div className={cn('min-w-0 flex-1', !isLast && 'pb-3.5')}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 text-foreground/85">{row.label}</span>
          {row.durationMs !== null && (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {formatDuration(row.durationMs)}
            </span>
          )}
        </div>
        {row.progress && <ReadProgressBar progress={row.progress} />}
        {row.detail && (
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
            {row.detail}
          </p>
        )}
        {children}
      </div>
    </li>
  );
}

/** Thin determinate bar; the status line above carries the spoken message. */
function ReadProgressBar({ progress }: { progress: ReadProgress }) {
  return (
    <div
      aria-hidden="true"
      className="mt-1.5 h-1 w-full max-w-56 overflow-hidden rounded-full bg-foreground/10"
    >
      <div
        className="h-full rounded-full bg-foreground/55 transition-[width] duration-500 ease-out motion-reduce:transition-none"
        style={{ width: `${readPercent(progress)}%` }}
      />
    </div>
  );
}

interface SourceListProps {
  sources: ActivitySource[];
  onSelectCitation: (citation: CitationItem) => void;
}

function SourceList({ sources, onSelectCitation }: SourceListProps) {
  const [isShowingAll, setIsShowingAll] = useState(false);

  if (sources.length === 0) {
    return null;
  }
  const visible = isShowingAll ? sources : sources.slice(0, MAX_VISIBLE_SOURCES);

  return (
    <ul className="mt-1 space-y-px">
      {visible.map((source) => (
        <li key={source.documentId}>
          <button
            type="button"
            onClick={() => onSelectCitation(source.firstPassage)}
            title={`Open the passage from ${source.title}`}
            className="-ml-1.5 flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[12.5px] text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FileText className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate text-foreground/80">{source.title}</span>
            <span className="shrink-0 tabular-nums">{source.pagesLabel}</span>
          </button>
        </li>
      ))}
      {sources.length > MAX_VISIBLE_SOURCES && (
        // One element for both states, so keyboard focus stays on it.
        <li>
          <button
            type="button"
            aria-expanded={isShowingAll}
            onClick={() => setIsShowingAll((showing) => !showing)}
            className="rounded-md px-0.5 text-[12.5px] text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {isShowingAll ? 'Show fewer' : `Show all ${sources.length}`}
          </button>
        </li>
      )}
    </ul>
  );
}

interface ThoughtsProps {
  thoughts: ReasoningStep[];
  isStreaming: boolean;
}

function Thoughts({ thoughts, isStreaming }: ThoughtsProps) {
  return (
    // While streaming, column-reverse keeps the newest line in view without
    // scroll handlers; older lines fade out at the top.
    <div
      className={cn(
        'mt-1.5',
        isStreaming &&
          'flex max-h-44 flex-col-reverse overflow-hidden mask-t-from-75%'
      )}
    >
      <div className="max-w-[72ch] space-y-3 text-[12.5px] leading-relaxed text-muted-foreground">
        {thoughts.map((thought) => (
          <div key={thought.id}>
            {thought.title && (
              <p className="font-medium text-foreground/75">{thought.title}</p>
            )}
            {thought.body && (
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                disallowedElements={['img']}
                unwrapDisallowed
                components={{
                  p: ({ children }) => (
                    <p className="mb-1.5 last:mb-0">{children}</p>
                  ),
                  strong: ({ children }) => (
                    <strong className="font-medium text-foreground/75">
                      {children}
                    </strong>
                  ),
                  ul: ({ children }) => (
                    <ul className="my-1 list-disc space-y-0.5 pl-4">
                      {children}
                    </ul>
                  ),
                  ol: ({ children }) => (
                    <ol className="my-1 list-decimal space-y-0.5 pl-4">
                      {children}
                    </ol>
                  ),
                  code: ({ children }) => (
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                      {children}
                    </code>
                  ),
                }}
              >
                {thought.body}
              </ReactMarkdown>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
