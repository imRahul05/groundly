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

/** Each thought folds to its title; open one to read it in full. */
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
    <ul className="space-y-0.5">
      {thoughts.map((thought) => {
        if (!thought.title) {
          return (
            <li key={thought.id}>
              <ThoughtBody body={thought.body} className="py-1" />
            </li>
          );
        }
        const isOpen = openIds.includes(thought.id);
        return (
          <li key={thought.id}>
            <button
              type="button"
              onClick={() => toggle(thought.id)}
              aria-expanded={isOpen}
              disabled={!thought.body}
              className="-ml-1.5 flex min-h-7 w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] text-foreground/85 outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring disabled:hover:bg-transparent"
            >
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  'size-3 shrink-0 opacity-60 transition-transform duration-200 motion-reduce:transition-none',
                  isOpen && 'rotate-90',
                  !thought.body && 'invisible'
                )}
              />
              <span className="min-w-0 flex-1">{thought.title}</span>
            </button>
            {isOpen && thought.body && (
              <ThoughtBody
                body={thought.body}
                className="animate-groundly-fade mb-2 ml-5"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface WaterfallProps {
  rows: ActivityRow[];
  totalMs: number;
}

/** Where the time went: one small bar per step on a shared timeline. */
export function Waterfall({ rows, totalMs }: WaterfallProps) {
  const scale = totalMs > 0 ? totalMs : 1;
  const bars = rows.map((row, index) => ({
    row,
    startMs: rows
      .slice(0, index)
      .reduce((sum, previous) => sum + (previous.durationMs ?? 0), 0),
  }));

  return (
    <ol className="grid grid-cols-[minmax(0,1fr)_72px_44px] items-center gap-x-3 gap-y-1.5 text-[12px] sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_48px]">
      {bars.map(({ row, startMs }) => {
        const Icon =
          row.tone === 'error'
            ? TriangleAlert
            : row.tone === 'warning' && row.kind !== 'check'
              ? CircleSlash
              : ROW_ICONS[row.kind];
        const left = (startMs / scale) * 100;
        const width = ((row.durationMs ?? 0) / scale) * 100;
        return (
          <li key={row.id} className="contents">
            <span
              className={cn(
                'flex min-w-0 items-center gap-1.5',
                row.tone === 'neutral'
                  ? 'text-foreground/80'
                  : TONE_CLASSES[row.tone]
              )}
              title={row.detail || undefined}
            >
              <Icon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{row.label}</span>
            </span>
            <span
              aria-hidden="true"
              className="relative h-1.5 rounded-full bg-muted"
            >
              {row.durationMs !== null && (
                <span
                  className={cn(
                    'absolute inset-y-0 min-w-1 rounded-full',
                    STAGE_FILL[row.kind]
                  )}
                  style={{
                    left: `${Math.min(left, 98)}%`,
                    width: `${Math.max(width, 1.5)}%`,
                  }}
                />
              )}
            </span>
            <span className="text-right font-mono text-[11px] text-muted-foreground tabular-nums">
              {row.durationMs !== null ? formatDuration(row.durationMs) : ''}
            </span>
          </li>
        );
      })}
    </ol>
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
