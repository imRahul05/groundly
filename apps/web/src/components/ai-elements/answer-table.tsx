'use client';

import { useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import type { Element, ElementContent } from 'hast';
import { ChartColumn, Table2 } from 'lucide-react';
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

  const { spec, isSuggested, sources } = useMemo(() => {
    const hintText = node?.properties[CHART_HINT_ATTRIBUTE];
    const hint = typeof hintText === 'string' ? parseChartHint(hintText) : null;
    const [headers = [], ...rows] = node ? readTable(node) : [];
    const suggested = hint ? buildChartSpec(headers, rows, hint) : null;
    const marks = [headers, ...rows].flat().join(' ').match(/\[\d+\]/g) ?? [];
    return {
      spec:
        suggested ?? (isStreaming ? null : buildChartSpec(headers, rows, null)),
      isSuggested: suggested !== null,
      sources: Array.from(new Set(marks)).join(''),
    };
  }, [node, isStreaming]);

  const table = (
    <div className="overflow-x-auto rounded-lg border border-border/70">
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  );
  if (!spec) {
    return <div className="my-4">{table}</div>;
  }

  const view = chosenView ?? (isSuggested ? VIEWS.CHART : VIEWS.TABLE);
  const title = `${spec.series.map((series) => series.label).join(', ')} by ${spec.xLabel || 'item'}`;

  return (
    <div className="my-4">
      <div
        role="group"
        aria-label="Show data as"
        className="mb-2 flex justify-end gap-0.5"
      >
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
