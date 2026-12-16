import path from 'node:path';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import {
  CHUNK_TYPES,
  DOCUMENT_STATUSES,
  DOCUMENT_TEXT_WINDOW,
  type DocumentOutline,
  type DocumentPage,
  type DocumentTextSegment,
} from '@groundly/shared';
import type { TenantDb } from '../db/client.js';
import { documentChunks, documents, documentVersions } from '../db/schema.js';
import { HtmlTableStitcher, htmlToReadableMarkdown } from './html-tables.js';

interface PassageRow {
  id: string;
  chunkIndex: number;
  pageNumber: number;
  sectionPath: string;
  chunkType: DocumentTextSegment['chunkType'];
  content: string;
}

interface OutlineRow {
  chunkIndex: number;
  pageNumber: number;
  sectionPath: string;
  opening: string;
  closing: string;
}

/** Shorter matches are more likely chance than a repeated passage ending. */
const MIN_OVERLAP_CHARS = 12;
const MAX_OVERLAP_CHARS = 300;
/**
 * Passages read before a window, to know what its first one repeats and to find
 * the start of a table it may be inside.
 */
const LOOK_BACK = 12;
const HEADING_SEPARATOR = ' > ';
const PREVIEW_HEADINGS = 3;
const OPENING_CHARS = 600;
const PREVIEW_CHARS = 140;

/** The chunker puts this line above every passage so search sees the heading. */
function removeSectionLine(content: string, sectionPath: string): string {
  const prefix = `[Section: ${sectionPath}]\n`;
  return content.startsWith(prefix) ? content.slice(prefix.length) : content;
}

/**
 * Number of characters at the start of `current` that repeat the end of
 * `previous`. The chunker overlaps neighbours so search keeps context; a
 * reader should see that text once.
 */
export function countRepeatedChars(previous: string, current: string): number {
  const longest = Math.min(
    previous.length,
    current.length,
    MAX_OVERLAP_CHARS
  );
  for (let size = longest; size >= MIN_OVERLAP_CHARS; size--) {
    const isWholeWord = size === current.length || /\s/.test(current[size] ?? '');
    if (isWholeWord && previous.endsWith(current.slice(0, size))) {
      return size;
    }
  }
  return 0;
}

/** Headings, outermost first. Text above the first heading has none. */
function splitHeadings(sectionPath: string, title: string): string[] {
  return sectionPath === title ? [] : sectionPath.split(HEADING_SEPARATOR);
}

function getNewHeadings(
  row: PassageRow,
  previous: PassageRow | undefined,
  title: string
): DocumentTextSegment['headings'] {
  const before = previous ? splitHeadings(previous.sectionPath, title) : [];
  const headings = splitHeadings(row.sectionPath, title);
  const firstNew = headings.findIndex((text, depth) => text !== before[depth]);
  return firstNew === -1
    ? []
    : headings.map((text, depth) => ({ text, depth })).slice(firstNew);
}

/** Whether `next` carries on the same stretch of text as `row`. */
function isContinuedBy(row: PassageRow, next: PassageRow | undefined): boolean {
  return (
    next !== undefined &&
    next.chunkIndex === row.chunkIndex + 1 &&
    next.sectionPath === row.sectionPath &&
    next.chunkType === CHUNK_TYPES.TEXT &&
    row.chunkType === CHUNK_TYPES.TEXT
  );
}

