import type {
  DocumentVersionDiff,
  VersionDiffHunk,
  VersionDiffLine,
} from '@groundly/shared';

export interface DiffableChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionPath: string;
  content: string;
}

export interface DiffVersionMeta {
  id: string;
  versionNumber: number;
  pageCount: number;
  createdAt: string;
}

interface PositionedLine {
  text: string;
  norm: string;
  lineNumber: number;
  pageNumber: number;
  sectionPath: string;
}

interface RawOp {
  kind: 'unchanged' | 'added' | 'removed';
  from?: PositionedLine;
  to?: PositionedLine;
}

const CONTEXT_LINES = 2;
const MAX_HUNKS = 80;
const MAX_LINES_PER_VERSION = 2_500;
const MAX_DP_CELLS = 1_500_000;
const MODIFIED_SIMILARITY_FLOOR = 0.35;

function normalizeForCompare(line: string): string {
  return line.replace(/\s+/g, ' ').trim();
}

/**
 * Converts ordered chunks into clean, deduplicated lines while stripping
 * synthetic `[Section: ...]` prefixes and adjacent-chunk overlap lines.
 */
export function extractDiffLines(chunks: DiffableChunk[]): PositionedLine[] {
  const lines: PositionedLine[] = [];
  let lineNumber = 1;

  for (const chunk of chunks) {
    const rawLines = chunk.content.replace(/\r\n/g, '\n').split('\n');
    const cleaned: string[] = [];

    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (/^\[Section:[^\]]*\]$/i.test(trimmed)) continue;
      cleaned.push(trimmed);
    }

    // Deduplicate overlap at the start of this chunk against the tail of the previous chunk
    let overlapSkip = 0;
    const maxOverlap = Math.min(4, cleaned.length, lines.length);
    for (let k = maxOverlap; k >= 1; k--) {
      let matches = true;
      for (let j = 0; j < k; j++) {
        const prev = lines[lines.length - k + j];
        const curr = cleaned[j];
        if (!prev || curr === undefined || prev.norm !== normalizeForCompare(curr)) {
          matches = false;
          break;
        }
      }
      if (matches) {
        overlapSkip = k;
        break;
      }
    }

    for (let i = overlapSkip; i < cleaned.length; i++) {
      const text = cleaned[i];
      if (!text) continue;
      lines.push({
        text,
        norm: normalizeForCompare(text),
        lineNumber,
        pageNumber: chunk.pageNumber,
        sectionPath: chunk.sectionPath,
      });
      lineNumber += 1;
      if (lines.length >= MAX_LINES_PER_VERSION) {
        return lines;
      }
    }
  }

  return lines;
}

function wordSimilarity(a: string, b: string): number {
  const tokensA = new Set(a.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const tokensB = new Set(b.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  if (tokensA.size === 0 || tokensB.size === 0) {
    return 0;
  }
  let overlap = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) overlap += 1;
  }
  const union = tokensA.size + tokensB.size - overlap;
  return union > 0 ? overlap / union : 0;
}

/**
 * Exact LCS diff when `a.length * b.length <= MAX_DP_CELLS`, otherwise a
 * greedy lookahead matcher so very large documents stay fast and bounded.
 */
