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

function csvToMarkdownTable(csvText: string): string {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return '';
  }

  const parseCsvRow = (row: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < row.length; i++) {
      const char = row[i];
      if (char === '"') {
        if (inQuotes && row[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        cells.push(current.trim().replace(/\|/g, '\\|'));
        current = '';
      } else {
        current += char;
      }
    }
    cells.push(current.trim().replace(/\|/g, '\\|'));
    return cells;
  };

  const rows = lines.map(parseCsvRow);
  const header = rows[0] ?? [];
  const columnCount = header.length;
  if (columnCount === 0) {
    return csvText;
  }

  const normalizeRow = (cells: string[]): string => {
    const padded = Array.from({ length: columnCount }, (_, idx) => cells[idx] ?? '');
    return `| ${padded.join(' | ')} |`;
  };

  const separator = `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`;
  const bodyRows = rows.slice(1).map(normalizeRow);

  return [normalizeRow(header), separator, ...bodyRows].join('\n');
}

async function parseWithLlamaParse(
  filePath: string,
  apiKey: string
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
      pollingInterval: 1500,
      timeout: 180_000,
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

async function parsePdfLocally(buffer: Buffer): Promise<ParsedPage[]> {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text } = await extractText(pdf, { mergePages: false });
  const rawPages = Array.isArray(text) ? text : [text];

  return rawPages
    .map((pageText, index) => ({
      pageNumber: index + 1,
      markdown: pageText.trim(),
    }))
    .filter((page) => page.markdown.length > 0);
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

  // Use LlamaParse for complex PDFs / DOCX when user or server provides a LlamaCloud key
  const llamaKey = await resolveProviderKey(
    userId,
    KEY_PROVIDERS.LLAMAPARSE,
    sessionOverrides
  );

  if (llamaKey && (ext === '.pdf' || ext === '.docx')) {
    try {
      const llamaPages = await withTempFile(buffer, ext, (tempFilePath) =>
        parseWithLlamaParse(tempFilePath, llamaKey.apiKey)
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
      // Gracefully fall back to local parser if LlamaParse quota/network fails
      console.warn(
        'LlamaParse failed, falling back to local parser:',
        error instanceof Error ? error.message : 'unknown error'
      );
    }
  }

  if (ext === '.docx') {
    const { value } = await mammoth.extractRawText({ buffer });
    const cleaned = value.trim();
    return {
      pages: cleaned.length > 0 ? [{ pageNumber: 1, markdown: cleaned }] : [],
      parserUsed: 'mammoth-local',
      pageCount: 1,
      detectedMimeType: mimeType,
    };
  }

  const localPages = await parsePdfLocally(buffer);
  return {
    pages: localPages,
    parserUsed: 'unpdf-local',
    pageCount: Math.max(localPages.length, 1),
    detectedMimeType: mimeType,
  };
}
