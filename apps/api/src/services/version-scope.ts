import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DocumentVersionDiff, ScopedVersionRef } from '@groundly/shared';
import type { TenantDb } from '../db/client.js';
import { documentChunks, documents, documentVersions } from '../db/schema.js';
import { computeVersionDiff } from './version-diff.js';

const VERSION_COMPARISON_RE =
  /\b(diff|differ(?:ence|ences)?|chang(?:e|ed|es|ing)|compar(?:e|ing|ison)|versus|vs\.?|added|removed|deleted|modified|updated|revised|what(?:'s| is) new|between\s+v?\d+)\b/i;

const DEFAULT_DIFF_OVERVIEW_MAX_CHARS = 4_500;
const MAX_DIFF_OVERVIEW_HUNKS = 24;
const MAX_LINES_PER_HUNK_IN_OVERVIEW = 6;
const MAX_LINE_CHARS_IN_OVERVIEW = 180;

/** Deduplicates and trims version IDs while preserving caller order. */
export function normalizeVersionIds(versionIds?: string[]): string[] {
  if (!versionIds || versionIds.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of versionIds) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }
  return normalized;
}

/** True when the turn is explicitly pinned to one or more document versions. */
export function hasExplicitVersionScope(versionIds?: string[]): boolean {
  return normalizeVersionIds(versionIds).length > 0;
}

/**
 * Single source of truth for the SQL predicate filtering `document_versions`.
 *
 * - Default chat (`versionIds` empty): strictly `dv.is_active = true` so
 *   archived versions can never leak into normal Q&A.
 * - Explicit version scope: `dv.id = ANY(ARRAY[...::uuid])`, relying on the
 *   caller's `dv.status = 'ready'` check and tenant RLS.
 */
export function buildVersionFilterSql(versionIds?: string[]): SQL {
  const normalized = normalizeVersionIds(versionIds);
  if (normalized.length === 0) {
    return sql`dv.is_active = true`;
  }
  return sql`dv.id = ANY(ARRAY[${sql.join(
    normalized.map((id) => sql`${id}::uuid`),
    sql`, `
  )}])`;
}

/**
 * Builds the optional `AND <col> = ANY(...)` document filter.
 * When explicit `versionIds` are provided, they already pin exact document
 * versions, so document-level filtering is skipped.
 */
export function buildScopedDocumentFilterSql(
  documentIds: string[] | undefined,
  versionIds: string[] | undefined,
  column: 'c.document_id' | 'dv.document_id' = 'c.document_id'
): SQL {
  if (hasExplicitVersionScope(versionIds)) {
    return sql``;
  }
  if (!documentIds || documentIds.length === 0) {
    return sql``;
  }
  const colSql =
    column === 'dv.document_id' ? sql`dv.document_id` : sql`c.document_id`;
  return sql`AND ${colSql} = ANY(ARRAY[${sql.join(
    documentIds.map((id) => sql`${id}::uuid`),
    sql`, `
  )}])`;
}

/**
 * Bucket key for retrieval diversity & budget sizing.
 * When comparing multiple versions (potentially of the same document), bucket
 * by `versionId` so one version cannot crowd out another.
 */
export function resolveScopeBucketKey(
  item: { documentId: string; versionId?: string },
  groupByVersion: boolean
): string {
  return groupByVersion && item.versionId ? item.versionId : item.documentId;
}

/** Heuristic for when a deterministic diff map helps answer a multi-version query. */
export function isVersionComparisonQuery(query: string): boolean {
  return VERSION_COMPARISON_RE.test(query);
}

/**
 * Loads resolved, ready version references for the pinned `versionIds` inside
 * an already-open tenant transaction (ordered newest version first).
 */
export async function loadScopedVersionRefs(
  tx: TenantDb,
  userId: string,
  versionIds: string[],
  limit = 50
): Promise<ScopedVersionRef[]> {
  const normalized = normalizeVersionIds(versionIds);
  if (normalized.length === 0) {
    return [];
  }

  const rows = await tx
    .select({
      versionId: documentVersions.id,
      documentId: documents.id,
      documentTitle: documents.title,
      versionNumber: documentVersions.versionNumber,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(
      and(
        eq(documents.userId, userId),
        eq(documentVersions.userId, userId),
        eq(documentVersions.status, 'ready'),
        inArray(documentVersions.id, normalized)
      )
    )
    .orderBy(desc(documentVersions.versionNumber))
    .limit(limit);

  return rows;
}

function truncateLine(text: string, maxChars = MAX_LINE_CHARS_IN_OVERVIEW): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars - 1)}…`;
}

/**
 * Formats a deterministic `DocumentVersionDiff` into a compact, bounded text
 * block suitable for augmenting large-document comparison prompts.
 */
export function formatVersionDiffOverview(
  diff: DocumentVersionDiff,
  maxChars: number = DEFAULT_DIFF_OVERVIEW_MAX_CHARS
): string {
  const { summary, fromVersion, toVersion } = diff;
  const header = [
    `[Deterministic Version Diff Overview: "${diff.documentTitle}" v${fromVersion.versionNumber} -> v${toVersion.versionNumber}]`,
    `Summary: +${summary.addedLines} added, -${summary.removedLines} removed, ~${summary.modifiedLines} modified, ${summary.unchangedLines} unchanged across ${diff.hunks.length} section(s).`,
  ];

  if (diff.hunks.length === 0) {
    return `${header.join('\n')}\nNo textual differences detected between v${fromVersion.versionNumber} and v${toVersion.versionNumber}.`;
  }

  const lines: string[] = [...header];
  let usedChars = lines.join('\n').length;
  let renderedHunks = 0;

  for (const hunk of diff.hunks.slice(0, MAX_DIFF_OVERVIEW_HUNKS)) {
    const sectionLabel = hunk.sectionPath || 'Document';
    const page = hunk.toPage ?? hunk.fromPage;
    const pageLabel = page !== null ? ` (p.${page})` : '';
    const hunkHeader = `• ${sectionLabel}${pageLabel}:`;
    const changedLines = hunk.lines
      .filter((line) => line.kind !== 'unchanged')
      .slice(0, MAX_LINES_PER_HUNK_IN_OVERVIEW);

    const formattedChanges: string[] = [];
    for (const line of changedLines) {
      if (line.kind === 'added') {
        formattedChanges.push(`  + [v${toVersion.versionNumber}] ${truncateLine(line.text)}`);
      } else if (line.kind === 'removed') {
        formattedChanges.push(`  - [v${fromVersion.versionNumber}] ${truncateLine(line.text)}`);
      } else if (line.kind === 'modified') {
        formattedChanges.push(
          `  ~ [v${fromVersion.versionNumber}] ${truncateLine(line.previousText ?? '')} => [v${toVersion.versionNumber}] ${truncateLine(line.text)}`
        );
      }
    }

    const block = [hunkHeader, ...formattedChanges].join('\n');
    if (usedChars + block.length + 1 > maxChars) {
      const remaining = diff.hunks.length - renderedHunks;
      lines.push(`(${remaining} more changed section(s) omitted for length.)`);
      break;
    }
    lines.push(block);
    usedChars += block.length + 1;
    renderedHunks += 1;
  }

  return lines.join('\n');
}

/**
 * When exactly 2 ready versions of the *same* document are pinned, computes a
 * compact deterministic diff overview so broad comparison questions on large
 * documents don't miss changes outside the top-K vector hits.
 *
 * Returns `null` if the versions are from different documents or not ready.
 */
export async function loadVersionDiffOverview(
  tx: TenantDb,
  userId: string,
  versionIds: string[],
  maxChars: number = DEFAULT_DIFF_OVERVIEW_MAX_CHARS
): Promise<string | null> {
  const normalized = normalizeVersionIds(versionIds);
  if (normalized.length !== 2) {
    return null;
  }

  const versionRows = await tx
    .select({
      id: documentVersions.id,
      documentId: documentVersions.documentId,
      documentTitle: documents.title,
      versionNumber: documentVersions.versionNumber,
      pageCount: documentVersions.pageCount,
      createdAt: documentVersions.createdAt,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(
      and(
        eq(documentVersions.userId, userId),
        eq(documents.userId, userId),
        eq(documentVersions.status, 'ready'),
        inArray(documentVersions.id, normalized)
      )
    )
    .orderBy(asc(documentVersions.versionNumber));

  const [older, newer] = versionRows;
  if (!older || !newer || older.documentId !== newer.documentId) {
    return null;
  }

  const chunkRows = await tx
    .select({
      versionId: documentChunks.versionId,
      chunkIndex: documentChunks.chunkIndex,
      pageNumber: documentChunks.pageNumber,
      sectionPath: documentChunks.sectionPath,
      content: documentChunks.content,
    })
    .from(documentChunks)
    .where(
      and(
        eq(documentChunks.userId, userId),
        inArray(documentChunks.versionId, [older.id, newer.id])
      )
    )
    .orderBy(asc(documentChunks.chunkIndex));

  const fromChunks = chunkRows.filter((row) => row.versionId === older.id);
  const toChunks = chunkRows.filter((row) => row.versionId === newer.id);

  const diff = computeVersionDiff({
    documentId: older.documentId,
    documentTitle: older.documentTitle,
    fromVersion: {
      id: older.id,
      versionNumber: older.versionNumber,
      pageCount: older.pageCount,
      createdAt: older.createdAt.toISOString(),
    },
    toVersion: {
      id: newer.id,
      versionNumber: newer.versionNumber,
      pageCount: newer.pageCount,
      createdAt: newer.createdAt.toISOString(),
    },
    fromChunks,
    toChunks,
  });

  return formatVersionDiffOverview(diff, maxChars);
}