function diffPositionedLines(
  fromLines: PositionedLine[],
  toLines: PositionedLine[]
): RawOp[] {
  // Trim common prefix & suffix first to shrink the DP matrix dramatically
  let prefix = 0;
  while (
    prefix < fromLines.length &&
    prefix < toLines.length &&
    fromLines[prefix]?.norm === toLines[prefix]?.norm
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < fromLines.length - prefix &&
    suffix < toLines.length - prefix &&
    fromLines[fromLines.length - 1 - suffix]?.norm ===
      toLines[toLines.length - 1 - suffix]?.norm
  ) {
    suffix += 1;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ kind: 'unchanged', from: fromLines[i], to: toLines[i] });
  }

  const midFrom = fromLines.slice(prefix, fromLines.length - suffix);
  const midTo = toLines.slice(prefix, toLines.length - suffix);

  if (midFrom.length === 0) {
    for (const line of midTo) ops.push({ kind: 'added', to: line });
  } else if (midTo.length === 0) {
    for (const line of midFrom) ops.push({ kind: 'removed', from: line });
  } else if (midFrom.length * midTo.length <= MAX_DP_CELLS) {
    const m = midFrom.length;
    const n = midTo.length;
    const width = n + 1;
    const dp = new Uint32Array((m + 1) * width);

    for (let i = m - 1; i >= 0; i--) {
      const fromNorm = midFrom[i]?.norm;
      for (let j = n - 1; j >= 0; j--) {
        if (fromNorm === midTo[j]?.norm) {
          dp[i * width + j] = (dp[(i + 1) * width + (j + 1)] ?? 0) + 1;
        } else {
          const down = dp[(i + 1) * width + j] ?? 0;
          const right = dp[i * width + (j + 1)] ?? 0;
          dp[i * width + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midFrom[i]?.norm === midTo[j]?.norm) {
        ops.push({ kind: 'unchanged', from: midFrom[i], to: midTo[j] });
        i += 1;
        j += 1;
      } else if ((dp[(i + 1) * width + j] ?? 0) >= (dp[i * width + (j + 1)] ?? 0)) {
        ops.push({ kind: 'removed', from: midFrom[i] });
        i += 1;
      } else {
        ops.push({ kind: 'added', to: midTo[j] });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ kind: 'removed', from: midFrom[i] });
      i += 1;
    }
    while (j < n) {
      ops.push({ kind: 'added', to: midTo[j] });
      j += 1;
    }
  } else {
    // Bounded lookahead fallback for huge documents
    const LOOKAHEAD = 32;
    let i = 0;
    let j = 0;
    while (i < midFrom.length && j < midTo.length) {
      if (midFrom[i]?.norm === midTo[j]?.norm) {
        ops.push({ kind: 'unchanged', from: midFrom[i], to: midTo[j] });
        i += 1;
        j += 1;
        continue;
      }
      let bestOffsetFrom = -1;
      for (let k = 1; k <= LOOKAHEAD && i + k < midFrom.length; k++) {
        if (midFrom[i + k]?.norm === midTo[j]?.norm) {
          bestOffsetFrom = k;
          break;
        }
      }
      let bestOffsetTo = -1;
      for (let k = 1; k <= LOOKAHEAD && j + k < midTo.length; k++) {
        if (midFrom[i]?.norm === midTo[j + k]?.norm) {
          bestOffsetTo = k;
          break;
        }
      }
      if (
        bestOffsetFrom !== -1 &&
        (bestOffsetTo === -1 || bestOffsetFrom <= bestOffsetTo)
      ) {
        for (let k = 0; k < bestOffsetFrom; k++) {
          ops.push({ kind: 'removed', from: midFrom[i + k] });
        }
        i += bestOffsetFrom;
      } else if (bestOffsetTo !== -1) {
        for (let k = 0; k < bestOffsetTo; k++) {
          ops.push({ kind: 'added', to: midTo[j + k] });
        }
        j += bestOffsetTo;
      } else {
        ops.push({ kind: 'removed', from: midFrom[i] });
        ops.push({ kind: 'added', to: midTo[j] });
        i += 1;
        j += 1;
      }
    }
    while (i < midFrom.length) {
      ops.push({ kind: 'removed', from: midFrom[i] });
      i += 1;
    }
    while (j < midTo.length) {
      ops.push({ kind: 'added', to: midTo[j] });
      j += 1;
    }
  }

  for (let i = 0; i < suffix; i++) {
    const fi = fromLines.length - suffix + i;
    const ti = toLines.length - suffix + i;
    ops.push({ kind: 'unchanged', from: fromLines[fi], to: toLines[ti] });
  }

  return ops;
}

interface EnhancedOp {
  line: VersionDiffLine;
  sectionPath: string;
  fromPage: number | null;
  toPage: number | null;
}

/**
 * Pairs adjacent removed + added runs into `modified` lines when their
 * lexical similarity is high enough, keeping true additions/removals separate.
 */
