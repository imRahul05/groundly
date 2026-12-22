'use client';

import {
  Fragment,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ExternalLink, FileText, Table2 } from 'lucide-react';
import { CHUNK_TYPES, type CitationItem } from '@groundly/shared';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import { AnswerTable } from '@/components/ai-elements/answer-table';
import { MermaidDiagram } from '@/components/ai-elements/mermaid-diagram';
import { Badge } from '@/components/ui/badge';
import { cleanPassageExcerpt, cleanSectionPath } from '@/lib/format';
import { remarkChartHints } from '@/lib/remark-chart-hints';

interface CitedMarkdownProps {
  content: string;
  citations: CitationItem[];
  isStreaming: boolean;
  onSelectCitation: (citation: CitationItem) => void;
}

interface ElementWithChildrenProps {
  children?: ReactNode;
}

function isSafeHttpUrl(href: string | undefined): href is string {
  if (!href) return false;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

interface CitationContextValue {
  citationMap: Map<number, CitationItem>;
  onSelectCitation: (citation: CitationItem) => void;
  isStreaming: boolean;
}

const CitationContext = createContext<CitationContextValue>({
  citationMap: new Map(),
  onSelectCitation: () => undefined,
  isStreaming: false,
});

const MAX_GLUED_WORD_LENGTH = 24;

function renderTextWithCitations(
  text: string,
  { citationMap, onSelectCitation }: CitationContextValue
): ReactNode {
  const parts = text.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
  const nodes: ReactNode[] = [];
  // The last word and the chips after it stay together, so a chip never
  // wraps onto a line of its own.
  let cluster: ReactNode[] | null = null;
  const flushCluster = (key: string) => {
    if (cluster) {
      nodes.push(
        <span key={key} className="whitespace-nowrap">
          {cluster}
        </span>
      );
      cluster = null;
    }
  };

  parts.forEach((segment, idx) => {
    const match = /^\[(\d+(?:\s*,\s*\d+)*)\]$/.exec(segment);
    const group = match?.[1];
    const nums = (group ?? '')
      .split(',')
      .map((raw) => Number(raw.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);

    if (nums.length === 0) {
      // Plain text; when a marker follows, carry its last word into the cluster.
      const isBeforeMarker = idx + 1 < parts.length;
      if (cluster && segment === '' && isBeforeMarker) return;
      flushCluster(`cluster-${idx}`);
      const tail = isBeforeMarker ? /^([\s\S]*?)(\S+\s*)$/.exec(segment) : null;
      // A long token (a URL) is never glued: nowrap could push it off a phone screen.
      if (tail?.[2] && tail[2].trim().length <= MAX_GLUED_WORD_LENGTH) {
        nodes.push(<Fragment key={idx}>{tail[1]}</Fragment>);
        cluster = [tail[2]];
      } else {
        nodes.push(<Fragment key={idx}>{segment}</Fragment>);
      }
      return;
    }

    const badges = nums.map((num, nIdx) => {
      const citation = citationMap.get(num);
      return citation ? (
        <InlineCitationBadge
          key={`${idx}-${nIdx}-${num}`}
          citation={citation}
          onSelect={onSelectCitation}
        />
      ) : (
        <UnresolvedCitationBadge key={`${idx}-${nIdx}-${num}`} index={num} />
      );
    });
    if (cluster) {
      cluster.push(...badges);
    } else {
      nodes.push(<Fragment key={idx}>{badges}</Fragment>);
    }
  });
  flushCluster('cluster-end');
  return nodes;
}

function enhanceChildren(
  children: ReactNode,
  context: CitationContextValue
): ReactNode {
  if (typeof children === 'string') {
    return renderTextWithCitations(children, context);
  }
  if (Array.isArray(children)) {
    return children.map((child: ReactNode, idx: number) => (
      <Fragment key={idx}>{enhanceChildren(child, context)}</Fragment>
    ));
  }
  if (isValidElement<ElementWithChildrenProps>(children)) {
    if (
      children.type === InlineCitationBadge ||
      children.type === UnresolvedCitationBadge ||
      children.type === 'code'
    ) {
      return children;
    }

    const nested = children.props.children;
    if (nested !== undefined && nested !== null) {
      return cloneElement(children, undefined, enhanceChildren(nested, context));
    }
    return children;
  }
  return children;
}

/** Turns `[1]` markers inside Markdown text into source badges. */
function Cited({ children }: ElementWithChildrenProps) {
  return enhanceChildren(children, useContext(CitationContext));
}

function CitedTable({ node, children }: ElementWithChildrenProps & ExtraProps) {
  const context = useContext(CitationContext);
  return (
    <AnswerTable
      node={node}
      isStreaming={context.isStreaming}
      renderCitations={(text) => renderTextWithCitations(text, context)}
    >
      {children}
    </AnswerTable>
  );
}

function extractCodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractCodeText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractCodeText(node.props.children);
  }
  return '';
}

