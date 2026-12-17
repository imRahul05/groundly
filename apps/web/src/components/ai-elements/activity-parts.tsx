'use client';

import { useState, type ReactNode } from 'react';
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
import type { CitationItem } from '@groundly/shared';
import {
  readPercent,
  type ActivityKind,
  type ActivityRow,
  type ActivitySource,
  type ActivityTone,
  type ReadProgress,
} from '@/lib/activity';
import { formatDuration, type ReasoningStep } from '@/lib/format';
import { cn } from '@/lib/utils';

const MAX_VISIBLE_SOURCES = 5;

export const ROW_ICONS: Record<ActivityKind, LucideIcon> = {
  route: MessageSquare,
  search: Search,
  think: Brain,
  write: PenLine,
  check: ShieldCheck,
};

export const STAGE_NAMES: Record<ActivityKind, string> = {
  route: 'Route',
  search: 'Search',
  think: 'Think',
  write: 'Write',
  check: 'Check',
};

export const STAGE_FILL: Record<ActivityKind, string> = {
  route: 'bg-stage-route',
  search: 'bg-stage-search',
  think: 'bg-stage-think',
  write: 'bg-stage-write',
  check: 'bg-stage-check',
};

export const TONE_CLASSES: Record<ActivityTone, string> = {
  neutral: 'text-muted-foreground',
  warning: 'text-warn',
  error: 'text-destructive',
};

/** Thin determinate bar; the status line above carries the spoken message. */
export function ReadProgressBar({ progress }: { progress: ReadProgress }) {
  return (
    <div
      aria-hidden="true"
      className="mt-2 h-1 w-full max-w-64 overflow-hidden rounded-full bg-border"
    >
      <div
        className="h-full rounded-full bg-stage-search transition-[width] duration-500 ease-out motion-reduce:transition-none"
        style={{ width: `${readPercent(progress)}%` }}
      />
    </div>
  );
}

interface SourceChipsProps {
  sources: ActivitySource[];
  onSelectCitation: (citation: CitationItem) => void;
}