function collapseModifications(rawOps: RawOp[]): EnhancedOp[] {
  const out: EnhancedOp[] = [];
  let i = 0;

  while (i < rawOps.length) {
    const current = rawOps[i];
    if (!current) break;

    if (current.kind === 'unchanged') {
      const ref = current.to ?? current.from;
      out.push({
        line: {
          kind: 'unchanged',
          text: ref?.text ?? '',
          fromLine: current.from?.lineNumber ?? null,
          toLine: current.to?.lineNumber ?? null,
        },
        sectionPath: ref?.sectionPath ?? 'Document',
        fromPage: current.from?.pageNumber ?? null,
        toPage: current.to?.pageNumber ?? null,
      });
      i += 1;
      continue;
    }

    const removed: PositionedLine[] = [];
    const added: PositionedLine[] = [];
    while (i < rawOps.length && rawOps[i]?.kind !== 'unchanged') {
      const op = rawOps[i];
      if (op?.kind === 'removed' && op.from) removed.push(op.from);
      if (op?.kind === 'added' && op.to) added.push(op.to);
      i += 1;
    }

    const pairCount = Math.min(removed.length, added.length);
    for (let p = 0; p < pairCount; p++) {
      const oldLine = removed[p];
      const newLine = added[p];
      if (!oldLine || !newLine) continue;

      if (wordSimilarity(oldLine.norm, newLine.norm) >= MODIFIED_SIMILARITY_FLOOR) {
        out.push({
          line: {
            kind: 'modified',
            previousText: oldLine.text,
            text: newLine.text,
            fromLine: oldLine.lineNumber,
            toLine: newLine.lineNumber,
          },
          sectionPath: newLine.sectionPath || oldLine.sectionPath,
          fromPage: oldLine.pageNumber,
          toPage: newLine.pageNumber,
        });
      } else {
        out.push({
          line: {
            kind: 'removed',
            text: oldLine.text,
            fromLine: oldLine.lineNumber,
            toLine: null,
          },
          sectionPath: oldLine.sectionPath,
          fromPage: oldLine.pageNumber,
          toPage: null,
        });
        out.push({
          line: {
            kind: 'added',
            text: newLine.text,
            fromLine: null,
            toLine: newLine.lineNumber,
          },
          sectionPath: newLine.sectionPath,
          fromPage: null,
          toPage: newLine.pageNumber,
        });
      }
    }

    for (let r = pairCount; r < removed.length; r++) {
      const oldLine = removed[r];
      if (!oldLine) continue;
      out.push({
        line: {
          kind: 'removed',
          text: oldLine.text,
          fromLine: oldLine.lineNumber,
          toLine: null,
        },
        sectionPath: oldLine.sectionPath,
        fromPage: oldLine.pageNumber,
        toPage: null,
      });
    }

    for (let a = pairCount; a < added.length; a++) {
      const newLine = added[a];
      if (!newLine) continue;
      out.push({
        line: {
          kind: 'added',
          text: newLine.text,
          fromLine: null,
          toLine: newLine.lineNumber,
        },
        sectionPath: newLine.sectionPath,
        fromPage: null,
        toPage: newLine.pageNumber,
      });
    }
  }

  return out;
}

export function computeVersionDiff(params: {
  documentId: string;
  documentTitle: string;
  fromVersion: DiffVersionMeta;
  toVersion: DiffVersionMeta;
  fromChunks: DiffableChunk[];
  toChunks: DiffableChunk[];
}): DocumentVersionDiff {
  const fromLines = extractDiffLines(params.fromChunks);
  const toLines = extractDiffLines(params.toChunks);
  const rawOps = diffPositionedLines(fromLines, toLines);
  const enhanced = collapseModifications(rawOps);

  let addedLines = 0;
  let removedLines = 0;
  let modifiedLines = 0;
  let unchangedLines = 0;

  const changedIndices: number[] = [];
  enhanced.forEach((entry, idx) => {
    switch (entry.line.kind) {
      case 'added':
        addedLines += 1;
        changedIndices.push(idx);
        break;
      case 'removed':
        removedLines += 1;
        changedIndices.push(idx);
        break;
      case 'modified':
        modifiedLines += 1;
        changedIndices.push(idx);
        break;
      case 'unchanged':
        unchangedLines += 1;
        break;
    }
  });

  // Group changed indices into overlapping context windows (hunks)
  const hunks: VersionDiffHunk[] = [];
  let truncated =
    fromLines.length >= MAX_LINES_PER_VERSION ||
    toLines.length >= MAX_LINES_PER_VERSION;

  let cIdx = 0;
  while (cIdx < changedIndices.length) {
    if (hunks.length >= MAX_HUNKS) {
      truncated = true;
      break;
    }

    const firstChange = changedIndices[cIdx] ?? 0;
    const start = Math.max(0, firstChange - CONTEXT_LINES);
    let end = Math.min(enhanced.length - 1, firstChange + CONTEXT_LINES);

    while (cIdx + 1 < changedIndices.length) {
      const nextChange = changedIndices[cIdx + 1] ?? 0;
      if (nextChange - CONTEXT_LINES <= end + 1) {
        cIdx += 1;
        end = Math.min(enhanced.length - 1, nextChange + CONTEXT_LINES);
      } else {
        break;
      }
    }

    const slice = enhanced.slice(start, end + 1);
    const firstChangedInHunk =
      slice.find((entry) => entry.line.kind !== 'unchanged') ?? slice[0];

    hunks.push({
      sectionPath: firstChangedInHunk?.sectionPath ?? 'Document',
      fromPage:
        slice.find((entry) => entry.fromPage !== null)?.fromPage ?? null,
      toPage: slice.find((entry) => entry.toPage !== null)?.toPage ?? null,
      lines: slice.map((entry) => entry.line),
    });

    cIdx += 1;
  }

  return {
    documentId: params.documentId,
    documentTitle: params.documentTitle,
    fromVersion: params.fromVersion,
    toVersion: params.toVersion,
    summary: {
      addedLines,
      removedLines,
      modifiedLines,
      unchangedLines,
      totalChanges: addedLines + removedLines + modifiedLines,
    },
    truncated,
    hunks,
  };
}
