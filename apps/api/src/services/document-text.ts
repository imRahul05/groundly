import path from 'node:path';
import { and, asc, count, eq, gte, lt } from 'drizzle-orm';
import {
  CHUNK_TYPES,
  DOCUMENT_STATUSES,
  DOCUMENT_TEXT_WINDOW,
  type DocumentText,
  type DocumentTextSegment,
} from '@groundly/shared';
import type { TenantDb } from '../db/client.js';
import { documentChunks, documents, documentVersions } from '../db/schema.js';

interface PassageRow {
  id: string;
  chunkIndex: number;
  pageNumber: number;
  sectionPath: string;
  chunkType: DocumentTextSegment['chunkType'];
  content: string;
}

/** Shorter matches are more likely chance than a repeated passage ending. */
const MIN_OVERLAP_CHARS = 12;
const MAX_OVERLAP_CHARS = 300;
/** Passages shown above the one the reader asked for. */
const CONTEXT_BEFORE_FOCUS = 8;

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

/** Turns stored passages, in order, back into readable document text. */
export function toTextSegments(
  rows: readonly PassageRow[]
): DocumentTextSegment[] {
  let previous: { row: PassageRow; body: string } | null = null;
  return rows.map((row) => {
    const body = removeSectionLine(row.content, row.sectionPath);
    const canOverlap =
      previous !== null &&
      previous.row.chunkIndex === row.chunkIndex - 1 &&
      previous.row.sectionPath === row.sectionPath &&
      previous.row.chunkType === CHUNK_TYPES.TEXT &&
      row.chunkType === CHUNK_TYPES.TEXT;
    const repeatedChars =
      canOverlap && previous ? countRepeatedChars(previous.body, body) : 0;
    previous = { row, body };
    return {
      chunkId: row.id,
      chunkIndex: row.chunkIndex,
      pageNumber: row.pageNumber,
      sectionPath: row.sectionPath,
      chunkType: row.chunkType,
      content: body,
      repeatedChars,
    };
  });
}

/**
 * One window of a version's text. Give `chunkId` to open around a cited
 * passage, or `versionId` and `from` to keep reading.
 */
export async function loadDocumentText(
  tx: TenantDb,
  params: {
    userId: string;
    documentId: string;
    versionId?: string;
    chunkId?: string;
    from?: number;
    limit?: number;
  }
): Promise<DocumentText | null> {
  const { userId, documentId, chunkId } = params;
  let versionId = params.versionId;
  let from = params.from ?? 0;

  if (chunkId) {
    const [focus] = await tx
      .select({
        versionId: documentChunks.versionId,
        chunkIndex: documentChunks.chunkIndex,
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
    if (!focus) {
      return null;
    }
    versionId = focus.versionId;
    from = Math.max(0, focus.chunkIndex - CONTEXT_BEFORE_FOCUS);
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

  const inVersion = and(
    eq(documentChunks.versionId, versionId),
    eq(documentChunks.userId, userId)
  );
  const [total] = await tx
    .select({ value: count() })
    .from(documentChunks)
    .where(inVersion);

  // Also read the passage before the window, to know what the first one repeats.
  const rows = await tx
    .select({
      id: documentChunks.id,
      chunkIndex: documentChunks.chunkIndex,
      pageNumber: documentChunks.pageNumber,
      sectionPath: documentChunks.sectionPath,
      chunkType: documentChunks.chunkType,
      content: documentChunks.content,
    })
    .from(documentChunks)
    .where(
      and(
        inVersion,
        gte(documentChunks.chunkIndex, from - 1),
        lt(
          documentChunks.chunkIndex,
          from + (params.limit ?? DOCUMENT_TEXT_WINDOW)
        )
      )
    )
    .orderBy(asc(documentChunks.chunkIndex));

  return {
    documentId,
    versionId,
    versionNumber: version.versionNumber,
    title: version.title,
    fileExtension: path.extname(version.storagePath).toLowerCase(),
    totalSegments: total?.value ?? 0,
    segments: toTextSegments(
      rows.map((row) => ({
        ...row,
        chunkType:
          row.chunkType === CHUNK_TYPES.TABLE
            ? CHUNK_TYPES.TABLE
            : CHUNK_TYPES.TEXT,
      }))
    ).filter((segment) => segment.chunkIndex >= from),
  };
}
