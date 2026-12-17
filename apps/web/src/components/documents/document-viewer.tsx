'use client';

import { useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useQueryClient } from '@tanstack/react-query';
import { Download, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CitationItem } from '@groundly/shared';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  originalFileQuery,
  useDocumentOutline,
  useDocuments,
} from '@/hooks/use-documents';
import { getErrorStatus } from '@/lib/api/http';
import type { DocumentStart } from '@/lib/api/documents.api';
import { cleanSectionPath } from '@/lib/format';
import { DocumentPageSection } from './document-page-section';
import {
  DocumentPageText,
  TextSkeleton,
  type CitedPassage,
} from './document-page-text';
import { WhyPassage } from './why-passage';

// pdf.js is large, so it loads only when someone opens the original.
const PdfPageView = dynamic(
  () => import('./pdf-page-view').then((module) => module.PdfPageView),
  { ssr: false }
);

export interface ViewerTarget {
  documentId: string;
  title: string;
  versionNumber: number;
  start: DocumentStart;
  /** The citation that was clicked; null when opened from the document list. */
  citation: CitationItem | null;
  /** What the reader asked, to show which words matched the passage. */
  question: string | null;
}

export function getCitationTarget(
  citation: CitationItem,
  question: string | null = null
): ViewerTarget {
  return {
    documentId: citation.documentId,
    title: citation.documentTitle,
    versionNumber: citation.versionNumber,
    start: { chunkId: citation.chunkId },
    citation,
    question,
  };
}

/** What a footer needs from the loaded document. */
export interface ViewerFooterContext {
  /** Version being shown; null until the outline arrives. */
  versionId: string | null;
}

export type ViewerFooter = (context: ViewerFooterContext) => ReactNode;

interface DocumentViewerProps {
  target: ViewerTarget | null;
  onClose: () => void;
  footer?: ViewerFooter;
}

const VIEWS = { TEXT: 'text', ORIGINAL: 'original' } as const;
const VIEW_CLASSES = 'min-h-0 flex-1 overflow-y-auto px-5 pb-8 sm:px-6';
type View = (typeof VIEWS)[keyof typeof VIEWS];