/** Documents as chips. A long list shows the first few and one toggle. */
export function SourceChips({ sources, onSelectCitation }: SourceChipsProps) {
  const [isShowingAll, setIsShowingAll] = useState(false);

  if (sources.length === 0) {
    return null;
  }
  const visible = isShowingAll
    ? sources
    : sources.slice(0, MAX_VISIBLE_SOURCES);

  return (
    <ul className="flex flex-wrap gap-1.5">
      {visible.map((source) => (
        <li key={source.documentId} className="max-w-full min-w-0">
          <button
            type="button"
            onClick={() => onSelectCitation(source.firstPassage)}
            title={`Open the passage from ${source.title}`}
            className="flex min-h-7 max-w-full items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1 text-left text-[12.5px] text-foreground/85 outline-none transition-colors hover:bg-border/80 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FileText
              aria-hidden="true"
              className="size-3 shrink-0 text-muted-foreground"
            />
            <span className="truncate">{source.title}</span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
              {source.pagesLabel}
            </span>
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
            className="flex min-h-7 items-center rounded-lg px-2 text-[12.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {isShowingAll ? 'Show fewer' : `Show all ${sources.length}`}
          </button>
        </li>
      )}
    </ul>
  );
}

export function ThoughtBody({
  body,
  className,
}: {
  body: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'max-w-[72ch] text-[12.5px] leading-relaxed text-muted-foreground',
        className
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        disallowedElements={['img']}
        unwrapDisallowed
        components={{
          p: ({ children }) => <p className="mb-1.5 last:mb-0">{children}</p>,
          strong: ({ children }) => (
            <strong className="font-medium text-foreground/75">{children}</strong>
          ),
          ul: ({ children }) => (
            <ul className="my-1 list-disc space-y-0.5 pl-4">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1 list-decimal space-y-0.5 pl-4">{children}</ol>
          ),
          code: ({ children }) => (
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
              {children}
            </code>
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}

/** Each thought is a small numbered card that opens to its full text. */
export function ThoughtList({ thoughts }: { thoughts: ReasoningStep[] }) {
  const [openIds, setOpenIds] = useState<string[]>([]);

  function toggle(id: string) {
    setOpenIds((current) =>
      current.includes(id)
        ? current.filter((openId) => openId !== id)
        : [...current, id]
    );
  }

  return (
    <ol className="space-y-1.5">
      {thoughts.map((thought, index) => {
        if (!thought.title) {
          return (
            <li
              key={thought.id}
              className="rounded-xl border border-border/60 bg-background/60 px-3 py-2"
            >
              <ThoughtBody body={thought.body} />
            </li>
          );
        }
        const isOpen = openIds.includes(thought.id);
        return (
          <li
            key={thought.id}
            className={cn(
              'overflow-hidden rounded-xl border bg-background/60 transition-colors',
              isOpen ? 'border-stage-think/40' : 'border-border/60'
            )}
          >
            <button
              type="button"
              onClick={() => toggle(thought.id)}
              aria-expanded={isOpen}
              disabled={!thought.body}
              className="flex min-h-11 w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13px] text-foreground/85 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:hover:bg-transparent sm:min-h-9"
            >
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-stage-think/15 font-mono text-[10.5px] text-stage-think tabular-nums"
              >
                {index + 1}
              </span>
              <span className="min-w-0 flex-1">{thought.title}</span>
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  'size-3.5 shrink-0 opacity-60 transition-transform duration-200 motion-reduce:transition-none',
                  isOpen && 'rotate-90',
                  !thought.body && 'invisible'
                )}
              />
            </button>
            {isOpen && thought.body && (
              <ThoughtBody
                body={thought.body}
                className="animate-groundly-fade border-t border-border/60 px-3 py-2.5 pl-10"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export const STAGE_TEXT: Record<ActivityKind, string> = {
  route: 'text-stage-route',
  search: 'text-stage-search',
  think: 'text-stage-think',
  write: 'text-stage-write',
  check: 'text-stage-check',
};

interface StepTimelineProps {
  rows: ActivityRow[];
  totalMs: number;
}

/**
 * The steps on a rail, one under the other: what each did, its detail and how
 * long it took, with a bar showing its share of the whole turn.
 */
export function StepTimeline({ rows, totalMs }: StepTimelineProps) {
  const scale = totalMs > 0 ? totalMs : 1;

  return (
    <ol className="relative space-y-3 before:absolute before:top-2 before:bottom-2 before:left-[11px] before:w-px before:bg-border">
      {rows.map((row) => {
        const Icon =
          row.tone === 'error'
            ? TriangleAlert
            : row.tone === 'warning' && row.kind !== 'check'
              ? CircleSlash
              : ROW_ICONS[row.kind];
        const share = row.durationMs !== null ? (row.durationMs / scale) * 100 : 0;
        return (
          <li key={row.id} className="relative flex gap-3">
            <span
              aria-hidden="true"
              className={cn(
                'relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-card',
                row.tone === 'neutral' ? STAGE_TEXT[row.kind] : TONE_CLASSES[row.tone]
              )}
            >
              <Icon className="size-3" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-baseline justify-between gap-3">
                <span
                  className={cn(
                    'min-w-0 truncate text-[13px]',
                    row.tone === 'neutral' ? 'text-foreground/90' : TONE_CLASSES[row.tone]
                  )}
                >
                  {row.label}
                </span>
                {row.durationMs !== null && (
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {formatDuration(row.durationMs)}
                  </span>
                )}
              </div>
              {row.detail && (
                <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                  {row.detail}
                </p>
              )}
              {row.durationMs !== null && totalMs > 0 && (
                <span
                  aria-hidden="true"
                  className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted"
                >
                  <span
                    className={cn('block h-full rounded-full', STAGE_FILL[row.kind])}
                    style={{ width: `${Math.max(share, 2)}%` }}
                  />
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface StatProps {
  label: string;
  value: string;
  tone?: 'neutral' | 'warning';
}

/** One figure in the row at the top of the opened activity card. */
export function ActivityStat({ label, value, tone = 'neutral' }: StatProps) {
  return (
    <div className="min-w-0 rounded-xl bg-muted/60 px-2.5 py-2">
      <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 truncate font-mono text-[13px] tabular-nums',
          tone === 'warning' ? 'text-warn' : 'text-foreground'
        )}
      >
        {value}
      </dd>
    </div>
  );
}

interface SectionProps {
  title: string;
  aside?: string;
  children: ReactNode;
}

export function Section({ title, aside, children }: SectionProps) {
  return (
    <section className="mt-3.5 border-t border-border/70 pt-3">
      <h4 className="mb-2 flex items-baseline justify-between gap-3 text-[12px] font-medium text-muted-foreground">
        <span className="shrink-0">{title}</span>
        {aside && <span className="truncate font-normal">{aside}</span>}
      </h4>
      {children}
    </section>
  );
}
