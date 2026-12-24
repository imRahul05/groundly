import {
  and,
  eq,
  gt,
  ne,
  sql,
} from 'drizzle-orm';
import {
  DOCUMENT_STATUSES,
  KEY_PROVIDERS,
  type LlmProvider,
} from '@groundly/shared';
import {
  env,
  getLlamaParseWebhookSecret,
  resolveLlamaParseWebhookUrl,
} from '../../config/env.js';
import { withTenantDb } from '../../db/client.js';
import {
  documentChunks,
  documents,
  documentVersions,
  users,
} from '../../db/schema.js';
import {
  fetchLlamaParseJobPages,
  parseDocumentFile,
  parseDocumentLocally,
  submitLlamaParseWebhookJob,
  type ParsedDocumentResult,
} from '../parser.js';
import { shouldUseLlamaParseWebhook, signLlamaWebhookToken } from '../webhook-auth.js';
import { chunkParsedPages } from '../chunker.js';
import { resolveEmbeddingProvider } from '../providers.js';
import { embedChunksReusingUnchanged } from './embed-chunks.js';
import { UserFacingError, toClientErrorMessage } from '../../lib/errors.js';
import { invalidateUserDocumentCache } from '../../langgraph/documents.js';
import { invalidateUserRetrievalCache } from '../rag.js';
import { resolveProviderKey, type SessionKeyOverrides } from '../vault.js';
import {
  generateDocumentOrientation,
} from './orientation.js';
import {
  INGESTION_FAILED_MESSAGE,
  canUseDemoLlamaParse,
  hasAnySessionOverrides,
  updateVersionStatus,
} from './shared.js';

/** Bounds embedding cost and database size for one uploaded file. */
const MAX_CHUNKS_PER_VERSION = 5_000;

