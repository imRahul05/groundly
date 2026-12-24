'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import type { Element, ElementContent } from 'hast';
import { ChartColumn, Check, Copy, Table2 } from 'lucide-react';
import { buildChartSpec, parseChartHint } from '@groundly/shared';
import { CHART_HINT_ATTRIBUTE } from '@/lib/remark-chart-hints';
import { cn } from '@/lib/utils';

// The chart library loads only when an answer first shows a chart.
const AnswerChart = dynamic(
  () => import('./answer-chart').then((module) => module.AnswerChart),
  {
    ssr: false,
    loading: () => (
      <div className="h-60 animate-pulse rounded-md bg-muted/50 motion-reduce:animate-none" />
    ),
  }
);

const VIEWS = { CHART: 'chart', TABLE: 'table' } as const;
type View = (typeof VIEWS)[keyof typeof VIEWS];

const VIEW_OPTIONS = [
  { view: VIEWS.CHART, label: 'Chart', Icon: ChartColumn },
  { view: VIEWS.TABLE, label: 'Table', Icon: Table2 },
] as const;

function getText(node: ElementContent): string {
  if (node.type === 'text') return node.value;
  return node.type === 'element' ? node.children.map(getText).join('') : '';
}

function findElements(node: Element, tagNames: string[]): Element[] {
  return node.children.flatMap((child) => {
    if (child.type !== 'element') return [];
    return tagNames.includes(child.tagName)
      ? [child]
      : findElements(child, tagNames);
  });
}

function readTable(table: Element): string[][] {
  return findElements(table, ['tr']).map((row) =>
    findElements(row, ['th', 'td']).map(getText)
  );
}

function escapeCsvCell(value: string): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (/[",\n]/.test(cleaned)) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

/**
 * Scrolls inside its own box so the page never overflows, and only when the
 * columns would drop below their minimum width. A soft shade on the right edge
 * shows there is more to scroll, and goes away at the end.
 */
function ScrollableTable({ children }: { children: ReactNode }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [hasMoreRight, setHasMoreRight] = useState(false);

  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (el) {
      setHasMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    }
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [measure]);

  return (
    <div className="relative">
      <div
        ref={scrollerRef}
        role="region"
        aria-label="Table, scroll sideways for more columns"
        tabIndex={0}
        onScroll={measure}
        className="max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-border/70 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <table className="w-full border-collapse text-xs">{children}</table>
      </div>
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-px right-px w-8 rounded-r-lg bg-linear-to-l from-foreground/15 to-transparent transition-opacity duration-150 motion-reduce:transition-none',
          hasMoreRight ? 'opacity-100' : 'opacity-0'
        )}
      />
    </div>
  );
}

interface AnswerTableProps {
  node: Element | undefined;
  /** The answer is still being written, so the table may be incomplete. */
  isStreaming: boolean;
  /** Renders `[1][2]` as source badges. */
  renderCitations: (text: string) => ReactNode;
  children: ReactNode;
}

/** An answer's table, with a chart of the same cells when one makes sense. */
export function AnswerTable({
  node,
  isStreaming,
  renderCitations,
  children,
}: AnswerTableProps) {
  const [chosenView, setChosenView] = useState<View | null>(null);
  const [isCopied, setIsCopied] = useState(false);

  const { spec, isSuggested, sources, csvText } = useMemo(() => {
    const hintText = node?.properties[CHART_HINT_ATTRIBUTE];
    const hint = typeof hintText === 'string' ? parseChartHint(hintText) : null;
    const allRows = node ? readTable(node) : [];
    const [headers = [], ...rows] = allRows;
    const suggested = hint ? buildChartSpec(headers, rows, hint) : null;
    const marks = [headers, ...rows].flat().join(' ').match(/\[\d+\]/g) ?? [];
    return {
      spec:
        suggested ?? (isStreaming ? null : buildChartSpec(headers, rows, null)),
      isSuggested: suggested !== null,
      sources: Array.from(new Set(marks)).join(''),
      csvText: allRows.length > 0 ? toCsv(allRows) : '',
    };
  }, [node, isStreaming]);

  const handleCopyCsv = useCallback(() => {
    if (!csvText || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(csvText).then(() => {
      setIsCopied(true);
      window.setTimeout(() => setIsCopied(false), 1800);
    });
  }, [csvText]);

  const copyButton =
    !isStreaming && csvText ? (
      <button
        type="button"
        onClick={handleCopyCsv}
        aria-label="Copy table as CSV"
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground outline-none transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {isCopied ? (
          <>
            <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
            <span>Copied CSV</span>
          </>
        ) : (
          <>
            <Copy className="size-3.5" aria-hidden="true" />
            <span>Copy CSV</span>
          </>
        )}
      </button>
    ) : null;

  const table = <ScrollableTable>{children}</ScrollableTable>;
  if (!spec) {
    return (
      <div className="my-4">
        {copyButton && (
          <div className="mb-1.5 flex justify-end">{copyButton}</div>
        )}
        {table}
      </div>
    );
  }

  const view = chosenView ?? (isSuggested ? VIEWS.CHART : VIEWS.TABLE);
  const title = `${spec.series.map((series) => series.label).join(', ')} by ${spec.xLabel || 'item'}`;

  return (
    <div className="my-4">
      <div
        role="group"
        aria-label="Show data as"
        className="mb-2 flex items-center justify-end gap-0.5"
      >
        {copyButton}
        {VIEW_OPTIONS.map(({ view: option, label, Icon }) => (
          <button
            key={option}
            type="button"
            aria-pressed={view === option}
            onClick={() => setChosenView(option)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
              view === option && 'bg-muted text-foreground'
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      {view === VIEWS.CHART ? (
        <div className="rounded-lg border border-border/70 p-4">
          <AnswerChart spec={spec} title={title} />
          {sources && (
            <p className="mt-3 text-xs text-muted-foreground">
              Source {renderCitations(sources)}
            </p>
          )}
        </div>
      ) : (
        table
      )}
    </div>
  );
}
