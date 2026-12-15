import crypto from 'node:crypto';
import path from 'node:path';
import {
  and,
  desc,
  eq,
  inArray,
  lt,
  ne,
  or,
} from 'drizzle-orm';
import {
  DOCUMENT_STATUSES,
  LLM_PROVIDERS,
  MAX_UPLOAD_BYTES,
  type LlmProvider,
} from '@groundly/shared';
import { env } from '../../config/env.js';
import { withTenantDb } from '../../db/client.js';
import {
  deleteStoredDocument,
  getStoredObjectSize,
  isOwnedStoragePath,
  readStoredDocument,
  storeRawDocument,
} from '../storage.js';
import { documents, documentVersions } from '../../db/schema.js';
import { UserFacingError } from '../../lib/errors.js';
import {
  DEMO_DAILY_METRICS,
  consumeDemoDailyAllowance,
} from '../demo-quota.js';
import { validateUploadedFile } from '../parser.js';
import { type SessionKeyOverrides } from '../vault.js';
import {
  processDocumentVersion,
} from './pipeline.js';
import {
  IN_PROGRESS_STATUSES,
  type RegisteredVersionResult,
  STALE_INGESTION_TIMEOUT_MS,
  type UploadInitResult,
  deriveTitle,
  isUsingDemoEmbeddingKey,
  normalizeCanonicalFilename,
  resolveEmbeddingKeySources,
  scheduleBackgroundJob,
} from './shared.js';

const OVERSIZED_UPLOAD_MESSAGE = `Uploaded file exceeds the maximum allowed size of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`;