/** The viewer as a sheet over the page, for screens too narrow to dock it. */
export function DocumentViewer({ target, onClose, footer }: DocumentViewerProps) {
  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-hidden p-0 data-[side=right]:w-[92vw] data-[side=right]:sm:max-w-xl data-[side=right]:lg:max-w-3xl">
        {target && (
          <ViewerBody
            // A new target starts again on the Text tab.
            key={`${target.documentId}:${JSON.stringify(target.start)}`}
            target={target}
            mode="sheet"
            footer={footer}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

interface ViewerBodyProps {
  target: ViewerTarget;
  /** Inside a sheet, or docked beside the chat. */
  mode: 'sheet' | 'panel';
  onClose?: () => void;
  footer?: ViewerFooter;
}

/** The title, tabs, text and footer of an open document; shared by the sheet and the docked panel. */
export function ViewerBody({ target, mode, onClose, footer }: ViewerBodyProps) {
  const { citation, documentId } = target;
  const queryClient = useQueryClient();
  const outline = useDocumentOutline(documentId, target.start);
  const { documents } = useDocuments(true);
  const [view, setView] = useState<View>(VIEWS.TEXT);
  const [originalPage, setOriginalPage] = useState(citation?.pageNumber ?? 1);
  const [isDownloading, setIsDownloading] = useState(false);
  // Pages the reader folded or opened; others keep their starting state.
  const [pageToggles, setPageToggles] = useState<ReadonlyMap<number, boolean>>(
    new Map()
  );

  const document = outline.data ?? null;
  const pages = document?.pages ?? [];
  const firstOpenPage = document?.focus?.pageNumber ?? pages[0]?.pageNumber;
  const hasOriginalPages = document?.fileExtension === '.pdf';
  const cited: CitedPassage | null =
    citation && document?.focus
      ? {
          chunkId: citation.chunkId,
          chunkIndex: document.focus.chunkIndex,
          label: `Source ${citation.index}`,
          details: <WhyPassage citation={citation} question={target.question} />,
        }
      : null;

  const pageCount =
    documents
      .flatMap((item) => [item.activeVersion, item.latestVersion])
      .find((version) => version?.id === document?.versionId)?.pageCount ?? 0;
  const lastPage = pages.at(-1)?.pageNumber ?? 0;
  const totalPages = Math.max(pageCount, lastPage);
  const currentPage =
    view === VIEWS.ORIGINAL
      ? originalPage
      : (citation?.pageNumber ?? firstOpenPage ?? null);

  function openOriginalPage(pageNumber: number) {
    setOriginalPage(pageNumber);
    setView(VIEWS.ORIGINAL);
  }

  async function handleDownload() {
    if (!document) return;
    setIsDownloading(true);
    try {
      const file = await queryClient.fetchQuery(
        originalFileQuery(documentId, document.versionId)
      );
      const url = URL.createObjectURL(file);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${document.title}${document.fileExtension}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'The file could not be downloaded.'
      );
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <Tabs
      value={view}
      onValueChange={(next: View) => setView(next)}
      className="h-full min-h-0 gap-0 [--viewer-bg:var(--popover)] data-[mode=panel]:[--viewer-bg:var(--panel)]"
      data-mode={mode}
    >
      <ViewerHeader
        mode={mode}
        title={target.title}
        subtitle={[
          `Version ${target.versionNumber}`,
          currentPage ? `page ${currentPage}` : null,
          citation ? cleanSectionPath(citation.sectionPath) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        onClose={onClose}
      />

      <div className="flex min-h-12 items-center justify-between gap-2 border-b border-border/70 px-5 py-2 sm:px-6">
        {hasOriginalPages ? (
          <TabsList>
            <TabsTrigger value={VIEWS.TEXT} className="px-3 text-xs">
              Text
            </TabsTrigger>
            <TabsTrigger value={VIEWS.ORIGINAL} className="px-3 text-xs">
              Original
            </TabsTrigger>
          </TabsList>
        ) : (
          <span className="font-prose text-xs text-muted-foreground">
            Text read from the file
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!document || isDownloading}
          onClick={() => void handleDownload()}
          className="gap-1.5 text-xs"
        >
          {isDownloading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          Download
        </Button>
      </div>

      {currentPage !== null && totalPages > 0 && (
        <PagePosition page={currentPage} total={totalPages} />
      )}

      <TabsContent value={VIEWS.TEXT} className={VIEW_CLASSES}>
        {outline.isPending && <TextSkeleton label="Opening document" />}

        {outline.isError && (
          <div className="space-y-3 py-10 text-center font-prose text-sm text-muted-foreground">
            <p>{outline.error.message}</p>
            {getErrorStatus(outline.error) !== 404 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void outline.refetch()}
              >
                Try again
              </Button>
            )}
          </div>
        )}

        {document && pages.length === 1 && pages[0] && (
          <div className="pt-3">
            <DocumentPageText
              documentId={documentId}
              versionId={document.versionId}
              page={pages[0]}
              cited={cited}
            />
          </div>
        )}

        {document &&
          pages.length > 1 &&
          pages.map((page) => (
            <DocumentPageSection
              key={page.pageNumber}
              documentId={documentId}
              versionId={document.versionId}
              page={page}
              cited={
                page.pageNumber === document.focus?.pageNumber ? cited : null
              }
              isOpen={
                pageToggles.get(page.pageNumber) ??
                page.pageNumber === firstOpenPage
              }
              onOpenChange={(isOpen) =>
                setPageToggles((current) =>
                  new Map(current).set(page.pageNumber, isOpen)
                )
              }
              onViewOriginal={
                hasOriginalPages ? () => openOriginalPage(page.pageNumber) : null
              }
            />
          ))}
      </TabsContent>

      {document && hasOriginalPages && (
        <TabsContent value={VIEWS.ORIGINAL} className={VIEW_CLASSES}>
          <div className="pt-3">
            <PdfPageView
              documentId={documentId}
              versionId={document.versionId}
              pageNumber={originalPage}
              onPageChange={setOriginalPage}
            />
          </div>
        </TabsContent>
      )}
      {footer?.({ versionId: document?.versionId ?? null })}
    </Tabs>
  );
}

function ViewerHeader({
  mode,
  title,
  subtitle,
  onClose,
}: {
  mode: 'sheet' | 'panel';
  title: string;
  subtitle: string;
  onClose?: () => void;
}) {
  if (mode === 'sheet') {
    return (
      <SheetHeader className="px-5 pt-5 pr-12 pb-3 text-left sm:px-6 sm:pt-6">
        <SheetTitle className="text-base leading-snug break-words">
          {title}
        </SheetTitle>
        <SheetDescription className="font-prose text-xs leading-relaxed break-words">
          {subtitle}
        </SheetDescription>
      </SheetHeader>
    );
  }
  return (
    <div className="flex items-start gap-2 border-b border-border/70 px-5 py-4">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm leading-snug font-semibold break-words">{title}</h2>
        <p className="mt-0.5 font-prose text-xs leading-relaxed break-words text-muted-foreground">
          {subtitle}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onClose}
        aria-label="Close source panel"
        className="-mt-1 -mr-2 size-8 shrink-0 text-muted-foreground"
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}

/** "Page 14 of 38" with a thin track that marks where the page sits. */
function PagePosition({ page, total }: { page: number; total: number }) {
  const position = total > 1 ? ((Math.min(page, total) - 1) / (total - 1)) * 100 : 0;
  return (
    <div className="flex items-center gap-3 border-b border-border/70 px-5 py-2.5 font-prose text-xs text-muted-foreground sm:px-6">
      <span className="shrink-0 tabular-nums">
        Page {page} of {total}
      </span>
      <span
        aria-hidden="true"
        className="relative h-px flex-1 bg-border"
      >
        <span
          className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground"
          style={{ left: `${position}%` }}
        />
      </span>
    </div>
  );
}
