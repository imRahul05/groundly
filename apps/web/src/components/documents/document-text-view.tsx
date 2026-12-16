'use client';

import { Fragment } from 'react';
import { ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import type { DocumentText, DocumentTextSegment } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { stripMarkdownInline } from '@/lib/format';
import { PassageMarkdown } from './passage-markdown';

interface DocumentTextViewProps {
  document: DocumentText;
  segments: readonly DocumentTextSegment[];
  citedChunkId: string | null;
  citedLabel: string | null;
  hasEarlier: boolean;
  hasLater: boolean;
  isLoadingEarlier: boolean;
  isLoadingLater: boolean;
  onLoadEarlier: () => void;
  onLoadLater: () => void;
  /** Set when the original has real pages to jump to. */
  onOpenPage: ((pageNumber: number) => void) | null;
}

const HEADING_SEPARATOR = ' > ';

/** Headings that start at this segment, outermost first. */
function getNewHeadings(
  segment: DocumentTextSegment,
  previous: DocumentTextSegment | undefined,
  title: string
): { text: string; depth: number }[] {
  // Text before the first heading is filed under the document's own title.
  if (segment.sectionPath === title) {
    return [];
  }
  const path = segment.sectionPath.split(HEADING_SEPARATOR);
  const before = previous?.sectionPath.split(HEADING_SEPARATOR) ?? [];
  const firstNew = path.findIndex((part, depth) => part !== before[depth]);
  if (firstNew === -1) {
    return [];
  }
  return path
    .map((text, depth) => ({ text: stripMarkdownInline(text), depth }))
    .slice(firstNew);
}

/**
 * Neighbouring passages share some text, which is shown once. It belongs to the
 * earlier passage, unless the later one is cited: then the highlight gets it.
 * Text repeated from the page before always stays on that page, also when it
 * came through a passage in between that holds nothing but the repeat.
 */
function ownsRepeatedText(
  segment: DocumentTextSegment,
  previous: DocumentTextSegment | undefined,
  citedChunkId: string | null
): boolean {
  if (!previous || segment.chunkId !== citedChunkId) {
    return false;
  }
  const newInPrevious = previous.content.length - previous.repeatedChars;
  return (
    segment.pageNumber === previous.pageNumber &&
    newInPrevious >= segment.repeatedChars
  );
}

function getVisibleText(
  segment: DocumentTextSegment,
  previous: DocumentTextSegment | undefined,
  next: DocumentTextSegment | undefined,
  citedChunkId: string | null
): string {
  const start = ownsRepeatedText(segment, previous, citedChunkId)
    ? 0
    : segment.repeatedChars;
  const end =
    next && ownsRepeatedText(next, segment, citedChunkId)
      ? Math.max(start, segment.content.length - next.repeatedChars)
      : segment.content.length;
  return segment.content.slice(start, end).trim();
}

/** Runs once, when the cited passage first appears. */
function scrollToPassage(element: HTMLElement | null): void {
  element?.scrollIntoView({ block: 'start' });
}

export function DocumentTextView({
  document,
  segments,
  citedChunkId,
  citedLabel,
  hasEarlier,
  hasLater,
  isLoadingEarlier,
  isLoadingLater,
  onLoadEarlier,
  onLoadLater,
  onOpenPage,
}: DocumentTextViewProps) {
  const showsPages =
    onOpenPage !== null || segments.some((segment) => segment.pageNumber > 1);

  return (
    <div className="font-prose text-[14px] leading-[1.75] text-foreground/95">
      {hasEarlier && (
        <LoadMoreButton
          label="Show earlier text"
          isLoading={isLoadingEarlier}
          onClick={onLoadEarlier}
          direction="earlier"
        />
      )}

      {segments.map((segment, i) => {
        const previous = segments[i - 1];
        const isCited = segment.chunkId === citedChunkId;
        const text = getVisibleText(
          segment,
          previous,
          segments[i + 1],
          citedChunkId
        );
        const startsPage =
          showsPages && segment.pageNumber !== previous?.pageNumber;

        return (
          <Fragment key={segment.chunkId}>
            {startsPage && (
              <PageMarker pageNumber={segment.pageNumber} onOpen={onOpenPage} />
            )}
            {getNewHeadings(segment, previous, document.title).map(
              ({ text: heading, depth }) => (
                <p
                  key={`${depth}-${heading}`}
                  role="heading"
                  aria-level={Math.min(depth + 3, 6)}
                  className={`mt-6 mb-2 font-semibold text-foreground first:mt-0 ${
                    depth === 0 ? 'text-base' : 'text-[14px]'
                  }`}
                >
                  {heading}
                </p>
              )
            )}
            {isCited ? (
              <section
                ref={scrollToPassage}
                aria-label={citedLabel ?? 'Cited passage'}
                className="my-3 scroll-mt-12 rounded-r-lg border-l-2 border-emerald-500 bg-emerald-500/10 py-3 pr-3 pl-4"
              >
                {citedLabel && (
                  <p className="mb-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    {citedLabel}
                  </p>
                )}
                <PassageMarkdown text={text} />
              </section>
            ) : (
              text.length > 0 && (
                <div className="mb-3">
                  <PassageMarkdown text={text} />
                </div>
              )
            )}
          </Fragment>
        );
      })}

      {hasLater && (
        <LoadMoreButton
          label="Show more text"
          isLoading={isLoadingLater}
          onClick={onLoadLater}
          direction="later"
        />
      )}
    </div>
  );
}

function PageMarker({
  pageNumber,
  onOpen,
}: {
  pageNumber: number;
  onOpen: ((pageNumber: number) => void) | null;
}) {
  return (
    <div className="mt-6 mb-3 flex items-center gap-3 text-xs text-muted-foreground first:mt-0">
      {onOpen ? (
        <button
          type="button"
          onClick={() => onOpen(pageNumber)}
          title={`See page ${pageNumber} of the original`}
          className="rounded-sm underline decoration-border underline-offset-4 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          Page {pageNumber}
        </button>
      ) : (
        <span>Page {pageNumber}</span>
      )}
      <span className="h-px flex-1 bg-border/70" />
    </div>
  );
}

function LoadMoreButton({
  label,
  isLoading,
  onClick,
  direction,
}: {
  label: string;
  isLoading: boolean;
  onClick: () => void;
  direction: 'earlier' | 'later';
}) {
  const Icon = direction === 'earlier' ? ChevronUp : ChevronDown;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={isLoading}
      onClick={onClick}
      className="my-3 w-full gap-1.5 text-xs"
    >
      {isLoading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Icon className="h-3.5 w-3.5" />
      )}
      {label}
    </Button>
  );
}