export async function finalizeParsedDocumentVersion(params: {
  userId: string;
  documentId: string;
  versionId: string;
  title: string;
  parsed: ParsedDocumentResult;
  preferredEmbeddingProvider: LlmProvider | null;
  sessionOverrides?: SessionKeyOverrides;
  startedAt: number;
  parseMs: number;
  mode: 'polling' | 'webhook';
  usedDemoLlamaParse?: boolean;
}): Promise<void> {
  const {
    userId,
    documentId,
    versionId,
    title,
    parsed,
    preferredEmbeddingProvider,
    sessionOverrides,
    startedAt,
    parseMs,
    mode,
    usedDemoLlamaParse = false,
  } = params;

  if (parsed.pages.length === 0) {
    throw new UserFacingError(
      'No readable text could be extracted from this file. If it is a scanned PDF, add a free LlamaParse key in the API Key Vault.'
    );
  }

  await updateVersionStatus(userId, versionId, DOCUMENT_STATUSES.CHUNKING);
  const { chunks, tableCount } = chunkParsedPages(parsed.pages, title);

  if (chunks.length === 0) {
    throw new UserFacingError(
      'Document produced zero indexable text chunks.'
    );
  }
  if (chunks.length > MAX_CHUNKS_PER_VERSION) {
    throw new UserFacingError(
      `This document is too long to index (${chunks.length.toLocaleString()} passages, limit ${MAX_CHUNKS_PER_VERSION.toLocaleString()}). Split it into smaller files.`
    );
  }

  await updateVersionStatus(userId, versionId, DOCUMENT_STATUSES.EMBEDDING);

  // Enforce strict vector-space consistency before generating embeddings
  const strictProvider = await resolveEmbeddingProvider(
    userId,
    preferredEmbeddingProvider,
    sessionOverrides,
    { strictPreferred: Boolean(preferredEmbeddingProvider) }
  );

  // Run parallel embedding batches concurrently with time-bounded orientation generation
  const embedStart = Date.now();
  const [embedResult, orientation] = await Promise.all([
    embedChunksReusingUnchanged({
      userId,
      documentId,
      contents: chunks.map((c) => c.content),
      provider: strictProvider.provider,
      modelName: strictProvider.modelName,
      sessionOverrides,
    }),
    generateDocumentOrientation({
      userId,
      title,
      chunks,
      tableCount,
      pageCount: parsed.pageCount,
      sessionOverrides,
    }),
  ]);
  const embedMs = Date.now() - embedStart;

  // Atomic activation transaction with monotonic version guard
  await withTenantDb(userId, async (tx) => {
    // Lock parent document row so concurrent version activations serialize cleanly
    const [parentDoc] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
      .for('update')
      .limit(1);

    if (!parentDoc) {
      return;
    }

    // Verify the version was not deleted while processing
    const [existingVersion] = await tx
      .select({
        id: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.userId, userId)
        )
      )
      .limit(1);

    if (!existingVersion) {
      return;
    }

    // Clear any leftover chunks for this version (safe for retries)
    await tx
      .delete(documentChunks)
      .where(
        and(
          eq(documentChunks.versionId, versionId),
          eq(documentChunks.userId, userId)
        )
      );

    const chunkBatchSize = 150;
    for (let i = 0; i < chunks.length; i += chunkBatchSize) {
      const batch = chunks.slice(i, i + chunkBatchSize);
      await tx.insert(documentChunks).values(
        batch.map((chunk, offset) => ({
          versionId,
          documentId,
          userId,
          chunkIndex: chunk.chunkIndex,
          pageNumber: chunk.pageNumber,
          sectionPath: chunk.sectionPath,
          chunkType: chunk.chunkType,
          content: chunk.content,
          tokenCount: chunk.tokenCount,
          embedding: embedResult.embeddings[i + offset] ?? null,
        }))
      );
    }

    // Monotonic guard: do not clobber a newer version that already became ready & active
    const newerActive = await tx
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.documentId, documentId),
          eq(documentVersions.userId, userId),
          gt(documentVersions.versionNumber, existingVersion.versionNumber),
          eq(documentVersions.status, DOCUMENT_STATUSES.READY),
          eq(documentVersions.isActive, true)
        )
      )
      .limit(1);

    const shouldActivate = newerActive.length === 0;

    if (shouldActivate) {
      // Flip all previous versions of this document inactive atomically
      await tx
        .update(documentVersions)
        .set({ isActive: false })
        .where(
          and(
            eq(documentVersions.documentId, documentId),
            eq(documentVersions.userId, userId),
            ne(documentVersions.id, versionId)
          )
        );
    }

    await tx
      .update(documentVersions)
      .set({
        status: DOCUMENT_STATUSES.READY,
        parserUsed: parsed.parserUsed,
        embeddingProvider: embedResult.provider,
        embeddingModel: embedResult.modelName,
        pageCount: parsed.pageCount,
        chunkCount: chunks.length,
        tokenCount: chunks.reduce((sum, chunk) => sum + chunk.tokenCount, 0),
        tableCount,
        summary: orientation.summary,
        suggestedQuestions: orientation.suggestedQuestions,
        isActive: shouldActivate,
        errorMessage: null,
      })
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.userId, userId)
        )
      );

    if (shouldActivate) {
      await tx
        .update(documents)
        .set({
          activeVersionId: versionId,
          updatedAt: new Date(),
        })
        .where(
          and(eq(documents.id, documentId), eq(documents.userId, userId))
        );
    }

    if (
      usedDemoLlamaParse &&
      parsed.parserUsed === 'llamaparse' &&
      parsed.pageCount > 0
    ) {
      const creditsCharged = parsed.pageCount * env.LLAMAPARSE_CREDITS_PER_PAGE;
      await tx
        .update(users)
        .set({
          demoLlamaparseCreditsUsed: sql`${users.demoLlamaparseCreditsUsed} + ${creditsCharged}`,
        })
        .where(eq(users.id, userId));
    }
  });

  invalidateUserDocumentCache(userId);
  invalidateUserRetrievalCache(userId);

  console.info(
    `[ingestion] indexed mode=${mode} version=${versionId} parser=${parsed.parserUsed} pages=${parsed.pageCount} chunks=${chunks.length} reusedEmbeddings=${embedResult.reusedCount} parseMs=${parseMs} embedAndOrientMs=${embedMs} totalMs=${Date.now() - startedAt}`
  );
}