/** Turns stored passages, in order, back into readable document text. */
export function toTextSegments(
  rows: readonly PassageRow[],
  title: string
): DocumentTextSegment[] {
  const bodies = rows.map((row) =>
    removeSectionLine(row.content, row.sectionPath)
  );
  let stitcher = new HtmlTableStitcher();

  return rows.map((row, i) => {
    const body = bodies[i] ?? '';
    const previous = rows[i - 1];
    const continues = previous !== undefined && isContinuedBy(previous, row);
    const repeatedChars = continues
      ? countRepeatedChars(bodies[i - 1] ?? '', body)
      : 0;
    if (!continues) {
      stitcher = new HtmlTableStitcher();
    }

    const repeated = body.slice(0, repeatedChars);
    const fresh = body.slice(repeatedChars);
    const text = stitcher.next(fresh, !isContinuedBy(row, rows[i + 1]));
    const hasTablePiece = /<\/?t(?:able|head|body|r|h|d)\b/i.test(body);

    let content: string;
    let contentRepeatedChars: number;
    if (!hasTablePiece) {
      const readableRepeat = htmlToReadableMarkdown(repeated);
      content = readableRepeat + htmlToReadableMarkdown(fresh);
      contentRepeatedChars = readableRepeat.length;
    } else if (text.length > 0) {
      content = text;
      contentRepeatedChars = 0;
    } else {
      // Every row here already shows elsewhere. Keep it for when it is cited.
      content = new HtmlTableStitcher().next(body, true);
      contentRepeatedChars = content.length;
    }

    return {
      chunkId: row.id,
      chunkIndex: row.chunkIndex,
      pageNumber: row.pageNumber,
      headings: getNewHeadings(row, previous, title),
      chunkType: row.chunkType,
      content,
      repeatedChars: contentRepeatedChars,
    };
  });
}

/** First words on a page that do not repeat the page before it. */
function getOpeningWords(
  pageRows: readonly OutlineRow[],
  lastOfPreviousPage: OutlineRow | undefined
): string {
  let previous = lastOfPreviousPage;
  for (const row of pageRows) {
    const opening = removeSectionLine(row.opening, row.sectionPath);
    const repeated = previous
      ? countRepeatedChars(previous.closing, opening)
      : 0;
    const words = opening
      .slice(repeated)
      .replace(/<[^>]*>?/g, ' ')
      .replace(/[|\s]+/g, ' ')
      .trim();
    if (words.length > 0) {
      return words.slice(0, PREVIEW_CHARS);
    }
    previous = row;
  }
  return '';
}

/**
 * Pages with a hint of what each holds. Headings printed on most pages, such as
 * a company name, say nothing about one page, so they are left out.
 */
export function toPages(
  rows: readonly OutlineRow[],
  title: string
): DocumentPage[] {
  const pages = new Map<number, OutlineRow[]>();
  for (const row of rows) {
    const page = pages.get(row.pageNumber);
    if (page) page.push(row);
    else pages.set(row.pageNumber, [row]);
  }

  const headingsByPage = new Map(
    [...pages].map(([pageNumber, pageRows]) => [
      pageNumber,
      new Set(
        pageRows.flatMap((row) => splitHeadings(row.sectionPath, title).slice(-1))
      ),
    ])
  );
  const pagesWithHeading = new Map<string, number>();
  for (const headings of headingsByPage.values()) {
    for (const heading of headings) {
      pagesWithHeading.set(heading, (pagesWithHeading.get(heading) ?? 0) + 1);
    }
  }
  const isRunningHeader = (heading: string): boolean =>
    pages.size >= 4 && (pagesWithHeading.get(heading) ?? 0) > pages.size / 2;

  const pageList = [...pages];
  return pageList.map(([pageNumber, pageRows], i) => {
    const headings = [...(headingsByPage.get(pageNumber) ?? [])].filter(
      (heading) => !isRunningHeader(heading)
    );
    const first = pageRows[0];
    return {
      pageNumber,
      preview:
        headings.length > 0
          ? headings.slice(0, PREVIEW_HEADINGS).join(', ')
          : getOpeningWords(pageRows, pageList[i - 1]?.[1].at(-1)),
      firstIndex: first?.chunkIndex ?? 0,
      lastIndex: pageRows.at(-1)?.chunkIndex ?? 0,
    };
  });
}

