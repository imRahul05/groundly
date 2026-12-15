import { CHUNK_TYPES, type ChunkType } from '@groundly/shared';
import type { ParsedPage } from './parser.js';

export interface StructuredChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionPath: string;
  chunkType: ChunkType;
  content: string;
  tokenCount: number;
}

export interface ChunkingResult {
  chunks: StructuredChunk[];
  tableCount: number;
}

interface MarkdownBlock {
  type: 'heading' | 'table' | 'text';
  level?: number;
  text: string;
  isContinuation?: boolean;
}

interface TableHeaderState {
  headerLine: string;
  separatorLine: string;
}

interface TrailingProseState {
  text: string;
  sectionPath: string;
}

const TARGET_TEXT_CHARS = 1400;
const OVERLAP_TEXT_CHARS = 220;
const MAX_TABLE_CHARS = 4000;

function cleanHeadingText(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/\*\*/g, '')
    .trim();
}

export function estimateTokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.trim().length / 4));
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) {
    return false;
  }
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = stripped.split('|').map((c) => c.trim());
  return (
    cells.length >= 2 &&
    cells.every((cell) => /^:?-{2,}:?$/.test(cell))
  );
}

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes('|') && trimmed.split('|').length >= 3;
}

function extractTableHeaderState(tableMarkdown: string): TableHeaderState | null {
  const lines = tableMarkdown
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const headerLine = lines[0];
  const separatorLine = lines[1];
  if (headerLine && separatorLine && isTableSeparatorLine(separatorLine)) {
    return { headerLine, separatorLine };
  }
  return null;
}

function parseMarkdownBlocks(
  markdown: string,
  carriedTableHeader: TableHeaderState | null
): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let textBuffer: string[] = [];

  const flushText = (): void => {
    const joined = textBuffer.join('\n').trim();
    if (joined.length > 0) {
      blocks.push({ type: 'text', text: joined });
    }
    textBuffer = [];
  };

  let i = 0;

  // Skip leading blank lines to inspect whether this page continues a table from the previous page
  while (i < lines.length && (lines[i] ?? '').trim().length === 0) {
    i++;
  }

  if (carriedTableHeader !== null && i < lines.length) {
    const firstLine = lines[i] ?? '';
    const secondLine = lines[i + 1] ?? '';
    if (
      isTableRowLine(firstLine) &&
      !isTableSeparatorLine(firstLine) &&
      !isTableSeparatorLine(secondLine)
    ) {
      const continuationRows: string[] = [];
      while (i < lines.length) {
        const candidate = lines[i] ?? '';
        if (
          candidate.trim().length === 0 ||
          !isTableRowLine(candidate) ||
          isTableSeparatorLine(candidate)
        ) {
          break;
        }
        continuationRows.push(candidate.trim());
        i++;
      }

      if (continuationRows.length > 0) {
        blocks.push({
          type: 'table',
          text: [
            carriedTableHeader.headerLine,
            carriedTableHeader.separatorLine,
            ...continuationRows,
          ].join('\n'),
          isContinuation: true,
        });
      }
    }
  }

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line.trim());

    if (headingMatch) {
      flushText();
      blocks.push({
        type: 'heading',
        level: headingMatch[1]?.length ?? 1,
        text: cleanHeadingText(headingMatch[2] ?? ''),
      });
      i++;
      continue;
    }

    const nextLine = lines[i + 1] ?? '';
    if (isTableRowLine(line) && isTableSeparatorLine(nextLine)) {
      flushText();
      const tableLines: string[] = [line.trim(), nextLine.trim()];
      i += 2;
      while (i < lines.length) {
        const candidate = lines[i] ?? '';
        if (candidate.trim().length === 0 || !isTableRowLine(candidate)) {
          break;
        }
        tableLines.push(candidate.trim());
        i++;
      }
      blocks.push({ type: 'table', text: tableLines.join('\n') });
      continue;
    }

    textBuffer.push(line);
    i++;
  }

  flushText();
  return blocks;
}

function splitLargeTable(
  tableMarkdown: string,
  sectionPath: string
): string[] {
  const lines = tableMarkdown.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= 2) {
    return [`[Section: ${sectionPath}]\n${tableMarkdown}`];
  }

  const headerLine = lines[0] ?? '';
  const separatorLine = lines[1] ?? '';
  const headerBlock = `[Section: ${sectionPath}]\n${headerLine}\n${separatorLine}`;
  const bodyRows = lines.slice(2);

  if (headerBlock.length + bodyRows.join('\n').length + 1 <= MAX_TABLE_CHARS) {
    return [`${headerBlock}\n${bodyRows.join('\n')}`];
  }

  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentLength = headerBlock.length;

  for (const row of bodyRows) {
    const rowLen = row.length + 1;
    if (currentRows.length > 0 && currentLength + rowLen > MAX_TABLE_CHARS) {
      chunks.push(`${headerBlock}\n${currentRows.join('\n')}`);
      currentRows = [row];
      currentLength = headerBlock.length + rowLen;
    } else {
      currentRows.push(row);
      currentLength += rowLen;
    }
  }

  if (currentRows.length > 0) {
    chunks.push(`${headerBlock}\n${currentRows.join('\n')}`);
  }

  return chunks;
}

