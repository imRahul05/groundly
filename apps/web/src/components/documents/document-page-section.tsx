'use client';

import { useRef } from 'react';
import { ChevronRight, FileSearch } from 'lucide-react';
import type { DocumentPage } from '@groundly/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { stripMarkdownInline } from '@/lib/format';
import { DocumentPageText, type CitedPassage } from './document-page-text';

interface DocumentPageSectionProps {
  documentId: string;
  versionId: string;
  page: DocumentPage;
  cited: CitedPassage | null;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Set when the original file has this page to look at. */
  onViewOriginal: (() => void) | null;
}

/** One page that folds. Its heading stays in view while its text is read. */
export function DocumentPageSection({
  documentId,
  versionId,
  page,
  cited,
  isOpen,
  onOpenChange,
  onViewOriginal,
}: DocumentPageSectionProps) {
  const sectionRef = useRef<HTMLDivElement | null>(null);

  function handleOpenChange(nextOpen: boolean) {
    onOpenChange(nextOpen);
    if (!nextOpen) {
      // Folding a long page would otherwise leave the reader pages further on.
      requestAnimationFrame(() =>
        sectionRef.current?.scrollIntoView({ block: 'nearest' })
      );
    }
  }

  return (
    <Collapsible
      ref={sectionRef}
      open={isOpen}
      onOpenChange={handleOpenChange}
      className="border-b border-border/70 last:border-b-0"
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-popover">
        <CollapsibleTrigger className="group flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-left font-prose text-sm focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none" />
          <span className="shrink-0 font-medium text-foreground tabular-nums">
            Page {page.pageNumber}
          </span>
          {cited && (
            <span className="shrink-0 rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
              {cited.label}
            </span>
          )}
          <span className="truncate text-xs text-muted-foreground">
            {stripMarkdownInline(page.preview)}
          </span>
        </CollapsibleTrigger>
        {onViewOriginal && isOpen && (
          <button
            type="button"
            onClick={onViewOriginal}
            aria-label={`See page ${page.pageNumber} of the original`}
            className="flex min-h-8 shrink-0 items-center gap-1.5 rounded-md px-2 font-prose text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <FileSearch className="h-3.5 w-3.5" />
            Original
          </button>
        )}
      </div>
      <CollapsibleContent className="pb-5 pl-6">
        <DocumentPageText
          documentId={documentId}
          versionId={versionId}
          page={page}
          cited={cited}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}
