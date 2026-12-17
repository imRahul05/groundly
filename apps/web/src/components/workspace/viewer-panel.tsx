'use client';

import { BookOpen, ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import type { CitationItem } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import {
  ViewerBody,
  type ViewerFooter,
  type ViewerFooterContext,
  type ViewerTarget,
} from '@/components/documents/document-viewer';
import { cleanSectionPath } from '@/lib/format';
import type { AnswerContext } from './answer-sources';

interface ViewerControls {
  target: ViewerTarget | null;
  sources: CitationItem[];
  sourceIndex: number;
  onOpenSource: (index: number) => void;
  onOpenWholeDocument: (versionId: string) => void;
}

/** Footer for the viewer: step through the answer's sources, or open the whole document. */
export function createViewerFooter(controls: ViewerControls): ViewerFooter {
  function renderFooter({ versionId }: ViewerFooterContext) {
    return <ViewerFooterBar {...controls} versionId={versionId} />;
  }
  return renderFooter;
}

function ViewerFooterBar({
  target,
  sources,
  sourceIndex,
  onOpenSource,
  onOpenWholeDocument,
  versionId,
}: ViewerControls & { versionId: string | null }) {
  const isPassage = target?.citation != null;
  if (!isPassage && sources.length === 0) {
    return null;
  }
  return (
    <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-t border-border/70 px-4 py-2 sm:px-5">
      {isPassage && sourceIndex >= 0 ? (
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={sourceIndex <= 0}
            onClick={() => onOpenSource(sourceIndex - 1)}
            aria-label="Previous source"
            className="size-9"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span
            role="status"
            className="px-1 font-prose text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          >
            Source {sourceIndex + 1} of {sources.length}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={sourceIndex >= sources.length - 1}
            onClick={() => onOpenSource(sourceIndex + 1)}
            aria-label="Next source"
            className="size-9"
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onOpenSource(0)}
          className="font-prose text-xs"
        >
          <ChevronLeft className="size-3.5" />
          Back to sources
        </Button>
      )}
      {isPassage && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={versionId === null}
          onClick={() => versionId && onOpenWholeDocument(versionId)}
          className="h-9 gap-1.5 font-prose text-xs"
        >
          <BookOpen className="size-3.5" />
          Open document
        </Button>
      )}
    </div>
  );
}

interface ViewerPanelProps extends ViewerControls {
  width: number;
  /** Sources of the newest answer, listed when nothing is selected. */
  latest: AnswerContext | null;
  onOpenCitation: (citation: CitationItem, context: AnswerContext) => void;
  onClose: () => void;
}

/** The source viewer docked beside the chat. */
export function ViewerPanel({
  width,
  latest,
  onOpenCitation,
  onClose,
  ...controls
}: ViewerPanelProps) {
  const { target } = controls;
  return (
    <aside
      id="source-panel"
      aria-label="Source viewer"
      style={{ width }}
      className="hidden min-h-0 shrink-0 flex-col border-l border-border/70 bg-panel lg:flex"
    >
      {target ? (
        <ViewerBody
          // A new passage starts again on the Text tab.
          key={`${target.documentId}:${JSON.stringify(target.start)}`}
          target={target}
          mode="panel"
          onClose={onClose}
          footer={createViewerFooter(controls)}
        />
      ) : (
        <>
          <div className="flex items-center gap-2 border-b border-border/70 px-5 py-4">
            <h2 className="min-w-0 flex-1 text-sm font-semibold">Sources</h2>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close source panel"
              className="-mr-2 size-8 text-muted-foreground"
            >
              <X className="size-4" />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            {latest ? (
              <SourceList latest={latest} onOpenCitation={onOpenCitation} />
            ) : (
              <p className="px-2 py-6 text-center font-prose text-xs leading-relaxed text-muted-foreground">
                Sources of the latest answer appear here. Select a citation
                in an answer to read the passage.
              </p>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

function SourceList({
  latest,
  onOpenCitation,
}: {
  latest: AnswerContext;
  onOpenCitation: (citation: CitationItem, context: AnswerContext) => void;
}) {
  return (
    <>
      <p className="px-2 pb-2 font-prose text-xs text-muted-foreground">
        From the latest answer
      </p>
      <ul className="space-y-1">
        {latest.sources.map((citation) => (
          <li key={citation.chunkId}>
            <button
              type="button"
              onClick={() => onOpenCitation(citation, latest)}
              className="flex min-h-11 w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <FileText
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 font-prose text-[13px]">
                <span className="block truncate font-medium text-foreground">
                  Source {citation.index} · {citation.documentTitle}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  v{citation.versionNumber} · page {citation.pageNumber} ·{' '}
                  {cleanSectionPath(citation.sectionPath)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
