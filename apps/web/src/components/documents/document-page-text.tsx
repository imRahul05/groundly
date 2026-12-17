'use client';

import { Fragment, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import type { DocumentPage, DocumentTextSegment } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { useDocumentPageText } from '@/hooks/use-documents';
import { stripMarkdownInline } from '@/lib/format';
import { PassageMarkdown } from './passage-markdown';

export interface CitedPassage {
  chunkId: string;
  chunkIndex: number;
  label: string;
  /** Shown right under the highlighted passage. */
  details: ReactNode;
}

interface DocumentPageTextProps {
  documentId: string;
  versionId: string;
  page: DocumentPage;
  /** The cited passage, when it is on this page. */
  cited: CitedPassage | null;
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
  if (segment.repeatedChars >= segment.content.length) {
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
  const visible = segment.content.slice(start, end).trim();
  // A cited passage can repeat only text from its neighbour; never leave the
  // highlight empty.
  return visible.length === 0 && segment.chunkId === citedChunkId
    ? segment.content.trim()
    : visible;
}

interface TextBlock {
  segment: DocumentTextSegment;
  text: string;
  isCited: boolean;
}

/**
 * `next` without its header when it carries on the table that ends `text`;
 * null when it does not.
 */
function getContinuedRows(text: string, next: string): string | null {
  const [header, separator, ...rows] = next.split('\n');
  if (!header?.startsWith('|') || !/^\|[\s|:-]+\|$/.test(separator ?? '')) {
    return null;
  }
  const lastBlock = text.slice(text.lastIndexOf('\n\n') + 1).trimStart();
  return lastBlock.startsWith(`${header}\n${separator}\n`)
    ? rows.join('\n')
    : null;
}

/** Long tables are stored in pieces; readers should see one table. */
function toTextBlocks(
  segments: readonly DocumentTextSegment[],
  citedChunkId: string | null
): TextBlock[] {
  const blocks: TextBlock[] = [];
  segments.forEach((segment, i) => {
    const isCited = segment.chunkId === citedChunkId;
    const text = getVisibleText(
      segment,
      segments[i - 1],
      segments[i + 1],
      citedChunkId
    );
    const last = blocks.at(-1);
    const continuedRows =
      last && !last.isCited && !isCited && segment.headings.length === 0
        ? getContinuedRows(last.text, text)
        : null;
    if (last && continuedRows !== null) {
      last.text += `\n${continuedRows}`;
    } else {
      blocks.push({ segment, text, isCited });
    }
  });
  return blocks;
}

/** Runs once, when the cited passage first appears. */
function scrollToPassage(element: HTMLElement | null): void {
  element?.scrollIntoView({ block: 'start' });
}

/** The text of one page, loaded when it is first shown. */
export function DocumentPageText({
  documentId,
  versionId,
  page,
  cited,
}: DocumentPageTextProps) {
  const text = useDocumentPageText({
    documentId,
    versionId,
    page,
    focusIndex: cited?.chunkIndex ?? null,
  });

  if (text.isPending) {
    return <TextSkeleton label="Loading text" />;
  }
  if (text.isError && !text.data) {
    return (
      <div className="flex items-center gap-3 py-3 font-prose text-sm text-muted-foreground">
        <span>{text.error.message}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void text.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }

  const segments = text.data.pages.flat();
  const blocks = toTextBlocks(segments, cited?.chunkId ?? null);

  return (
    <div className="font-prose text-[14px] leading-[1.75] text-foreground/95">
      {text.hasPreviousPage && (
        <LoadMoreButton
          label="Show earlier text"
          isLoading={text.isFetchingPreviousPage}
          onClick={() => void text.fetchPreviousPage()}
          direction="earlier"
        />
      )}

      {blocks.map(({ segment, text: visibleText, isCited }) => (
        <Fragment key={segment.chunkId}>
          {segment.headings.map((heading) => (
            <p
              key={`${heading.depth}-${heading.text}`}
              role="heading"
              aria-level={Math.min(heading.depth + 3, 6)}
              className={`mt-6 mb-2 font-semibold text-foreground first:mt-0 ${
                heading.depth === 0 ? 'text-base' : 'text-[14px]'
              }`}
            >
              {stripMarkdownInline(heading.text)}
            </p>
          ))}
          {cited && isCited ? (
            <>
              <section
                ref={scrollToPassage}
                aria-label={cited.label}
                className="my-3 scroll-mt-14 rounded-r-lg border-l-2 border-cite-edge bg-cite py-3 pr-3 pl-4"
              >
                <p className="mb-1.5 text-xs font-medium text-cite-label">
                  {cited.label}
                </p>
                <PassageMarkdown text={visibleText} />
              </section>
              {cited.details}
            </>
          ) : (
            visibleText.length > 0 && (
              <div className="mb-3">
                <PassageMarkdown text={visibleText} />
              </div>
            )
          )}
        </Fragment>
      ))}

      {text.hasNextPage && (
        <LoadMoreButton
          label="Show more text"
          isLoading={text.isFetchingNextPage}
          onClick={() => void text.fetchNextPage()}
          direction="later"
        />
      )}
    </div>
  );
}

const SKELETON_WIDTHS = ['w-2/5', 'w-full', 'w-11/12', 'w-full', 'w-3/4'];

export function TextSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 py-2">
      {SKELETON_WIDTHS.map((width, i) => (
        <div
          key={i}
          className={`h-3.5 animate-pulse rounded bg-muted ${width}`}
        />
      ))}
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