function CitedPre({ children }: ElementWithChildrenProps) {
  const context = useContext(CitationContext);
  if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
    const className = children.props.className ?? '';
    if (/(?:^|\s)language-mermaid(?:\s|$)/i.test(className)) {
      const rawCode = extractCodeText(children.props.children);
      return <MermaidDiagram code={rawCode} isStreaming={context.isStreaming} />;
    }
  }
  return (
    <pre className="my-3.5 overflow-x-auto rounded-lg border border-border/70 bg-muted/60 p-3.5 font-mono text-xs leading-relaxed">
      {children}
    </pre>
  );
}

// Defined once: new component identities on each render would remount every
// table and lose the reader's chart or table choice.
const MARKDOWN_COMPONENTS: Components = {
  p: ({ children }) => (
    <p className="mb-4 last:mb-0"><Cited>{children}</Cited></p>
  ),
  ul: ({ children }) => (
    <ul className="my-3.5 list-disc space-y-2 pl-5 marker:text-muted-foreground/70">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-3.5 list-decimal space-y-2 pl-5 marker:font-mono marker:text-xs marker:text-muted-foreground">
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="pl-0.5 leading-[1.7]"><Cited>{children}</Cited></li>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">
      <Cited>{children}</Cited>
    </strong>
  ),
  em: ({ children }) => (
    <em className="italic"><Cited>{children}</Cited></em>
  ),
  hr: () => <hr className="my-5 border-border/70" />,
  blockquote: ({ children }) => (
    <blockquote className="my-4 rounded-r-lg border-l-2 border-foreground/25 bg-muted/35 py-2 pl-4 pr-3 text-[14px] italic text-muted-foreground">
      <Cited>{children}</Cited>
    </blockquote>
  ),
  h1: ({ children }) => (
    <h1 className="mt-6 mb-3 text-lg font-semibold tracking-tight text-foreground first:mt-0">
      <Cited>{children}</Cited>
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-5 mb-2.5 text-base font-semibold tracking-tight text-foreground first:mt-0">
      <Cited>{children}</Cited>
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-4 mb-2 text-[15px] font-semibold text-foreground first:mt-0">
      <Cited>{children}</Cited>
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-3.5 mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:mt-0">
      <Cited>{children}</Cited>
    </h4>
  ),
  a: ({ href, children }) => {
    const enhanced = <Cited>{children}</Cited>;
    if (!isSafeHttpUrl(href)) {
      return <span>{enhanced}</span>;
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-baseline gap-0.5 rounded-[3px] px-0.5 -mx-0.5 font-medium text-blue-600 underline decoration-blue-600/45 underline-offset-[3px] transition-colors hover:bg-blue-500/10 hover:text-blue-700 hover:decoration-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 dark:text-blue-400 dark:decoration-blue-400/45 dark:hover:text-blue-300 dark:hover:decoration-blue-400"
      >
        <span>{enhanced}</span>
        <ExternalLink
          aria-hidden="true"
          className="inline-block size-3 shrink-0 self-center opacity-75"
        />
      </a>
    );
  },
  // The inner box caps how wide a column grows, so long names wrap in a
  // readable column and the table scrolls sideways instead. The first column
  // is sticky with an opaque fill so it stays in view while scrolling.
  td: ({ children }) => (
    <td className="border border-border/70 px-3 py-2 group align-top text-[13px] leading-snug first:sticky first:left-0 first:z-[1] first:bg-card first:shadow-[inset_-1px_0_0_var(--border)]">
      <div className="max-w-52 min-w-24 wrap-break-word group-first:max-w-36">
        <Cited>{children}</Cited>
      </div>
    </td>
  ),
  th: ({ children }) => (
    <th className="border border-border/70 bg-muted px-3 py-2 text-left group align-bottom text-[12.5px] font-semibold text-foreground first:sticky first:left-0 first:z-[1] first:shadow-[inset_-1px_0_0_var(--border)]">
      <div className="max-w-52 min-w-20 wrap-break-word group-first:max-w-36">
        <Cited>{children}</Cited>
      </div>
    </th>
  ),
  table: CitedTable,
  pre: CitedPre,
  code: ({ children }) => (
    <code className="rounded bg-muted/80 px-1.5 py-0.5 font-mono text-[12.5px] text-foreground">
      {children}
    </code>
  ),
};