const SENTENCE_END_RE = /[.!?;:。！？]["')\]”’]*\s+|\n+/g;

/**
 * Best place to cut at or before `limit`: the end of a sentence, else a space,
 * else exactly `limit`. Never cuts in the first half, so pieces stay useful.
 */
function findCutPoint(text: string, limit: number): number {
  if (text.length <= limit) {
    return text.length;
  }
  const window = text.slice(0, limit);
  let cut = 0;
  for (const match of window.matchAll(SENTENCE_END_RE)) {
    cut = match.index + match[0].length;
  }
  if (cut >= limit / 2) {
    return cut;
  }
  const space = window.lastIndexOf(' ');
  return space >= limit / 2 ? space + 1 : limit;
}

/** Tail of `text` to repeat in the next passage, starting on a clean break. */
function takeOverlap(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= OVERLAP_TEXT_CHARS) {
    return trimmed;
  }
  const tail = trimmed.slice(-OVERLAP_TEXT_CHARS);
  const [sentenceEnd] = tail.matchAll(SENTENCE_END_RE);
  const start = sentenceEnd
    ? sentenceEnd.index + sentenceEnd[0].length
    : tail.indexOf(' ') + 1;
  return tail.slice(start).trim();
}

function splitLongText(text: string): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > 0) {
    const cut = findCutPoint(rest, TARGET_TEXT_CHARS);
    const piece = rest.slice(0, cut).trim();
    if (piece.length > 0) {
      pieces.push(piece);
    }
    if (cut >= rest.length) {
      break;
    }
    const overlap = takeOverlap(piece);
    rest = `${overlap}${overlap ? ' ' : ''}${rest.slice(cut).trimStart()}`;
  }
  return pieces;
}

function splitProseBlock(text: string, sectionPath: string): string[] {
  const normalized = text.replace(/\n{3,}/g, '\n\n').trim();
  if (normalized.length === 0) {
    return [];
  }

  const prefix = `[Section: ${sectionPath}]\n`;
  if (normalized.length <= TARGET_TEXT_CHARS) {
    return [`${prefix}${normalized}`];
  }

  const paragraphs = normalized.split(/\n\n+/);
  const rawChunks: string[] = [];
  let current = '';

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;

    if (current.length === 0) {
      current = trimmed;
      continue;
    }

    if (current.length + trimmed.length + 2 <= TARGET_TEXT_CHARS) {
      current = `${current}\n\n${trimmed}`;
    } else {
      rawChunks.push(current);
      const overlap = takeOverlap(current);
      current = overlap.length > 0 ? `${overlap}\n\n${trimmed}` : trimmed;
    }
  }

  if (current.length > 0) {
    rawChunks.push(current);
  }

  // Handle any single giant paragraph without double newlines
  const finalChunks: string[] = [];
  for (const piece of rawChunks) {
    if (piece.length <= TARGET_TEXT_CHARS * 1.6) {
      finalChunks.push(`${prefix}${piece}`);
    } else {
      finalChunks.push(
        ...splitLongText(piece).map((part) => `${prefix}${part}`)
      );
    }
  }

  return finalChunks;
}

/**
 * Table-aware hierarchical Markdown chunker.
 * Preserves active heading hierarchy, exact page numbers, and complete
 * Markdown table headers even when large multi-page tables are split.
 */
export function chunkParsedPages(
  pages: ParsedPage[],
  documentTitle: string
): ChunkingResult {
  const chunks: StructuredChunk[] = [];
  const headingStack: Array<{ level: number; title: string }> = [];
  let tableCount = 0;
  let chunkIndex = 0;
  let activeTableHeader: TableHeaderState | null = null;
  let trailingProse: TrailingProseState | null = null;

  const getSectionPath = (): string => {
    if (headingStack.length === 0) {
      return documentTitle;
    }
    return headingStack.map((h) => h.title).join(' > ');
  };

  for (const page of pages) {
    const blocks = parseMarkdownBlocks(page.markdown, activeTableHeader);
    let isFirstContentBlockOnPage = true;

    for (const block of blocks) {
      if (block.type === 'heading') {
        const level = block.level ?? 1;
        while (
          headingStack.length > 0 &&
          (headingStack[headingStack.length - 1]?.level ?? 0) >= level
        ) {
          headingStack.pop();
        }
        headingStack.push({ level, title: block.text });
        activeTableHeader = null;
        trailingProse = null;
        isFirstContentBlockOnPage = false;
        continue;
      }

      const sectionPath = getSectionPath();

      if (block.type === 'table') {
        if (!block.isContinuation) {
          tableCount++;
        }
        activeTableHeader = extractTableHeaderState(block.text) ?? activeTableHeader;
        trailingProse = null;
        isFirstContentBlockOnPage = false;

        const tableChunks = splitLargeTable(block.text, sectionPath);
        for (const content of tableChunks) {
          chunks.push({
            chunkIndex: chunkIndex++,
            pageNumber: page.pageNumber,
            sectionPath,
            chunkType: CHUNK_TYPES.TABLE,
            content,
            tokenCount: estimateTokenCount(content),
          });
        }
        continue;
      }

      activeTableHeader = null;

      let proseText = block.text;
      if (
        isFirstContentBlockOnPage &&
        trailingProse !== null &&
        trailingProse.sectionPath === sectionPath &&
        trailingProse.text.length > 0
      ) {
        proseText = `${trailingProse.text}\n\n${proseText}`;
      }
      isFirstContentBlockOnPage = false;

      const textChunks = splitProseBlock(proseText, sectionPath);
      for (const content of textChunks) {
        chunks.push({
          chunkIndex: chunkIndex++,
          pageNumber: page.pageNumber,
          sectionPath,
          chunkType: CHUNK_TYPES.TEXT,
          content,
          tokenCount: estimateTokenCount(content),
        });
      }

      const nextOverlap = takeOverlap(block.text);
      trailingProse =
        nextOverlap.length > 0 ? { text: nextOverlap, sectionPath } : null;
    }
  }

  return { chunks, tableCount };
}
