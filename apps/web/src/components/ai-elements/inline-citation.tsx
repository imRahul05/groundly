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
import { ExternalLink, FileText, Globe, Table2 } from 'lucide-react';
import {
  CHUNK_TYPES,
  type CitationItem,
  type ExternalCitation,
} from '@groundly/shared';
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
  externalSources?: ExternalCitation[];
  isStreaming: boolean;
  onSelectCitation: (citation: CitationItem) => void;
}

interface ElementWithChildrenProps {
  children?: ReactNode;
}

function formatBareUrlLabel(href: string): string {
  try {
    const parsed = new URL(href);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path =
      parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '');
    const compact = `${host}${path}`;
    return compact.length > 36 ? `${compact.slice(0, 33)}…` : compact;
  } catch {
    return href;
  }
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
  externalCitationMap: Map<string, ExternalCitation>;
  onSelectCitation: (citation: CitationItem) => void;
  isStreaming: boolean;
}

const CitationContext = createContext<CitationContextValue>({
  citationMap: new Map(),
  externalCitationMap: new Map(),
  onSelectCitation: () => undefined,
  isStreaming: false,
});

const MAX_GLUED_WORD_LENGTH = 24;

function renderTextWithCitations(
  text: string,
  { citationMap, externalCitationMap, onSelectCitation }: CitationContextValue
): ReactNode {
  const parts = text.split(/(\[(?:[WD]?\d+)(?:\s*,\s*(?:[WD]?\d+))*\])/g);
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
    const match = /^\[((?:[WD]?\d+)(?:\s*,\s*(?:[WD]?\d+))*)\]$/.exec(segment);
    const group = match?.[1];
    const tokens = (group ?? '')
      .split(',')
      .map((raw) => raw.trim())
      .filter((t) => /^(?:[WD]\d+|\d+)$/.test(t));

    if (tokens.length === 0) {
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

    const badges = tokens.map((token, tIdx) => {
      if (/^[WD]\d+$/.test(token)) {
        const external = externalCitationMap.get(token);
        if (external) {
          return (
            <InlineExternalCitationBadge
              key={`${idx}-${tIdx}-${token}`}
              source={external}
            />
          );
        }
        return (
          <span
            key={`${idx}-${tIdx}-${token}`}
            className="mx-0.5 inline-flex items-center rounded-full border border-border/70 bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
          >
            {token}
          </span>
        );
      }

      const num = Number(token);
      const citation = citationMap.get(num);
      return citation ? (
        <InlineCitationBadge
          key={`${idx}-${tIdx}-${num}`}
          citation={citation}
          onSelect={onSelectCitation}
        />
      ) : (
        <UnresolvedCitationBadge key={`${idx}-${tIdx}-${num}`} index={num} />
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
      children.type === InlineExternalCitationBadge ||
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
    const isBareUrlText =
      typeof children === 'string' &&
      href !== undefined &&
      children.trim().replace(/\/$/, '') === href.trim().replace(/\/$/, '');
    const enhanced = isBareUrlText ? (
      formatBareUrlLabel(href)
    ) : (
      <Cited>{children}</Cited>
    );
    if (!isSafeHttpUrl(href)) {
      return <span>{enhanced}</span>;
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={isBareUrlText ? href : undefined}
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
      <div className="max-w-72 min-w-24 wrap-break-word group-first:max-w-44">
        <Cited>{children}</Cited>
      </div>
    </td>
  ),
  th: ({ children }) => (
    <th className="border border-border/70 bg-muted px-3 py-2 text-left group align-bottom text-[12.5px] font-semibold text-foreground first:sticky first:left-0 first:z-[1] first:shadow-[inset_-1px_0_0_var(--border)]">
      <div className="max-w-72 min-w-20 wrap-break-word group-first:max-w-44">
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

// Prevent GFM autolink from absorbing an immediately-adjacent citation tag
// like `https://imrahul.me[W1]` into the link href and text.
const URL_ADJACENT_CITATION_RE =
  /(https?:\/\/[^\s<>()[\]"'`]+?)(\[(?:[WD]?\d+)(?:\s*,\s*(?:[WD]?\d+))*\])/g;

function separateUrlAdjacentCitations(markdown: string): string {
  return markdown.replace(URL_ADJACENT_CITATION_RE, '$1 $2');
}

export function CitedMarkdown({
  content,
  citations,
  externalSources,
  isStreaming,
  onSelectCitation,
}: CitedMarkdownProps) {
  const normalizedContent = useMemo(
    () => separateUrlAdjacentCitations(content),
    [content]
  );
  const context = useMemo(
    () => ({
      citationMap: new Map(citations.map((c) => [c.index, c])),
      externalCitationMap: new Map(
        (externalSources ?? []).map((s) => [s.label, s])
      ),
      onSelectCitation,
      isStreaming,
    }),
    [citations, externalSources, onSelectCitation, isStreaming]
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
          {normalizedContent}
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

interface InlineExternalCitationBadgeProps {
  source: ExternalCitation;
}

function InlineExternalCitationBadge({
  source,
}: InlineExternalCitationBadgeProps) {
  const safeHref = isSafeHttpUrl(source.url) ? source.url : undefined;
  const chipClasses =
    'mx-0.5 inline-flex h-[19px] max-w-[140px] -translate-y-0.5 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-muted/70 px-2 align-baseline font-sans text-[11px] font-medium leading-tight text-foreground/80 shadow-[0_1px_0_rgb(0_0_0/.04)] outline-none transition-all hover:-translate-y-[3px] hover:border-foreground/30 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60';

  const triggerElement = safeHref ? (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open web source: ${source.title} (${source.domain})`}
      className={chipClasses}
    />
  ) : (
    <span className={chipClasses} />
  );

  return (
    <HoverCard>
      <HoverCardTrigger delay={150} closeDelay={100} render={triggerElement}>
        <Globe aria-hidden="true" className="size-2.5 shrink-0 opacity-70" />
        <span className="truncate">{source.domain}</span>
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        className="w-80 space-y-2 p-3.5 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
            <Globe className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{source.title}</span>
          </div>
          <Badge variant="secondary" className="shrink-0 font-mono text-[10px]">
            {source.domain}
          </Badge>
        </div>

        {source.snippet && (
          <p className="line-clamp-4 rounded-lg bg-muted/60 p-2.5 font-prose text-[12px] leading-relaxed text-foreground/85">
            {source.snippet}
          </p>
        )}

        {safeHref && (
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground underline underline-offset-4 hover:opacity-80"
          >
            Open page
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        )}
      </HoverCardContent>
    </HoverCard>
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