async function registerAndDispatchIngestion(params: {
  userId: string;
  originalFilename: string;
  buffer: Buffer;
  ext: string;
  mimeType: string;
  storagePath: string;
  targetDocumentId?: string;
  forceNewVersion?: boolean;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<UploadInitResult> {
  const {
    userId,
    originalFilename,
    buffer,
    ext,
    mimeType,
    storagePath,
    targetDocumentId,
    forceNewVersion,
    sessionOverrides,
  } = params;

  const canonicalFilename = normalizeCanonicalFilename(originalFilename);
  const title = deriveTitle(originalFilename);
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

  const keySources = await resolveEmbeddingKeySources(userId, sessionOverrides);

  let init: RegisteredVersionResult;
  try {
    init = await withTenantDb(userId, async (tx) => {
      // Check existing embedding provider across active docs for vector space consistency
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

      let docRow: typeof documents.$inferSelect | null = null;
      if (targetDocumentId) {
        const rows = await tx
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.id, targetDocumentId),
              eq(documents.userId, userId)
            )
          )
          .for('update')
          .limit(1);
        docRow = rows[0] ?? null;
        if (!docRow) {
          throw new UserFacingError('Target document not found', 404);
        }
      } else {
        const rows = await tx
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.userId, userId),
              eq(documents.canonicalFilename, canonicalFilename)
            )
          )
          .for('update')
          .limit(1);
        docRow = rows[0] ?? null;
      }

      let isNewVersion = false;
      let documentId: string;
      let documentTitle: string;

      if (docRow) {
        if (!forceNewVersion) {
          const [activeVersion] = await tx
            .select({
              id: documentVersions.id,
              versionNumber: documentVersions.versionNumber,
              fileHash: documentVersions.fileHash,
            })
            .from(documentVersions)
            .where(
              and(
                eq(documentVersions.documentId, docRow.id),
                eq(documentVersions.userId, userId),
                eq(documentVersions.isActive, true),
                eq(documentVersions.status, DOCUMENT_STATUSES.READY)
              )
            )
            .limit(1);

          if (activeVersion && activeVersion.fileHash === fileHash) {
            return {
              documentId: docRow.id,
              documentTitle: docRow.title,
              versionId: activeVersion.id,
              versionNumber: activeVersion.versionNumber,
              isNewVersion: false,
              deduplicated: true,
              preferredEmbeddingProvider,
            };
          }
        }

        isNewVersion = true;
        documentId = docRow.id;
        documentTitle = docRow.title;
        await tx
          .update(documents)
          .set({ updatedAt: new Date(), mimeType })
          .where(eq(documents.id, documentId));
      } else {
        // Generous demo quota check — completely unlimited when using BYOK session or vault keys
        if (isUsingDemoEmbeddingKey(keySources, preferredEmbeddingProvider)) {
          const existingDocs = await tx
            .select({ id: documents.id })
            .from(documents)
            .where(eq(documents.userId, userId));

          if (existingDocs.length >= env.DEMO_MAX_DOCS_PER_USER) {
            throw new UserFacingError(
              `Demo workspace limit reached (${env.DEMO_MAX_DOCS_PER_USER} documents). Add your own Google Gemini or OpenAI key in the API Key Vault for unlimited uploads, or delete an existing document.`
            );
          }
        }

        const inserted = await tx
          .insert(documents)
          .values({
            userId,
            title,
            canonicalFilename,
            mimeType,
          })
          .onConflictDoNothing()
          .returning();

        const createdDoc = inserted[0];
        if (createdDoc) {
          documentId = createdDoc.id;
          documentTitle = createdDoc.title;
        } else {
          // Concurrent upload created the parent document first; lock it now
          const [concurrentDoc] = await tx
            .select()
            .from(documents)
            .where(
              and(
                eq(documents.userId, userId),
                eq(documents.canonicalFilename, canonicalFilename)
              )
            )
            .for('update')
            .limit(1);

          if (!concurrentDoc) {
            throw new Error('Failed to create document record');
          }

          isNewVersion = true;
          documentId = concurrentDoc.id;
          documentTitle = concurrentDoc.title;
        }
      }

      const latestVersions = await tx
        .select({ versionNumber: documentVersions.versionNumber })
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.documentId, documentId),
            eq(documentVersions.userId, userId)
          )
        )
        .orderBy(desc(documentVersions.versionNumber))
        .limit(1);

      const nextVersionNumber = (latestVersions[0]?.versionNumber ?? 0) + 1;

      const [createdVersion] = await tx
        .insert(documentVersions)
        .values({
          documentId,
          userId,
          versionNumber: nextVersionNumber,
          status: DOCUMENT_STATUSES.QUEUED,
          fileSizeBytes: buffer.length,
          fileHash,
          storagePath,
          isActive: false,
        })
        .returning();

      if (!createdVersion) {
        throw new Error('Failed to create document version record');
      }

      return {
        documentId,
        documentTitle,
        versionId: createdVersion.id,
        versionNumber: nextVersionNumber,
        isNewVersion,
        deduplicated: false,
        preferredEmbeddingProvider,
      };
    });
  } catch (err) {
    await deleteStoredDocument(storagePath);
    throw err;
  }

  if (init.deduplicated) {
    await deleteStoredDocument(storagePath);
    return {
      documentId: init.documentId,
      versionId: init.versionId,
      versionNumber: init.versionNumber,
      isNewVersion: false,
      deduplicated: true,
    };
  }

  // New versions cost as much to index as new documents, so every indexing
  // run on a shared key counts towards the daily cap.
  if (isUsingDemoEmbeddingKey(keySources, init.preferredEmbeddingProvider)) {
    try {
      await consumeDemoDailyAllowance(userId, DEMO_DAILY_METRICS.UPLOADS);
    } catch (err) {
      await discardRegisteredVersion(userId, init);
      await deleteStoredDocument(storagePath);
      throw err;
    }
  }

  const ingestionJob = processDocumentVersion({
    userId,
    documentId: init.documentId,
    versionId: init.versionId,
    title: init.documentTitle,
    storagePath,
    buffer,
    ext,
    mimeType,
    preferredEmbeddingProvider: init.preferredEmbeddingProvider,
    sessionOverrides,
  });

  scheduleBackgroundJob(ingestionJob);

  return {
    documentId: init.documentId,
    versionId: init.versionId,
    versionNumber: init.versionNumber,
    isNewVersion: init.isNewVersion,
  };
}

