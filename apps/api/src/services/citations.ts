import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CitationItem } from '@groundly/shared';
import type { TenantDb } from '../db/client.js';
import { documentChunks, messages } from '../db/schema.js';

const EXCERPT_CHARS = 260;

export function buildExcerpt(content: string): string {
  return content.length > EXCERPT_CHARS
    ? `${content.slice(0, EXCERPT_CHARS).trim()}…`
    : content;
}

/**
 * Saved messages keep only a pointer to each passage. The text itself lives
 * in `document_chunks`, so deleting a document removes it everywhere.
 */
export function toStoredCitations(citations: CitationItem[]): CitationItem[] {
  return citations.map((c) => ({ ...c, excerpt: '', content: '' }));
}

/**
 * Fills passage text back in from the live chunks. A passage whose document
 * or version was deleted stays empty, even in older messages that still hold
 * a copy of the text.
 */
export async function hydrateCitations(
  tx: TenantDb,
  userId: string,
  citationLists: CitationItem[][]
): Promise<CitationItem[][]> {
  const chunkIds = [
    ...new Set(citationLists.flatMap((list) => list.map((c) => c.chunkId))),
  ];
  if (chunkIds.length === 0) {
    return citationLists;
  }

  const rows = await tx
    .select({ id: documentChunks.id, content: documentChunks.content })
    .from(documentChunks)
    .where(
      and(
        eq(documentChunks.userId, userId),
        inArray(documentChunks.id, chunkIds)
      )
    );
  const contentById = new Map(rows.map((row) => [row.id, row.content]));

  return citationLists.map((list) =>
    list.map((citation) => {
      const content = contentById.get(citation.chunkId) ?? '';
      return { ...citation, content, excerpt: buildExcerpt(content) };
    })
  );
}

/**
 * Chat history sends only each passage's excerpt. A long conversation would
 * otherwise carry the full text of every passage it ever cited; the web app
 * reads one when a passage is opened (`GET /api/documents/:id/chunks/:chunkId`).
 * A deleted passage still has an empty excerpt, which tells the two apart.
 */
export function toHistoryCitations(citations: CitationItem[]): CitationItem[] {
  return citations.map((citation) => ({ ...citation, content: '' }));
}

/**
 * Blanks passage text that older messages copied inline and whose chunk no
 * longer exists. Runs in the same transaction as a delete.
 */
export async function scrubOrphanedCitations(
  tx: TenantDb,
  userId: string
): Promise<void> {
  await tx.execute(sql`
    UPDATE ${messages} AS m
    SET citations = (
      SELECT jsonb_agg(
        CASE
          WHEN EXISTS (
            SELECT 1 FROM ${documentChunks} AS dc
            WHERE dc.id::text = item->>'chunkId' AND dc.user_id = ${userId}::uuid
          ) THEN item
          ELSE item || '{"content": "", "excerpt": ""}'::jsonb
        END
        ORDER BY position
      )
      FROM jsonb_array_elements(m.citations) WITH ORDINALITY AS e(item, position)
    )
    WHERE m.user_id = ${userId}::uuid
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(m.citations) AS e(item)
        WHERE item->>'content' <> ''
          AND NOT EXISTS (
            SELECT 1 FROM ${documentChunks} AS dc
            WHERE dc.id::text = item->>'chunkId' AND dc.user_id = ${userId}::uuid
          )
      )
  `);
}