const REMARK_PLUGINS = [remarkGfm, remarkChartHints];

export function CitedMarkdown({
  content,
  citations,
  isStreaming,
  onSelectCitation,
}: CitedMarkdownProps) {
  const context = useMemo(
    () => ({
      citationMap: new Map(citations.map((c) => [c.index, c])),
      onSelectCitation,
      isStreaming,
    }),
    [citations, onSelectCitation, isStreaming]
  );

  return (
    <CitationContext value={context}>
      <div className="font-prose max-w-none break-words text-[15px] leading-[1.75] text-foreground/95">
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          disallowedElements={['img']}
          unwrapDisallowed
          components={MARKDOWN_COMPONENTS}
        >
          {content}
        </ReactMarkdown>
      </div>
    </CitationContext>
  );
}

interface UnresolvedCitationBadgeProps {
  index: number;
}

function UnresolvedCitationBadge({ index }: UnresolvedCitationBadgeProps) {
  return (
    <span className="mx-0.5 inline-flex items-center rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
      [{index}]
    </span>
  );
}

interface InlineCitationBadgeProps {
  citation: CitationItem;
  onSelect: (citation: CitationItem) => void;
}

function InlineCitationBadge({
  citation,
  onSelect,
}: InlineCitationBadgeProps) {
  const isTable = citation.chunkType === CHUNK_TYPES.TABLE;
  const formattedSectionPath = cleanSectionPath(citation.sectionPath);
  const formattedExcerpt = cleanPassageExcerpt(citation.excerpt);

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={150}
        closeDelay={100}
        render={
          <button
            type="button"
            onClick={() => onSelect(citation)}
            aria-label={`Open source ${citation.index}: ${citation.documentTitle}, page ${citation.pageNumber}`}
            title={`Source ${citation.index} · ${citation.documentTitle} (p.${citation.pageNumber}) — Click to open passage`}
            className="mx-0.5 inline-flex h-[19px] min-w-[20px] -translate-y-0.5 cursor-pointer items-center justify-center gap-0.5 rounded-full border border-blue-500/35 bg-blue-500/10 px-1.5 align-baseline font-mono text-[11px] font-semibold leading-tight text-blue-700 shadow-[0_1px_0_rgb(59_130_246/.12)] outline-none transition-all hover:-translate-y-[3px] hover:border-blue-600 hover:bg-blue-600 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-500/60 dark:border-blue-400/35 dark:bg-blue-400/12 dark:text-blue-300 dark:hover:border-blue-400 dark:hover:bg-blue-400 dark:hover:text-slate-950"
          />
        }
      >
        {citation.index}
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        className="w-80 space-y-2.5 p-3.5 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-medium text-foreground min-w-0">
            {isTable ? (
              <Table2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{citation.documentTitle}</span>
          </div>
          <Badge variant="secondary" className="shrink-0 font-mono text-[10px]">
            v{citation.versionNumber} · p.{citation.pageNumber}
          </Badge>
        </div>

        <p
          className="font-prose text-[11.5px] font-medium text-muted-foreground truncate"
          title={formattedSectionPath}
        >
          {formattedSectionPath}
        </p>

        <p className="line-clamp-4 rounded-lg bg-muted/60 p-2.5 font-prose text-[12px] leading-relaxed text-foreground/85">
          {formattedExcerpt}
        </p>

        <button
          type="button"
          onClick={() => onSelect(citation)}
          className="cursor-pointer text-[11px] font-medium text-foreground underline underline-offset-4 hover:opacity-80"
        >
          Inspect full {isTable ? 'table' : 'passage'} →
        </button>
      </HoverCardContent>
    </HoverCard>
  );
}