/** Pages of one version, found by its id or by a passage that was cited. */
export async function loadDocumentOutline(
  tx: TenantDb,
  params: {
    userId: string;
    documentId: string;
    versionId?: string;
    chunkId?: string;
  }
): Promise<DocumentOutline | null> {
  const { userId, documentId, chunkId } = params;
  let versionId = params.versionId;
  let focus: DocumentOutline['focus'] = null;

  if (chunkId) {
    const [cited] = await tx
      .select({
        versionId: documentChunks.versionId,
        chunkIndex: documentChunks.chunkIndex,
        pageNumber: documentChunks.pageNumber,
      })
      .from(documentChunks)
      .where(
        and(
          eq(documentChunks.id, chunkId),
          eq(documentChunks.documentId, documentId),
          eq(documentChunks.userId, userId)
        )
      )
      .limit(1);
    if (!cited) {
      return null;
    }
    versionId = cited.versionId;
    focus = { chunkIndex: cited.chunkIndex, pageNumber: cited.pageNumber };
  }
  if (!versionId) {
    return null;
  }

  const [version] = await tx
    .select({
      title: documents.title,
      versionNumber: documentVersions.versionNumber,
      storagePath: documentVersions.storagePath,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(
      and(
        eq(documentVersions.id, versionId),
        eq(documentVersions.documentId, documentId),
        eq(documentVersions.userId, userId),
        eq(documentVersions.status, DOCUMENT_STATUSES.READY)
      )
    )
    .limit(1);
  if (!version) {
    return null;
  }

  const rows = await tx
    .select({
      chunkIndex: documentChunks.chunkIndex,
      pageNumber: documentChunks.pageNumber,
      sectionPath: documentChunks.sectionPath,
      opening: sql<string>`left(${documentChunks.content}, ${OPENING_CHARS})`,
      closing: sql<string>`right(${documentChunks.content}, ${MAX_OVERLAP_CHARS})`,
    })
    .from(documentChunks)
    .where(
      and(
        eq(documentChunks.versionId, versionId),
        eq(documentChunks.userId, userId)
      )
    )
    .orderBy(asc(documentChunks.chunkIndex));

  return {
    documentId,
    versionId,
    versionNumber: version.versionNumber,
    title: version.title,
    fileExtension: path.extname(version.storagePath).toLowerCase(),
    focus,
    pages: toPages(rows, version.title),
  };
}

/** Readable text of passages `from` to `from + limit - 1` of one version. */
export async function loadDocumentText(
  tx: TenantDb,
  params: {
    userId: string;
    documentId: string;
    versionId: string;
    from: number;
    limit?: number;
  }
): Promise<DocumentTextSegment[]> {
  const { userId, documentId, versionId, from } = params;
  const end = from + (params.limit ?? DOCUMENT_TEXT_WINDOW);
  const rows = await tx
    .select({
      id: documentChunks.id,
      chunkIndex: documentChunks.chunkIndex,
      pageNumber: documentChunks.pageNumber,
      sectionPath: documentChunks.sectionPath,
      chunkType: documentChunks.chunkType,
      content: documentChunks.content,
      title: documents.title,
    })
    .from(documentChunks)
    .innerJoin(documents, eq(documents.id, documentChunks.documentId))
    .where(
      and(
        eq(documentChunks.versionId, versionId),
        eq(documentChunks.documentId, documentId),
        eq(documentChunks.userId, userId),
        gte(documentChunks.chunkIndex, from - LOOK_BACK),
        // One more than shown, to know whether the last passage carries on.
        lt(documentChunks.chunkIndex, end + 1)
      )
    )
    .orderBy(asc(documentChunks.chunkIndex));

  return toTextSegments(
    rows.map((row) => ({
      ...row,
      chunkType:
        row.chunkType === CHUNK_TYPES.TABLE
          ? CHUNK_TYPES.TABLE
          : CHUNK_TYPES.TEXT,
    })),
    rows[0]?.title ?? ''
  ).filter((segment) => segment.chunkIndex >= from && segment.chunkIndex < end);
}
