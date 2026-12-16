'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Download, Loader2 } from 'lucide-react';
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { originalFileQuery, useDocumentOutline } from '@/hooks/use-documents';
import { getErrorStatus } from '@/lib/api/http';
import type { DocumentStart } from '@/lib/api/documents.api';
import { cleanSectionPath } from '@/lib/format';
import { DocumentPageSection } from './document-page-section';
import {
  DocumentPageText,
  TextSkeleton,
  type CitedPassage,
} from './document-page-text';
import { MatchDetails } from './match-details';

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
}

export function getCitationTarget(citation: CitationItem): ViewerTarget {
  return {
    documentId: citation.documentId,
    title: citation.documentTitle,
    versionNumber: citation.versionNumber,
    start: { chunkId: citation.chunkId },
    citation,
  };
}

interface DocumentViewerProps {
  target: ViewerTarget | null;
  onClose: () => void;
}

const VIEWS = { TEXT: 'text', ORIGINAL: 'original' } as const;
const VIEW_CLASSES = 'min-h-0 overflow-y-auto px-5 pb-8 sm:px-6';
type View = (typeof VIEWS)[keyof typeof VIEWS];

export function DocumentViewer({ target, onClose }: DocumentViewerProps) {
  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-hidden p-0 data-[side=right]:w-[92vw] data-[side=right]:sm:max-w-xl data-[side=right]:lg:max-w-3xl">
        {target && (
          <ViewerBody
            // A new target starts again on the Text tab.
            key={`${target.documentId}:${JSON.stringify(target.start)}`}
            target={target}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function ViewerBody({ target }: { target: ViewerTarget }) {
  const { citation, documentId } = target;
  const queryClient = useQueryClient();
  const outline = useDocumentOutline(documentId, target.start);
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
          details: <CitationReason citation={citation} />,
        }
      : null;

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
      className="h-full min-h-0 gap-0"
    >
      <SheetHeader className="px-5 pt-5 pr-12 pb-3 text-left sm:px-6 sm:pt-6">
        <SheetTitle className="text-base leading-snug break-words">
          {target.title}
        </SheetTitle>
        <SheetDescription className="font-prose text-xs leading-relaxed break-words">
          Version {target.versionNumber}
          {citation && `, ${cleanSectionPath(citation.sectionPath)}`}
        </SheetDescription>
      </SheetHeader>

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
    </Tabs>
  );
}

function CitationReason({ citation }: { citation: CitationItem }) {
  return (
    <Collapsible className="mt-2">
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
        Why this passage was used
        <ChevronDown className="h-3.5 w-3.5 transition-transform group-data-panel-open:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-3">
        <MatchDetails citation={citation} />
      </CollapsibleContent>
    </Collapsible>
  );
}
