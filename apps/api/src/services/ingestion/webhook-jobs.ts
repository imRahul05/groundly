import path from 'node:path';
import {
  and,
  eq,
  isNotNull,
  isNull,
  lt,
  or,
} from 'drizzle-orm';
import {
  DOCUMENT_STATUSES,
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  type LlmProvider,
} from '@groundly/shared';
import { withTenantDb } from '../../db/client.js';
import { readStoredDocument } from '../storage.js';
import { documents, documentVersions } from '../../db/schema.js';
import {
  fetchLlamaParseJobPages,
  getLlamaParseJobStatus,
  parseDocumentLocally,
  type ParsedDocumentResult,
} from '../parser.js';
import { type LlamaWebhookTokenPayload } from '../webhook-auth.js';
import { resolveProviderKey } from '../vault.js';
import {
  finalizeParsedDocumentVersion,
} from './pipeline.js';
import { UserFacingError, toClientErrorMessage } from '../../lib/errors.js';
import {
  INGESTION_FAILED_MESSAGE,
  WEBHOOK_RECONCILE_DELAY_MS,
  scheduleBackgroundJob,
  updateVersionStatus,
} from './shared.js';

async function completeLlamaParseWebhookJob(params: {
  token: LlamaWebhookTokenPayload;
  jobId: string;
  eventType: string;
  title: string;
  storagePath: string;
}): Promise<void> {
  const { token, jobId, eventType, title, storagePath } = params;
  const startedAt = Date.now();

  try {
    let parsed: ParsedDocumentResult | null = null;
    let usedDemoLlamaParse = false;
    const parseStart = Date.now();

    if (
      eventType === 'parse.success' ||
      eventType === 'parse.partial_success'
    ) {
      const llamaKey = await resolveProviderKey(
        token.userId,
        KEY_PROVIDERS.LLAMAPARSE
      );
      if (llamaKey) {
        try {
          const pages = await fetchLlamaParseJobPages(jobId, llamaKey.apiKey);
          if (pages.length > 0) {
            usedDemoLlamaParse = llamaKey.source === 'demo';
            parsed = {
              pages,
              parserUsed: 'llamaparse',
              pageCount: pages.length,
              detectedMimeType: token.mimeType,
            };
          }
        } catch (fetchErr) {
          console.warn(
            `Failed fetching LlamaParse webhook job ${jobId}, falling back to local parser:`,
            fetchErr instanceof Error ? fetchErr.message : 'unknown error'
          );
        }
      }
    } else {
      console.warn(
        `LlamaParse webhook reported ${eventType} for job=${jobId}; falling back to local parser.`
      );
    }

    if (!parsed) {
      const buffer = await readStoredDocument(storagePath);
      parsed = await parseDocumentLocally({
        buffer,
        ext: token.ext,
        mimeType: token.mimeType,
      });
    }

    await finalizeParsedDocumentVersion({
      userId: token.userId,
      documentId: token.documentId,
      versionId: token.versionId,
      title,
      parsed,
      preferredEmbeddingProvider: token.preferredEmbeddingProvider,
      startedAt,
      parseMs: Date.now() - parseStart,
      mode: 'webhook',
      usedDemoLlamaParse,
    });
  } catch (err) {
    if (!(err instanceof UserFacingError)) {
      console.error(`[ingestion] version=${token.versionId} failed:`, err);
    }
    const message = toClientErrorMessage(err, INGESTION_FAILED_MESSAGE);
    await updateVersionStatus(
      token.userId,
      token.versionId,
      DOCUMENT_STATUSES.FAILED,
      message
    ).catch(() => undefined);
  }
}

const TERMINAL_WEBHOOK_EVENTS = new Set([
  'parse.success',
  'parse.partial_success',
  'parse.error',
  'parse.cancelled',
]);