export async function processDocumentVersion(params: {
  userId: string;
  documentId: string;
  versionId: string;
  title: string;
  storagePath: string;
  buffer: Buffer;
  ext: string;
  mimeType: string;
  preferredEmbeddingProvider: LlmProvider | null;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<void> {
  const {
    userId,
    documentId,
    versionId,
    title,
    buffer,
    ext,
    mimeType,
    preferredEmbeddingProvider,
    sessionOverrides,
  } = params;

  const startedAt = Date.now();

  try {
    await updateVersionStatus(userId, versionId, DOCUMENT_STATUSES.PARSING);

    const webhookUrl = resolveLlamaParseWebhookUrl();
    const llamaKey =
      ext === '.pdf' || ext === '.docx'
        ? await resolveProviderKey(
            userId,
            KEY_PROVIDERS.LLAMAPARSE,
            sessionOverrides
          )
        : null;

    let allowLlamaParse = Boolean(llamaKey);
    if (llamaKey?.source === 'demo' && (ext === '.pdf' || ext === '.docx')) {
      const quotaCheck = await canUseDemoLlamaParse(userId, ext, buffer);
      if (!quotaCheck.allowed) {
        allowLlamaParse = false;
        console.info(
          `[ingestion] demo LlamaParse credit quota exceeded (used=${quotaCheck.used}/${quotaCheck.limit}, est=${quotaCheck.estimatedCredits}); falling back to local parser for version=${versionId}`
        );
      }
    }

    if (
      allowLlamaParse &&
      llamaKey &&
      webhookUrl &&
      (ext === '.pdf' || ext === '.docx') &&
      shouldUseLlamaParseWebhook({
        ext,
        webhookUrl,
        llamaKeySource: llamaKey.source,
        hasSessionOverrides: hasAnySessionOverrides(sessionOverrides),
      })
    ) {
      try {
        const webhookToken = signLlamaWebhookToken({
          userId,
          documentId,
          versionId,
          ext,
          mimeType,
          preferredEmbeddingProvider,
        });
        const { jobId, status: jobStatus } = await submitLlamaParseWebhookJob({
          buffer,
          ext,
          apiKey: llamaKey.apiKey,
          webhookUrl,
          webhookSigningSecret: getLlamaParseWebhookSecret(),
          webhookToken,
        });

        // LlamaCloud caches identical PDFs and returns status="COMPLETED" immediately
        // without firing a webhook. Handle immediate terminal states right away!
        if (jobStatus === 'COMPLETED') {
          const parseStart = Date.now();
          let parsed: ParsedDocumentResult | null = null;
          try {
            const pages = await fetchLlamaParseJobPages(jobId, llamaKey.apiKey);
            if (pages.length > 0) {
              parsed = {
                pages,
                parserUsed: 'llamaparse',
                pageCount: pages.length,
                detectedMimeType: mimeType,
              };
            }
          } catch (cacheFetchErr) {
            console.warn(
              `Failed fetching cached LlamaParse job ${jobId}, falling back to local parser:`,
              cacheFetchErr instanceof Error ? cacheFetchErr.message : 'unknown error'
            );
          }

          if (!parsed) {
            parsed = await parseDocumentLocally({ buffer, ext, mimeType });
          }

          await finalizeParsedDocumentVersion({
            userId,
            documentId,
            versionId,
            title,
            parsed,
            preferredEmbeddingProvider,
            sessionOverrides,
            startedAt,
            parseMs: Date.now() - parseStart,
            mode: 'webhook',
            usedDemoLlamaParse: llamaKey.source === 'demo',
          });
          return;
        }

        if (jobStatus === 'FAILED' || jobStatus === 'CANCELLED') {
          const parseStart = Date.now();
          const localParsed = await parseDocumentLocally({
            buffer,
            ext,
            mimeType,
          });
          await finalizeParsedDocumentVersion({
            userId,
            documentId,
            versionId,
            title,
            parsed: localParsed,
            preferredEmbeddingProvider,
            sessionOverrides,
            startedAt,
            parseMs: Date.now() - parseStart,
            mode: 'webhook',
          });
          return;
        }

        // Store llamaJobId only if the webhook hasn't already claimed & advanced this version
        await withTenantDb(userId, async (tx) => {
          await tx
            .update(documentVersions)
            .set({ llamaJobId: jobId })
            .where(
              and(
                eq(documentVersions.id, versionId),
                eq(documentVersions.userId, userId),
                eq(documentVersions.status, DOCUMENT_STATUSES.PARSING)
              )
            );
        });

        console.info(
          `[ingestion] submitted webhook job=${jobId} status=${jobStatus} version=${versionId} submitMs=${Date.now() - startedAt}`
        );
        return;
      } catch (webhookSubmitError) {
        console.warn(
          'LlamaParse webhook submission failed, falling back to local parser:',
          webhookSubmitError instanceof Error
            ? webhookSubmitError.message
            : 'unknown error'
        );
        const parseStart = Date.now();
        const localParsed = await parseDocumentLocally({
          buffer,
          ext,
          mimeType,
        });
        await finalizeParsedDocumentVersion({
          userId,
          documentId,
          versionId,
          title,
          parsed: localParsed,
          preferredEmbeddingProvider,
          sessionOverrides,
          startedAt,
          parseMs: Date.now() - parseStart,
          mode: 'polling',
        });
        return;
      }
    }

    const parseStart = Date.now();
    const parsed = allowLlamaParse
      ? await parseDocumentFile({
          userId,
          buffer,
          ext,
          mimeType,
          sessionOverrides,
        })
      : await parseDocumentLocally({
          buffer,
          ext,
          mimeType,
        });
    const parseMs = Date.now() - parseStart;

    await finalizeParsedDocumentVersion({
      userId,
      documentId,
      versionId,
      title,
      parsed,
      preferredEmbeddingProvider,
      sessionOverrides,
      startedAt,
      parseMs,
      mode: 'polling',
      usedDemoLlamaParse: allowLlamaParse && llamaKey?.source === 'demo',
    });
  } catch (err) {
    if (!(err instanceof UserFacingError)) {
      console.error(`[ingestion] version=${versionId} failed:`, err);
    }
    const message = toClientErrorMessage(err, INGESTION_FAILED_MESSAGE);
    await updateVersionStatus(
      userId,
      versionId,
      DOCUMENT_STATUSES.FAILED,
      message
    ).catch(() => undefined);
  }
}
