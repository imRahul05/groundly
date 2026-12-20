import { runInBackground } from '../../lib/background.js';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import {
  DOCUMENT_STATUSES,
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  type LlmProvider,
} from '@groundly/shared';
import { env } from '../../config/env.js';
import { withTenantDb } from '../../db/client.js';
import { documentVersions, users } from '../../db/schema.js';
import { countPdfPagesLocally } from '../parser.js';
import {
  resolveProviderKey,
  type ResolvedKey,
  type SessionKeyOverrides,
} from '../vault.js';

export const STALE_INGESTION_TIMEOUT_MS = 6 * 60 * 1000;
export const WEBHOOK_RECONCILE_DELAY_MS = 15_000;
export const INGESTION_FAILED_MESSAGE =
  'This document could not be processed. Click Retry, or upload it again.';
export const ORIENTATION_TIMEOUT_MS = 8_000;

export const IN_PROGRESS_STATUSES = [
  DOCUMENT_STATUSES.QUEUED,
  DOCUMENT_STATUSES.PARSING,
  DOCUMENT_STATUSES.CHUNKING,
  DOCUMENT_STATUSES.EMBEDDING,
] as const;

export interface UploadInitResult {
  documentId: string;
  versionId: string;
  versionNumber: number;
  isNewVersion: boolean;
  deduplicated?: boolean;
}

interface EmbeddingKeySources {
  google: ResolvedKey['source'] | null;
  openai: ResolvedKey['source'] | null;
}

export interface RegisteredVersionResult {
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  isNewVersion: boolean;
  deduplicated: boolean;
  preferredEmbeddingProvider: LlmProvider | null;
}

export function normalizeCanonicalFilename(filename: string): string {
  return path.basename(filename).trim().toLowerCase();
}

export function deriveTitle(filename: string): string {
  const base = path.basename(filename, path.extname(filename)).trim();
  return base || filename;
}

export async function resolveEmbeddingKeySources(
  userId: string,
  sessionOverrides?: SessionKeyOverrides
): Promise<EmbeddingKeySources> {
  const [googleKey, openaiKey] = await Promise.all([
    resolveProviderKey(userId, KEY_PROVIDERS.GOOGLE, sessionOverrides),
    resolveProviderKey(userId, KEY_PROVIDERS.OPENAI, sessionOverrides),
  ]);

  return {
    google: googleKey?.source ?? null,
    openai: openaiKey?.source ?? null,
  };
}

export function isUsingDemoEmbeddingKey(
  sources: EmbeddingKeySources,
  preferredEmbeddingProvider: LlmProvider | null
): boolean {
  if (preferredEmbeddingProvider === LLM_PROVIDERS.GOOGLE) {
    return sources.google === 'demo';
  }
  if (preferredEmbeddingProvider === LLM_PROVIDERS.OPENAI) {
    return sources.openai === 'demo';
  }

  // Same order as `resolveEmbeddingProvider`: Google whenever any Google key
  // exists. A personal OpenAI key does not matter if Google demo is used.
  return (sources.google ?? sources.openai) === 'demo';
}

export function scheduleBackgroundJob(job: Promise<void>): void {
  runInBackground(job, 'ingestion');
}

export async function updateVersionStatus(
  userId: string,
  versionId: string,
  status: string,
  errorMessage?: string
): Promise<void> {
  await withTenantDb(userId, async (tx) => {
    await tx
      .update(documentVersions)
      .set({
        status,
        ...(errorMessage !== undefined ? { errorMessage } : {}),
      })
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.userId, userId)
        )
      );
  });
}

export function hasAnySessionOverrides(overrides?: SessionKeyOverrides): boolean {
  if (!overrides) {
    return false;
  }
  return Object.values(overrides).some(
    (value) => typeof value === 'string' && value.trim().length > 0
  );
}

interface DemoLlamaParseQuotaCheck {
  allowed: boolean;
  used: number;
  limit: number;
  estimatedCredits: number;
}

export async function canUseDemoLlamaParse(
  userId: string,
  ext: string,
  buffer: Buffer
): Promise<DemoLlamaParseQuotaCheck> {
  const limit = env.DEMO_LLAMAPARSE_MAX_CREDITS_PER_USER;
  const creditsPerPage = env.LLAMAPARSE_CREDITS_PER_PAGE;

  const used = await withTenantDb(userId, async (tx) => {
    const [row] = await tx
      .select({ demoLlamaparseCreditsUsed: users.demoLlamaparseCreditsUsed })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.demoLlamaparseCreditsUsed ?? 0;
  });

  if (used >= limit) {
    return { allowed: false, used, limit, estimatedCredits: 0 };
  }

  let estimatedPages = 1;
  if (ext === '.pdf') {
    const pdfPages = await countPdfPagesLocally(buffer);
    if (pdfPages !== null && pdfPages > 0) {
      estimatedPages = pdfPages;
    }
  }

  const estimatedCredits = estimatedPages * creditsPerPage;
  return {
    allowed: used + estimatedCredits <= limit,
    used,
    limit,
    estimatedCredits,
  };
}
