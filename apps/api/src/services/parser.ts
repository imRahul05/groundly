import fs from 'node:fs';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import LlamaCloud from '@llamaindex/llama-cloud';
import { KEY_PROVIDERS } from '@groundly/shared';
import {
  resolveProviderKey,
  type SessionKeyOverrides,
} from './vault.js';
import { withTempFile } from './storage.js';
import { UserFacingError } from '../lib/errors.js';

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
      throw new UserFacingError(
        'File signature mismatch: uploaded file does not have valid PDF magic bytes.'
      );
    }
    return { ext, mimeType: 'application/pdf' };
  }

  if (ext === '.docx') {
    if (!detected || !ALLOWED_BINARY_MIMES.has(detected.mime)) {
      throw new UserFacingError(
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
      throw new UserFacingError(
        `Rejected binary content (${detected.mime}) disguised as ${ext}.`
      );
    }
    if (buffer.toString('utf8').trim().length === 0) {
      throw new UserFacingError(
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

  throw new UserFacingError(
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
      return `\n\n__GROUNDLY_TABLE_${tokenIndex}__\n\n`;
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
    text = text.replace(`__GROUNDLY_TABLE_${idx}__`, mdTable);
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

// @llamaindex/llama-cloud PollingOptions uses SECONDS (not milliseconds).
export const LLAMAPARSE_POLLING_INTERVAL_SECONDS = 1;
export const LLAMAPARSE_MAX_INTERVAL_SECONDS = 3;
export const LLAMAPARSE_TIMEOUT_SECONDS = 120;

export function buildLlamaParsePollingOptions(
  timeoutSeconds: number = LLAMAPARSE_TIMEOUT_SECONDS
): {
  pollingInterval: number;
  maxInterval: number;
  timeout: number;
} {
  return {
    pollingInterval: LLAMAPARSE_POLLING_INTERVAL_SECONDS,
    maxInterval: LLAMAPARSE_MAX_INTERVAL_SECONDS,
    timeout: timeoutSeconds,
  };
}

type LlamaMarkdownPage =
  | { success: true; page_number: number; markdown: string }
  | { success: false; page_number: number };

function extractPagesFromLlamaResult(result: {
  markdown?: { pages?: LlamaMarkdownPage[] } | null;
  markdown_full?: string | null;
}): ParsedPage[] {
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

export type LlamaJobStatus =
  | 'CANCELLED'
  | 'COMPLETED'
  | 'FAILED'
  | 'PENDING'
  | 'RUNNING';

export async function submitLlamaParseWebhookJob(params: {
  buffer: Buffer;
  ext: string;
  apiKey: string;
  webhookUrl: string;
  webhookSigningSecret: string;
  webhookToken: string;
}): Promise<{ jobId: string; status: LlamaJobStatus }> {
  const {
    buffer,
    ext,
    apiKey,
    webhookUrl,
    webhookSigningSecret,
    webhookToken,
  } = params;

  return withTempFile(buffer, ext, async (tempFilePath) => {
    const client = new LlamaCloud({ apiKey });
    const job = await client.parsing.create({
      tier: 'cost_effective',
      version: 'latest',
      upload_file: fs.createReadStream(tempFilePath),
      webhook_configurations: [
        {
          webhook_url: webhookUrl,
          webhook_events: [
            'parse.success',
            'parse.partial_success',
            'parse.error',
            'parse.cancelled',
          ],
          webhook_signing_secret: webhookSigningSecret,
          webhook_output_format: 'json',
          webhook_headers: {
            'x-groundly-webhook-token': webhookToken,
          },
        },
      ],
    });

    if (!job.id) {
      throw new Error('LlamaParse did not return a job ID.');
    }

    return { jobId: job.id, status: job.status };
  });
}

export async function getLlamaParseJobStatus(
  jobId: string,
  apiKey: string
): Promise<LlamaJobStatus> {
  const client = new LlamaCloud({ apiKey });
  const result = await client.parsing.get(jobId);
  return result.job.status;
}

export async function fetchLlamaParseJobPages(
  jobId: string,
  apiKey: string
): Promise<ParsedPage[]> {
  const client = new LlamaCloud({ apiKey });
  const result = await client.parsing.get(jobId, {
    expand: ['markdown'],
  });

  // Immediately delete the remote LlamaCloud job so user files do not linger remotely
  void client.parsing.delete(jobId).catch(() => undefined);

  return extractPagesFromLlamaResult(result);
}

async function parseWithLlamaParse(
  filePath: string,
  apiKey: string,
  timeoutSeconds: number = LLAMAPARSE_TIMEOUT_SECONDS
): Promise<ParsedPage[]> {
  const client = new LlamaCloud({ apiKey });

  const result = await client.parsing.parse(
    {
      tier: 'cost_effective',
      version: 'latest',
      upload_file: fs.createReadStream(filePath),
      expand: ['markdown'],
    },
    buildLlamaParsePollingOptions(timeoutSeconds)
  );

  // Immediately delete the remote LlamaCloud job so user files do not linger remotely
  if (result.job?.id) {
    void client.parsing.delete(result.job.id).catch(() => undefined);
  }

  return extractPagesFromLlamaResult(result);
}

interface LocalPdfResult {
  pages: ParsedPage[];
  totalPages: number;
}

function isPasswordProtectedPdfError(error: Error): boolean {
  const detail = `${error.name} ${error.message}`;
  return /password|encrypted|need a password|incorrect password/i.test(detail);
}

/**
 * Fast, zero-credit local PDF page counter using pdf.js via unpdf so we can
 * pre-check remaining demo LlamaParse credits before submitting a large PDF.
 */
export async function countPdfPagesLocally(
  buffer: Buffer
): Promise<number | null> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const pageCount = typeof pdf.numPages === 'number' ? pdf.numPages : null;
    await pdf.loadingTask.destroy().catch(() => undefined);
    return pageCount && pageCount > 0 ? pageCount : null;
  } catch {
    return null;
  }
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
      throw new UserFacingError(
        'This PDF is password-protected or encrypted. Remove the password and re-upload.'
      );
    }
    throw new UserFacingError(
      'This PDF file appears corrupted or unreadable and could not be parsed.'
    );
  }
}

export async function parseDocumentLocally(params: {
  buffer: Buffer;
  ext: string;
  mimeType: string;
}): Promise<ParsedDocumentResult> {
  const { buffer, ext, mimeType } = params;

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

  if (ext === '.docx') {
    const { value } = await mammoth.convertToHtml({ buffer });
    const markdown = htmlToMarkdown(value);
    return {
      pages: markdown.length > 0 ? [{ pageNumber: 1, markdown }] : [],
      parserUsed: 'mammoth-local',
      pageCount: 1,
      detectedMimeType: mimeType,
    };
  }

  const localResult = await parsePdfLocally(buffer);
  return {
    pages: localResult.pages,
    parserUsed: 'unpdf-local',
    pageCount: localResult.totalPages,
    detectedMimeType: mimeType,
  };
}

export async function parseDocumentFile(params: {
  userId: string;
  buffer: Buffer;
  ext: string;
  mimeType: string;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<ParsedDocumentResult> {
  const { userId, buffer, ext, mimeType, sessionOverrides } = params;

  if (ext === '.md' || ext === '.txt' || ext === '.csv') {
    return parseDocumentLocally({ buffer, ext, mimeType });
  }

  // Use LlamaParse for PDFs & DOCX when available so tables, columns, and scanned pages
  // are extracted as structured Markdown; fall back cleanly to local parsers if it fails or times out.
  const llamaKey = await resolveProviderKey(
    userId,
    KEY_PROVIDERS.LLAMAPARSE,
    sessionOverrides
  );

  if (llamaKey && (ext === '.pdf' || ext === '.docx')) {
    try {
      const llamaPages = await withTempFile(buffer, ext, (tempFilePath) =>
        parseWithLlamaParse(
          tempFilePath,
          llamaKey.apiKey,
          LLAMAPARSE_TIMEOUT_SECONDS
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
        `LlamaParse failed for ${ext}, falling back to local parser:`,
        error instanceof Error ? error.message : 'unknown error'
      );
    }
  }

  return parseDocumentLocally({ buffer, ext, mimeType });
}
