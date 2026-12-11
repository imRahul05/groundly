import fs from 'node:fs';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import LlamaCloud from '@llamaindex/llama-cloud';
import { KEY_PROVIDERS } from '@verilens/shared';
import {
  resolveProviderKey,
  type SessionKeyOverrides,
} from './vault.js';
import { withTempFile } from './storage.js';

export interface ParsedPage {
  pageNumber: number;
  markdown: string;
}

export interface ParsedDocumentResult {
  pages: ParsedPage[];
  parserUsed: 'llamaparse' | 'unpdf-local' | 'mammoth-local' | 'text-native' | 'csv-table';
  pageCount: number;
  detectedMimeType: string;
}

const ALLOWED_BINARY_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/zip', // DOCX containers often sniff as zip
]);

export async function validateUploadedFile(
  buffer: Buffer,
  originalFilename: string
): Promise<{ ext: string; mimeType: string }> {
  const ext = path.extname(originalFilename).toLowerCase();
  const detected = await fileTypeFromBuffer(buffer);

  if (ext === '.pdf') {
    if (!detected || detected.mime !== 'application/pdf') {
      throw new Error(
        'File signature mismatch: uploaded file does not have valid PDF magic bytes.'
      );
    }
    return { ext, mimeType: 'application/pdf' };
  }

  if (ext === '.docx') {
    if (!detected || !ALLOWED_BINARY_MIMES.has(detected.mime)) {
      throw new Error(
        'File signature mismatch: uploaded file is not a valid DOCX archive.'
      );
    }
    return {
      ext,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  if (ext === '.md' || ext === '.txt' || ext === '.csv') {
    // Reject binary payloads masquerading as plain text
    if (detected && !detected.mime.startsWith('text/')) {
      throw new Error(
        `Rejected binary content (${detected.mime}) disguised as ${ext}.`
      );
    }
    if (buffer.toString('utf8').trim().length === 0) {
      throw new Error(
        'Uploaded file is empty or contains only whitespace.'
      );
    }
    const mimeMap: Record<string, string> = {
      '.md': 'text/markdown',
      '.txt': 'text/plain',
      '.csv': 'text/csv',
    };
    return { ext, mimeType: mimeMap[ext] ?? 'text/plain' };
  }

  throw new Error(
    `Unsupported file format "${ext || 'unknown'}". Allowed formats: PDF, DOCX, MD, TXT, CSV.`
  );
}

const HTML_NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
};

function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex !== undefined) {
        const codePoint = Number.parseInt(hex, 16);
        return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      if (dec !== undefined) {
        const codePoint = Number.parseInt(dec, 10);
        return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      if (named !== undefined) {
        return HTML_NAMED_ENTITIES[named.toLowerCase()] ?? match;
      }
      return match;
    }
  );
}

function cleanHtmlCellText(cellHtml: string): string {
  const withoutBreaks = cellHtml
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>\s*<p[^>]*>/gi, ' ')
    .replace(/<\/li>\s*<li[^>]*>/gi, '; ');
  const stripped = withoutBreaks.replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(stripped)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
}

function convertHtmlTableToMarkdown(tableHtml: string): string {
  const rows: string[][] = [];
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch = rowRegex.exec(tableHtml);

  while (rowMatch !== null) {
    const rowInner = rowMatch[1] ?? '';
    const cells: string[] = [];
    const cellRegex = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi;
    let cellMatch = cellRegex.exec(rowInner);

    while (cellMatch !== null) {
      cells.push(cleanHtmlCellText(cellMatch[1] ?? ''));
      cellMatch = cellRegex.exec(rowInner);
    }

    if (cells.length > 0 && cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
    rowMatch = rowRegex.exec(tableHtml);
  }

  if (rows.length === 0) {
    return '';
  }

  const columnCount = Math.max(...rows.map((r) => r.length));
  if (columnCount === 0) {
    return '';
  }

  const formatRow = (cells: string[]): string => {
    const padded = Array.from(
      { length: columnCount },
      (_, idx) => cells[idx] ?? ''
    );
    return `| ${padded.join(' | ')} |`;
  };

  const header = rows[0] ?? [];
  const separator = `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`;
  const bodyRows = rows.slice(1).map(formatRow);

  return [formatRow(header), separator, ...bodyRows].join('\n');
}

function convertInlineHtml(fragment: string): string {
  return fragment
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, '').trim();
      return text.length > 0 ? `**${text}**` : '';
    })
    .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, '').trim();
      return text.length > 0 ? `*${text}*` : '';
    })
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, '').trim();
      return text.length > 0 ? `\`${text}\`` : '';
    });
}

