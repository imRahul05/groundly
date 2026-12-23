import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantDb } from '../db/client.js';
import { fitsWholeContext } from './tenant-meta.js';
import {
  buildScopedDocumentFilterSql,
  buildVersionFilterSql,
  hasExplicitVersionScope,
} from './version-scope.js';

export interface SearchOutline {
  text: string;
  /** True when the whole scope is sent to the model in full, so no planning is needed. */
  isSmall: boolean;
}

export interface OutlineDocument {
  title: string;
  /** Full section paths ("Outer > Inner > Leaf") in document order. */
  sections: string[];
}

const DEFAULT_OUTLINE_MAX_CHARS = 2_600;
const MAX_NAME_CHARS = 70;
const PATH_SEPARATOR_RE = /\s*>\s*/;
const SEPARATOR = '; ';

const outlineRowSchema = z.object({
  title: z.string(),
  version_number: z.coerce.number().optional(),
  sections: z.array(z.string()),
  chunk_count: z.coerce.number(),
  token_count: z.coerce.number(),
});

function cleanName(raw: string): string {
  return raw
    .replace(/\*+|`+|(?<!\w)_+|_+(?!\w)/g, '')
    .replace(/^#+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_CHARS)
    .trim();
}

// Numbering and codes cost tokens and tell the planner nothing about the topic.
const LEADING_CODE_RE =
  /^(?:section\s+[a-z0-9.]{1,6}[.:)]\s+|\(\w{1,4}\)\s+|[a-z]\.\d+(?:\.\d+)*[.)]?\s+|\d+(?:\.\d+)+[.)]?\s+|\d+[.)]\s+|[A-Z]\.\s+)/i;
const TRAILING_CODE_RE = /\s*\([a-z]+[-_ ]?\d+[a-z0-9]*\)$/i;
const ONLY_NUMBER_RE = /^[\d.\s]*$/;

function stripCodes(name: string): string {
  const stripped = name
    .replace(LEADING_CODE_RE, '')
    .replace(TRAILING_CODE_RE, '')
    .trim();
  return ONLY_NUMBER_RE.test(stripped) ? name : stripped;
}

interface OutlineName {
  name: string;
  depth: number;
  order: number;
}

function collectNames(doc: OutlineDocument, title: string): OutlineName[] {
  const byKey = new Map<string, OutlineName>();
  for (const path of doc.sections) {
    const parts = path.split(PATH_SEPARATOR_RE);
    const name = stripCodes(cleanName(parts[parts.length - 1] ?? ''));
    const key = name.toLowerCase();
    if (name === '' || key === title.toLowerCase()) {
      continue;
    }
    const existing = byKey.get(key);
    if (existing) {
      existing.depth = Math.min(existing.depth, parts.length);
    } else {
      byKey.set(key, { name, depth: parts.length, order: byKey.size });
    }
  }
  return [...byKey.values()];
}

function fullLength(title: string, names: OutlineName[]): number {
  return (
    title.length +
    2 +
    names.reduce((sum, n) => sum + n.name.length + SEPARATOR.length, 0)
  );
}

function renderLine(title: string, names: OutlineName[], budget: number): string {
  // Outer headings first, so a long document still shows its overall shape.
  const byDepth = [...names].sort((a, b) => a.depth - b.depth || a.order - b.order);
  let used = title.length + 2;
  const kept: OutlineName[] = [];
  for (const entry of byDepth) {
    const cost = entry.name.length + SEPARATOR.length;
    if (used + cost > budget) {
      continue;
    }
    kept.push(entry);
    used += cost;
  }
  kept.sort((a, b) => a.order - b.order);
  return kept.length > 0
    ? `${title}: ${kept.map((n) => n.name).join(SEPARATOR)}`
    : title;
}

export function formatSearchOutline(
  documents: OutlineDocument[],
  maxChars: number = DEFAULT_OUTLINE_MAX_CHARS
): string {
  const prepared = documents.map((doc) => {
    const title = cleanName(doc.title) || 'Untitled';
    return { title, names: collectNames(doc, title) };
  });

  // Water-filling: small documents take what they need, and what they leave
  // unused is shared among the larger ones.
  const sized = prepared
    .map((doc, index) => ({
      ...doc,
      index,
      need: fullLength(doc.title, doc.names),
    }))
    .sort((a, b) => a.need - b.need);
  const budgets = new Map<number, number>();
  let remaining = maxChars - prepared.length; // one newline per document
  sized.forEach((doc, position) => {
    const share = Math.floor(remaining / (sized.length - position));
    const granted = Math.min(doc.need, Math.max(share, 0));
    budgets.set(doc.index, granted);
    remaining -= granted;
  });

  return prepared
    .map((doc, index) =>
      renderLine(doc.title, doc.names, budgets.get(index) ?? 0)
    )
    .join('\n');
}

export async function loadSearchOutline(params: {
  userId: string;
  documentIds?: string[];
  versionIds?: string[];
}): Promise<SearchOutline> {
  const { userId, documentIds, versionIds } = params;
  const isVersionScoped = hasExplicitVersionScope(versionIds);
  const versionClause = buildVersionFilterSql(versionIds);
  const docFilterClause = buildScopedDocumentFilterSql(
    documentIds,
    versionIds,
    'c.document_id'
  );

  const rows = await withTenantDb(userId, async (tx) => {
    const result = await tx.execute(sql`
      SELECT
        d.title,
        s.version_number,
        coalesce(
          jsonb_agg(s.section_path ORDER BY s.first_index)
            FILTER (WHERE s.section_path <> ''),
          '[]'::jsonb
        ) AS sections,
        sum(s.chunk_count)::int AS chunk_count,
        coalesce(sum(s.token_count), 0)::int AS token_count
      FROM (
        SELECT
          c.document_id,
          dv.version_number,
          c.section_path,
          min(c.chunk_index) AS first_index,
          count(*) AS chunk_count,
          sum(c.token_count) AS token_count
        FROM document_chunks c
        INNER JOIN document_versions dv ON dv.id = c.version_id
        WHERE c.user_id = ${userId}::uuid
          AND dv.user_id = ${userId}::uuid
          AND ${versionClause}
          AND dv.status = 'ready'
          ${docFilterClause}
        GROUP BY c.document_id, dv.version_number, c.section_path
      ) s
      INNER JOIN documents d ON d.id = s.document_id
      WHERE d.user_id = ${userId}::uuid
      GROUP BY d.id, d.title, d.created_at, s.version_number
      ORDER BY d.created_at, d.id, s.version_number
    `);
    return z.array(outlineRowSchema).parse(result.rows);
  });

  const totalChunks = rows.reduce((sum, row) => sum + row.chunk_count, 0);
  const totalTokens = rows.reduce((sum, row) => sum + row.token_count, 0);
  const isSmall = fitsWholeContext({ scopedChunks: totalChunks, scopedTokens: totalTokens });
  if (isSmall) {
    return { text: '', isSmall: true };
  }

  return {
    text: formatSearchOutline(
      rows.map((row) => ({
        title:
          isVersionScoped && row.version_number !== undefined
            ? `${row.title} (v${row.version_number})`
            : row.title,
        sections: row.sections,
      }))
    ),
    isSmall: false,
  };
}
