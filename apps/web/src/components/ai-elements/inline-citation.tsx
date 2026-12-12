'use client';

import {
  Fragment,
  cloneElement,
  isValidElement,
  type ReactNode,
} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText, Table2 } from 'lucide-react';
import { CHUNK_TYPES, type CitationItem } from '@groundly/shared';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import { Badge } from '@/components/ui/badge';
import { cleanPassageExcerpt, cleanSectionPath } from '@/lib/format';

interface CitedMarkdownProps {
  content: string;
  citations: CitationItem[];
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

export function CitedMarkdown({
  content,
  citations,
  onSelectCitation,
}: CitedMarkdownProps) {
  const citationMap = new Map(citations.map((c) => [c.index, c]));

  function renderTextWithCitations(text: string): ReactNode {
    const parts = text.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
    return parts.map((segment, idx) => {
      const match = /^\[(\d+(?:\s*,\s*\d+)*)\]$/.exec(segment);
      const group = match?.[1];
      if (!group) {
        return <Fragment key={idx}>{segment}</Fragment>;
      }

      const nums = group
        .split(',')
        .map((raw) => Number(raw.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);

      if (nums.length === 0) {
        return <Fragment key={idx}>{segment}</Fragment>;
      }

      return (
        <Fragment key={idx}>
          {nums.map((num, nIdx) => {
            const citation = citationMap.get(num);
            if (!citation) {
              return (
                <UnresolvedCitationBadge
                  key={`${idx}-${nIdx}-${num}`}
                  index={num}
                />
              );
            }

            return (
              <InlineCitationBadge
                key={`${idx}-${nIdx}-${num}`}
                citation={citation}
                onSelect={onSelectCitation}
              />
            );
          })}
        </Fragment>
      );
    });
  }

  function enhanceChildren(children: ReactNode): ReactNode {
    if (typeof children === 'string') {
      return renderTextWithCitations(children);
    }
    if (Array.isArray(children)) {
      return children.map((child: ReactNode, idx: number) => (
        <Fragment key={idx}>{enhanceChildren(child)}</Fragment>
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
        return cloneElement(children, undefined, enhanceChildren(nested));
      }
      return children;
    }
    return children;
  }

  return (
    <div className="font-prose max-w-none break-words text-[15px] leading-[1.75] text-foreground/95">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        disallowedElements={['img']}
        unwrapDisallowed
        components={{
          p: ({ children }) => (
            <p className="mb-4 last:mb-0">{enhanceChildren(children)}</p>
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
            <li className="pl-0.5 leading-[1.7]">{enhanceChildren(children)}</li>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">
              {enhanceChildren(children)}
            </strong>
          ),
          em: ({ children }) => (
            <em className="italic">{enhanceChildren(children)}</em>
          ),
          hr: () => <hr className="my-5 border-border/70" />,
          blockquote: ({ children }) => (
            <blockquote className="my-4 rounded-r-lg border-l-2 border-foreground/25 bg-muted/35 py-2 pl-4 pr-3 text-[14px] italic text-muted-foreground">
              {enhanceChildren(children)}
            </blockquote>
          ),
          h1: ({ children }) => (
            <h1 className="mt-6 mb-3 text-lg font-semibold tracking-tight text-foreground first:mt-0">
              {enhanceChildren(children)}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-5 mb-2.5 text-base font-semibold tracking-tight text-foreground first:mt-0">
              {enhanceChildren(children)}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-4 mb-2 text-[15px] font-semibold text-foreground first:mt-0">
              {enhanceChildren(children)}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="mt-3.5 mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:mt-0">
              {enhanceChildren(children)}
            </h4>
          ),
          a: ({ href, children }) => {
            const enhanced = enhanceChildren(children);
            if (!isSafeHttpUrl(href)) {
              return <span>{enhanced}</span>;
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline underline-offset-4 hover:opacity-80"
              >
                {enhanced}
              </a>
            );
          },
          td: ({ children }) => (
            <td className="border border-border/70 px-3 py-2 text-[13px] leading-snug">
              {enhanceChildren(children)}
            </td>
          ),
          th: ({ children }) => (
            <th className="border border-border/70 bg-muted/60 px-3 py-2 text-left text-[12.5px] font-semibold text-foreground">
              {enhanceChildren(children)}
            </th>
          ),
          table: ({ children }) => (
            <div className="my-4 overflow-x-auto rounded-lg border border-border/70">
              <table className="w-full border-collapse text-xs">
                {children}
              </table>
            </div>
          ),
          pre: ({ children }) => (
            <pre className="my-3.5 overflow-x-auto rounded-lg border border-border/70 bg-muted/60 p-3.5 font-mono text-xs leading-relaxed">
              {children}
            </pre>
          ),
          code: ({ children }) => (
            <code className="rounded bg-muted/80 px-1.5 py-0.5 font-mono text-[12.5px] text-foreground">
              {children}
            </code>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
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
            className="mx-0.5 inline-flex -translate-y-0.5 cursor-pointer items-center gap-0.5 rounded-md border border-foreground/15 bg-foreground/[0.06] px-1.5 py-px align-baseline font-mono text-[10.5px] font-semibold leading-tight text-foreground transition-colors hover:border-foreground hover:bg-foreground hover:text-background"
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
              <Table2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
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