export function htmlToMarkdown(html: string): string {
  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const tablePlaceholders: string[] = [];
  const withTableTokens = cleaned.replace(
    /<table\b[^>]*>[\s\S]*?<\/table>/gi,
    (tableMatch) => {
      const mdTable = convertHtmlTableToMarkdown(tableMatch);
      if (mdTable.length === 0) {
        return '\n\n';
      }
      const tokenIndex = tablePlaceholders.length;
      tablePlaceholders.push(mdTable);
      return `\n\n__VERILENS_TABLE_${tokenIndex}__\n\n`;
    }
  );

  let text = withTableTokens
    .replace(
      /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_, levelStr: string, inner: string) => {
        const level = Math.min(6, Math.max(1, Number.parseInt(levelStr, 10)));
        const headingText = inner
          .replace(/<br\s*\/?>/gi, ' ')
          .replace(/<[^>]+>/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        return headingText.length > 0
          ? `\n\n${'#'.repeat(level)} ${headingText}\n\n`
          : '\n\n';
      }
    )
    .replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_, inner: string) => {
      let itemIndex = 1;
      const items = inner.replace(
        /<li\b[^>]*>([\s\S]*?)<\/li>/gi,
        (__, itemInner: string) => {
          const itemText = convertInlineHtml(itemInner)
            .replace(/<[^>]+>/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          return itemText.length > 0 ? `\n${itemIndex++}. ${itemText}` : '';
        }
      );
      return `\n\n${items.trim()}\n\n`;
    })
    .replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_, inner: string) => {
      const items = inner.replace(
        /<li\b[^>]*>([\s\S]*?)<\/li>/gi,
        (__, itemInner: string) => {
          const itemText = convertInlineHtml(itemInner)
            .replace(/<[^>]+>/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          return itemText.length > 0 ? `\n- ${itemText}` : '';
        }
      );
      return `\n\n${items.trim()}\n\n`;
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, itemInner: string) => {
      const itemText = convertInlineHtml(itemInner)
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return itemText.length > 0 ? `\n- ${itemText}\n` : '';
    })
    .replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (_, inner: string) => {
      const paraText = convertInlineHtml(inner)
        .replace(/<[^>]+>/g, '')
        .replace(/[ \t]+/g, ' ')
        .trim();
      return paraText.length > 0 ? `\n\n${paraText}\n\n` : '\n\n';
    });

  text = convertInlineHtml(text)
    .replace(/<\/?(?:div|section|article|blockquote|header|footer)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');

  text = decodeHtmlEntities(text);

  tablePlaceholders.forEach((mdTable, idx) => {
    text = text.replace(`__VERILENS_TABLE_${idx}__`, mdTable);
  });

  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function csvToMarkdownTable(csvText: string): string {
  const normalized = csvText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  if (normalized.trim().length === 0) {
    return '';
  }

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const finalizeCell = (raw: string): string =>
    raw.replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');

  for (let i = 0; i < normalized.length; i++) {
    const char = normalized[i] ?? '';

    if (inQuotes) {
      if (char === '"') {
        if (normalized[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (char === '\n') {
        currentCell += ' ';
      } else {
        currentCell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      currentRow.push(finalizeCell(currentCell));
      currentCell = '';
    } else if (char === '\n') {
      currentRow.push(finalizeCell(currentCell));
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += char;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(finalizeCell(currentCell));
    if (currentRow.some((cell) => cell.length > 0)) {
      rows.push(currentRow);
    }
  }

  if (rows.length === 0) {
    return '';
  }

  const columnCount = Math.max(...rows.map((r) => r.length));
  if (columnCount === 0) {
    return '';
  }

  const header = rows[0] ?? [];
  const normalizeRow = (cells: string[]): string => {
    const padded = Array.from(
      { length: columnCount },
      (_, idx) => cells[idx] ?? ''
    );
    return `| ${padded.join(' | ')} |`;
  };

  const separator = `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`;
  const bodyRows = rows.slice(1).map(normalizeRow);

  return [normalizeRow(header), separator, ...bodyRows].join('\n');
}

export const LARGE_DIGITAL_PDF_PAGE_THRESHOLD = 20;
export const SCANNED_PDF_MIN_CHARS_PER_PAGE = 120;
const LLAMAPARSE_SCANNED_TIMEOUT_MS = 40_000;
const LLAMAPARSE_STANDARD_TIMEOUT_MS = 22_000;

export interface PdfRoutingDecision {
  useLlamaParse: boolean;
  reason: 'scanned-or-sparse' | 'small-or-medium' | 'large-digital-fast-path';
  timeoutMs: number;
  avgCharsPerPage: number;
}

export function decidePdfLlamaParseRouting(params: {
  totalPages: number;
  extractedPages: ParsedPage[];
}): PdfRoutingDecision {
  const { totalPages, extractedPages } = params;
  const effectivePages = Math.max(totalPages, extractedPages.length, 1);
  const totalChars = extractedPages.reduce(
    (sum, page) => sum + page.markdown.length,
    0
  );
  const avgCharsPerPage = Math.round(totalChars / effectivePages);

  if (
    extractedPages.length === 0 ||
    avgCharsPerPage < SCANNED_PDF_MIN_CHARS_PER_PAGE
  ) {
    return {
      useLlamaParse: true,
      reason: 'scanned-or-sparse',
      timeoutMs: LLAMAPARSE_SCANNED_TIMEOUT_MS,
      avgCharsPerPage,
    };
  }

  if (effectivePages > LARGE_DIGITAL_PDF_PAGE_THRESHOLD) {
    return {
      useLlamaParse: false,
      reason: 'large-digital-fast-path',
      timeoutMs: 0,
      avgCharsPerPage,
    };
  }

  return {
    useLlamaParse: true,
    reason: 'small-or-medium',
    timeoutMs: LLAMAPARSE_STANDARD_TIMEOUT_MS,
    avgCharsPerPage,
  };
}

async function parseWithLlamaParse(
  filePath: string,
  apiKey: string,
  timeoutMs: number = LLAMAPARSE_STANDARD_TIMEOUT_MS
): Promise<ParsedPage[]> {
  const client = new LlamaCloud({ apiKey });

  const result = await client.parsing.parse(
    {
      tier: 'cost_effective',
      version: 'latest',
      upload_file: fs.createReadStream(filePath),
      expand: ['markdown', 'text'],
    },
    {
      pollingInterval: 1000,
      timeout: timeoutMs,
    }
  );

  // Immediately delete the remote LlamaCloud job so user files do not linger remotely
  if (result.job?.id) {
    void client.parsing.delete(result.job.id).catch(() => undefined);
  }

  const pages: ParsedPage[] = [];
  if (result.markdown?.pages && result.markdown.pages.length > 0) {
    for (const page of result.markdown.pages) {
      if (page.success && page.markdown.trim().length > 0) {
        pages.push({
          pageNumber: page.page_number,
          markdown: page.markdown.trim(),
        });
      }
    }
  } else if (result.markdown_full && result.markdown_full.trim().length > 0) {
    pages.push({
      pageNumber: 1,
      markdown: result.markdown_full.trim(),
    });
  }

  return pages;
}

interface LocalPdfResult {
  pages: ParsedPage[];
  totalPages: number;
}

function isPasswordProtectedPdfError(error: Error): boolean {
  const detail = `${error.name} ${error.message}`;
  return /password|encrypted|need a password|incorrect password/i.test(detail);
}

async function parsePdfLocally(buffer: Buffer): Promise<LocalPdfResult> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: false });
    const rawPages = Array.isArray(text) ? text : [text];

    const pages = rawPages
      .map((pageText, index) => ({
        pageNumber: index + 1,
        markdown: pageText.trim(),
      }))
      .filter((page) => page.markdown.length > 0);

    return {
      pages,
      totalPages: Math.max(rawPages.length, pages.length, 1),
    };
  } catch (error) {
    if (error instanceof Error && isPasswordProtectedPdfError(error)) {
      throw new Error(
        'This PDF is password-protected or encrypted. Remove the password and re-upload.'
      );
    }
    throw new Error(
      'This PDF file appears corrupted or unreadable and could not be parsed.'
    );
  }
}

export async function parseDocumentFile(params: {
  userId: string;
  buffer: Buffer;
  ext: string;
  mimeType: string;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<ParsedDocumentResult> {
  const { userId, buffer, ext, mimeType, sessionOverrides } = params;

  if (ext === '.md' || ext === '.txt') {
    const content = buffer.toString('utf8').trim();
    return {
      pages: content.length > 0 ? [{ pageNumber: 1, markdown: content }] : [],
      parserUsed: 'text-native',
      pageCount: 1,
      detectedMimeType: mimeType,
    };
  }

  if (ext === '.csv') {
    const markdownTable = csvToMarkdownTable(buffer.toString('utf8'));
    return {
      pages:
        markdownTable.length > 0
          ? [{ pageNumber: 1, markdown: markdownTable }]
          : [],
      parserUsed: 'csv-table',
      pageCount: 1,
      detectedMimeType: mimeType,
    };
  }

  // Use LlamaParse for scanned PDFs and small/medium complex PDFs/DOCX when available
  const llamaKey = await resolveProviderKey(
    userId,
    KEY_PROVIDERS.LLAMAPARSE,
    sessionOverrides
  );

  if (ext === '.docx') {
    if (llamaKey) {
      try {
        const llamaPages = await withTempFile(buffer, ext, (tempFilePath) =>
          parseWithLlamaParse(
            tempFilePath,
            llamaKey.apiKey,
            LLAMAPARSE_STANDARD_TIMEOUT_MS
          )
        );
        if (llamaPages.length > 0) {
          return {
            pages: llamaPages,
            parserUsed: 'llamaparse',
            pageCount: llamaPages.length,
            detectedMimeType: mimeType,
          };
        }
      } catch (error) {
        console.warn(
          'LlamaParse failed for DOCX, falling back to local mammoth parser:',
          error instanceof Error ? error.message : 'unknown error'
        );
      }
    }

    const { value } = await mammoth.convertToHtml({ buffer });
    const markdown = htmlToMarkdown(value);
    return {
      pages: markdown.length > 0 ? [{ pageNumber: 1, markdown }] : [],
      parserUsed: 'mammoth-local',
      pageCount: 1,
      detectedMimeType: mimeType,
    };
  }

  // For PDFs: extract locally first (~0.5-1.5s) to detect page count & text density.
  // Large digital PDFs (>20 pages with clean text) skip remote LlamaParse to avoid
  // multi-minute remote parsing bottlenecks, while scanned or <=20-page PDFs still
  // get LlamaParse with instant fallback to the already-extracted local pages.
  let localResult: LocalPdfResult | null = null;
  let localError: Error | null = null;

  try {
    localResult = await parsePdfLocally(buffer);
  } catch (error) {
    localError =
      error instanceof Error
        ? error
        : new Error(
            'This PDF file appears corrupted or unreadable and could not be parsed.'
          );
    if (isPasswordProtectedPdfError(localError)) {
      throw localError;
    }
  }

  const routing = localResult
    ? decidePdfLlamaParseRouting({
        totalPages: localResult.totalPages,
        extractedPages: localResult.pages,
      })
    : {
        useLlamaParse: true,
        reason: 'scanned-or-sparse' as const,
        timeoutMs: LLAMAPARSE_SCANNED_TIMEOUT_MS,
        avgCharsPerPage: 0,
      };

  if (llamaKey && routing.useLlamaParse) {
    try {
      const llamaPages = await withTempFile(buffer, ext, (tempFilePath) =>
        parseWithLlamaParse(tempFilePath, llamaKey.apiKey, routing.timeoutMs)
      );
      if (llamaPages.length > 0) {
        return {
          pages: llamaPages,
          parserUsed: 'llamaparse',
          pageCount: llamaPages.length,
          detectedMimeType: mimeType,
        };
      }
    } catch (error) {
      console.warn(
        `LlamaParse failed (${routing.reason}), falling back to local PDF text:`,
        error instanceof Error ? error.message : 'unknown error'
      );
    }
  }

  if (localError && !localResult) {
    throw localError;
  }

  const pages = localResult?.pages ?? [];
  const totalPages = localResult?.totalPages ?? Math.max(pages.length, 1);

  return {
    pages,
    parserUsed: 'unpdf-local',
    pageCount: totalPages,
    detectedMimeType: mimeType,
  };
}
