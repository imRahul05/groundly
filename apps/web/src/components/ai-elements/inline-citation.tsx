'use client';

import { Fragment, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText, Table2 } from 'lucide-react';
import { CHUNK_TYPES, type CitationItem } from '@verilens/shared';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import { Badge } from '@/components/ui/badge';

interface CitedMarkdownProps {
  content: string;
  citations: CitationItem[];
  onSelectCitation: (citation: CitationItem) => void;
}

export function CitedMarkdown({
  content,
  citations,
  onSelectCitation,
}: CitedMarkdownProps) {
  const citationMap = new Map(citations.map((c) => [c.index, c]));

  function renderTextWithCitations(text: string): ReactNode {
    const parts = text.split(/(\[\d+\])/g);
    return parts.map((segment, idx) => {
      const match = /^\[(\d+)\]$/.exec(segment);
      if (!match) {
        return <Fragment key={idx}>{segment}</Fragment>;
      }

      const num = Number(match[1]);
      const citation = citationMap.get(num);
      if (!citation) {
        return (
          <span
            key={idx}
            className="mx-0.5 inline-flex items-center rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground"
          >
            [{num}]
          </span>
        );
      }

      return (
        <InlineCitationBadge
          key={`${idx}-${num}`}
          citation={citation}
          onSelect={onSelectCitation}
        />
      );
    });
  }

  function enhanceChildren(children: ReactNode): ReactNode {
    if (typeof children === 'string') {
      return renderTextWithCitations(children);
    }
    if (Array.isArray(children)) {
      return children.map((child, idx) => (
        <Fragment key={idx}>
          {typeof child === 'string' ? renderTextWithCitations(child) : child}
        </Fragment>
      ));
    }
    return children;
  }

  return (
    <div className="prose prose-sm dark:prose-invert max-w-none break-words text-sm leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => (
            <p className="mb-2.5 last:mb-0">{enhanceChildren(children)}</p>
          ),
          li: ({ children }) => (
            <li className="my-1">{enhanceChildren(children)}</li>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">
              {enhanceChildren(children)}
            </strong>
          ),
          td: ({ children }) => (
            <td className="border border-border/70 px-2.5 py-1.5 text-xs">
              {enhanceChildren(children)}
            </td>
          ),
          th: ({ children }) => (
            <th className="border border-border/70 bg-muted/60 px-2.5 py-1.5 text-left text-xs font-semibold">
              {enhanceChildren(children)}
            </th>
          ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-md border border-border/70">
              <table className="w-full border-collapse text-xs">
                {children}
              </table>
            </div>
          ),
          code: ({ children }) => (
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px]">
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

interface InlineCitationBadgeProps {
  citation: CitationItem;
  onSelect: (citation: CitationItem) => void;
}

function InlineCitationBadge({
  citation,
  onSelect,
}: InlineCitationBadgeProps) {
  const isTable = citation.chunkType === CHUNK_TYPES.TABLE;

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={150}
        closeDelay={100}
        render={
          <button
            type="button"
            onClick={() => onSelect(citation)}
            className="mx-0.5 inline-flex -translate-y-0.5 cursor-pointer items-center gap-0.5 rounded border border-foreground/20 bg-foreground/[0.06] px-1.5 py-0.5 align-baseline font-mono text-[10px] font-semibold text-foreground transition-colors hover:bg-foreground hover:text-background"
          />
        }
      >
        {citation.index}
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        className="w-80 space-y-2 p-3 text-xs"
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

        <p className="text-[11px] font-medium text-muted-foreground truncate">
          {citation.sectionPath}
        </p>

        <p className="line-clamp-4 rounded bg-muted/60 p-2 font-mono text-[11px] leading-relaxed text-foreground/85">
          {citation.excerpt}
        </p>

        <button
          type="button"
          onClick={() => onSelect(citation)}
          className="text-[11px] font-medium text-foreground underline underline-offset-4 hover:opacity-80"
        >
          Inspect full {isTable ? 'table' : 'passage'} →
        </button>
      </HoverCardContent>
    </HoverCard>
  );
}