export async function handleLlamaParseWebhookEvent(params: {
  token: LlamaWebhookTokenPayload;
  jobId: string;
  eventType: string;
}): Promise<{ status: 'accepted' | 'duplicate' | 'ignored' }> {
  const { token, jobId, eventType } = params;

  if (!TERMINAL_WEBHOOK_EVENTS.has(eventType)) {
    return { status: 'ignored' };
  }

  // Atomically claim `parsing -> chunking` so duplicate webhook deliveries are 100% idempotent
  const claimed = await withTenantDb(token.userId, async (tx) => {
    const updated = await tx
      .update(documentVersions)
      .set({
        status: DOCUMENT_STATUSES.CHUNKING,
        llamaJobId: jobId,
      })
      .where(
        and(
          eq(documentVersions.id, token.versionId),
          eq(documentVersions.documentId, token.documentId),
          eq(documentVersions.userId, token.userId),
          eq(documentVersions.status, DOCUMENT_STATUSES.PARSING),
          or(
            isNull(documentVersions.llamaJobId),
            eq(documentVersions.llamaJobId, jobId)
          )
        )
      )
      .returning({
        id: documentVersions.id,
        storagePath: documentVersions.storagePath,
      });

    const row = updated[0];
    if (!row) {
      return null;
    }

    const [doc] = await tx
      .select({ title: documents.title })
      .from(documents)
      .where(
        and(
          eq(documents.id, token.documentId),
          eq(documents.userId, token.userId)
        )
      )
      .limit(1);

    if (!doc) {
      return null;
    }

    return {
      storagePath: row.storagePath,
      title: doc.title,
    };
  });

  if (!claimed) {
    return { status: 'duplicate' };
  }

  scheduleBackgroundJob(
    completeLlamaParseWebhookJob({
      token,
      jobId,
      eventType,
      title: claimed.title,
      storagePath: claimed.storagePath,
    })
  );

  return { status: 'accepted' };
}

export async function reconcilePendingLlamaWebhookJobs(
  userId: string
): Promise<number> {
  const cutoff = new Date(Date.now() - WEBHOOK_RECONCILE_DELAY_MS);

  const pending = await withTenantDb(userId, async (tx) => {
    const rows = await tx
      .select({
        versionId: documentVersions.id,
        documentId: documentVersions.documentId,
        llamaJobId: documentVersions.llamaJobId,
        canonicalFilename: documents.canonicalFilename,
        mimeType: documents.mimeType,
      })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(
        and(
          eq(documentVersions.userId, userId),
          eq(documentVersions.status, DOCUMENT_STATUSES.PARSING),
          isNotNull(documentVersions.llamaJobId),
          lt(documentVersions.createdAt, cutoff)
        )
      )
      .limit(3);

    if (rows.length === 0) {
      return { rows, preferredEmbeddingProvider: null as LlmProvider | null };
    }

    const existingEmb = await tx
      .select({ embeddingProvider: documentVersions.embeddingProvider })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.userId, userId),
          eq(documentVersions.isActive, true)
        )
      )
      .limit(1);

    const embStr = existingEmb[0]?.embeddingProvider;
    const preferredEmbeddingProvider: LlmProvider | null =
      embStr === LLM_PROVIDERS.GOOGLE || embStr === LLM_PROVIDERS.OPENAI
        ? embStr
        : null;

    return { rows, preferredEmbeddingProvider };
  });

  if (pending.rows.length === 0) {
    return 0;
  }

  const llamaKey = await resolveProviderKey(userId, KEY_PROVIDERS.LLAMAPARSE);
  if (!llamaKey) {
    return 0;
  }

  let reconciledCount = 0;

  for (const row of pending.rows) {
    if (!row.llamaJobId) {
      continue;
    }
    try {
      const status = await getLlamaParseJobStatus(
        row.llamaJobId,
        llamaKey.apiKey
      );
      if (
        status !== 'COMPLETED' &&
        status !== 'FAILED' &&
        status !== 'CANCELLED'
      ) {
        continue;
      }

      const rawExt = path.extname(row.canonicalFilename).toLowerCase();
      const ext: '.pdf' | '.docx' = rawExt === '.docx' ? '.docx' : '.pdf';
      const eventType =
        status === 'COMPLETED'
          ? 'parse.success'
          : status === 'FAILED'
            ? 'parse.error'
            : 'parse.cancelled';

      const outcome = await handleLlamaParseWebhookEvent({
        token: {
          userId,
          documentId: row.documentId,
          versionId: row.versionId,
          ext,
          mimeType: row.mimeType,
          preferredEmbeddingProvider: pending.preferredEmbeddingProvider,
          exp: Date.now() + 60_000,
        },
        jobId: row.llamaJobId,
        eventType,
      });

      if (outcome.status === 'accepted') {
        reconciledCount++;
        console.info(
          `[ingestion] reconciled pending webhook job=${row.llamaJobId} status=${status} version=${row.versionId}`
        );
      }
    } catch (err) {
      console.warn(
        `[ingestion] reconcile check failed for job=${row.llamaJobId}:`,
        err instanceof Error ? err.message : 'unknown error'
      );
    }
  }

  return reconciledCount;
}