async function discardRegisteredVersion(
  userId: string,
  init: RegisteredVersionResult
): Promise<void> {
  await withTenantDb(userId, async (tx) => {
    await tx
      .delete(documentVersions)
      .where(
        and(
          eq(documentVersions.id, init.versionId),
          eq(documentVersions.userId, userId)
        )
      );
    if (!init.isNewVersion) {
      await tx
        .delete(documents)
        .where(
          and(eq(documents.id, init.documentId), eq(documents.userId, userId))
        );
    }
  });
}

export async function initiateDocumentUpload(params: {
  userId: string;
  originalFilename: string;
  buffer: Buffer;
  targetDocumentId?: string;
  forceNewVersion?: boolean;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<UploadInitResult> {
  const {
    userId,
    originalFilename,
    buffer,
    targetDocumentId,
    forceNewVersion,
    sessionOverrides,
  } = params;

  const { ext, mimeType } = await validateUploadedFile(buffer, originalFilename);

  const storagePath = await storeRawDocument({
    userId,
    ext,
    buffer,
    contentType: mimeType,
  });

  return registerAndDispatchIngestion({
    userId,
    originalFilename,
    buffer,
    ext,
    mimeType,
    storagePath,
    targetDocumentId,
    forceNewVersion,
    sessionOverrides,
  });
}

export async function initiateCommittedS3Upload(params: {
  userId: string;
  storagePath: string;
  originalFilename: string;
  targetDocumentId?: string;
  forceNewVersion?: boolean;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<UploadInitResult> {
  const {
    userId,
    storagePath,
    originalFilename,
    targetDocumentId,
    forceNewVersion,
    sessionOverrides,
  } = params;

  if (!isOwnedStoragePath(storagePath, userId)) {
    throw new UserFacingError('Unauthorized or invalid storage path for this account.', 403);
  }

  // Check the size first: a presigned URL cannot enforce it, and an oversized
  // object must not be pulled into memory.
  const storedSize = await getStoredObjectSize(storagePath);
  if (storedSize !== null && storedSize > MAX_UPLOAD_BYTES) {
    await deleteStoredDocument(storagePath);
    throw new UserFacingError(OVERSIZED_UPLOAD_MESSAGE, 413);
  }

  const buffer = await readStoredDocument(storagePath);
  if (buffer.length === 0) {
    await deleteStoredDocument(storagePath);
    throw new UserFacingError('Uploaded file is empty.', 400);
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    await deleteStoredDocument(storagePath);
    throw new UserFacingError(OVERSIZED_UPLOAD_MESSAGE, 413);
  }

  let validated: { ext: string; mimeType: string };
  try {
    validated = await validateUploadedFile(buffer, originalFilename);
  } catch (err) {
    await deleteStoredDocument(storagePath);
    throw err;
  }

  return registerAndDispatchIngestion({
    userId,
    originalFilename,
    buffer,
    ext: validated.ext,
    mimeType: validated.mimeType,
    storagePath,
    targetDocumentId,
    forceNewVersion,
    sessionOverrides,
  });
}

export async function reapStaleIngestions(userId: string): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_INGESTION_TIMEOUT_MS);

  return withTenantDb(userId, async (tx) => {
    const reaped = await tx
      .update(documentVersions)
      .set({
        status: DOCUMENT_STATUSES.FAILED,
        errorMessage:
          'Processing timed out on the server. Click Retry to re-index this version.',
      })
      .where(
        and(
          eq(documentVersions.userId, userId),
          inArray(documentVersions.status, [...IN_PROGRESS_STATUSES]),
          lt(documentVersions.createdAt, cutoff)
        )
      )
      .returning({ id: documentVersions.id });

    return reaped.length;
  });
}

export async function retryDocumentVersion(params: {
  userId: string;
  documentId: string;
  versionId: string;
  sessionOverrides?: SessionKeyOverrides;
}): Promise<{ versionId: string; status: string }> {
  const { userId, documentId, versionId, sessionOverrides } = params;

  const target = await withTenantDb(userId, async (tx) => {
    const [row] = await tx
      .select({
        versionId: documentVersions.id,
        status: documentVersions.status,
        storagePath: documentVersions.storagePath,
        documentTitle: documents.title,
        canonicalFilename: documents.canonicalFilename,
      })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.documentId, documentId),
          eq(documentVersions.userId, userId)
        )
      )
      .limit(1);

    if (!row) {
      return null;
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

    return {
      ...row,
      preferredEmbeddingProvider,
    };
  });

  if (!target) {
    throw new UserFacingError('Document version not found', 404);
  }

  if (target.status === DOCUMENT_STATUSES.READY) {
    throw new UserFacingError('This document version is already indexed.', 409);
  }

  if (
    target.status === DOCUMENT_STATUSES.QUEUED ||
    target.status === DOCUMENT_STATUSES.PARSING ||
    target.status === DOCUMENT_STATUSES.CHUNKING ||
    target.status === DOCUMENT_STATUSES.EMBEDDING
  ) {
    throw new UserFacingError('This document version is already being processed.', 409);
  }

  const keySources = await resolveEmbeddingKeySources(userId, sessionOverrides);
  if (isUsingDemoEmbeddingKey(keySources, target.preferredEmbeddingProvider)) {
    await consumeDemoDailyAllowance(userId, DEMO_DAILY_METRICS.UPLOADS);
  }

  const buffer = await readStoredDocument(target.storagePath);
  const { ext, mimeType } = await validateUploadedFile(
    buffer,
    target.canonicalFilename
  );

  await withTenantDb(userId, async (tx) => {
    await tx
      .update(documentVersions)
      .set({
        status: DOCUMENT_STATUSES.QUEUED,
        llamaJobId: null,
        errorMessage: null,
        createdAt: new Date(),
      })
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.documentId, documentId),
          eq(documentVersions.userId, userId)
        )
      );
  });

  const ingestionJob = processDocumentVersion({
    userId,
    documentId,
    versionId,
    title: target.documentTitle,
    storagePath: target.storagePath,
    buffer,
    ext,
    mimeType,
    preferredEmbeddingProvider: target.preferredEmbeddingProvider,
    sessionOverrides,
  });

  scheduleBackgroundJob(ingestionJob);

  return {
    versionId,
    status: DOCUMENT_STATUSES.QUEUED,
  };
}

export async function activateDocumentVersion(params: {
  userId: string;
  documentId: string;
  versionId: string;
}): Promise<{ activeVersionId: string; versionNumber: number }> {
  const { userId, documentId, versionId } = params;

  return withTenantDb(userId, async (tx) => {
    const [parentDoc] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
      .for('update')
      .limit(1);

    if (!parentDoc) {
      throw new UserFacingError('Document not found', 404);
    }

    const [targetVersion] = await tx
      .select({
        id: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
        status: documentVersions.status,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.documentId, documentId),
          eq(documentVersions.userId, userId)
        )
      )
      .limit(1);

    if (!targetVersion) {
      throw new UserFacingError('Document version not found', 404);
    }

    if (targetVersion.status !== DOCUMENT_STATUSES.READY) {
      throw new UserFacingError('Only ready document versions can be activated.', 409);
    }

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

    await tx
      .update(documentVersions)
      .set({ isActive: true })
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.userId, userId)
        )
      );

    await tx
      .update(documents)
      .set({
        activeVersionId: versionId,
        updatedAt: new Date(),
      })
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)));

    return {
      activeVersionId: targetVersion.id,
      versionNumber: targetVersion.versionNumber,
    };
  });
}
