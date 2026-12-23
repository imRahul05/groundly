import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { and, asc, desc, eq, getTableColumns, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  ALLOWED_EXTENSIONS,
  DOCUMENT_STATUSES,
  DOCUMENT_TEXT_WINDOW,
  MAX_DIRECT_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  commitUploadRequestSchema,
  presignUploadRequestSchema,
  type DocumentDetail,
  type DocumentItem,
  type DocumentVersionItem,
} from '@groundly/shared';
import { withTenantDb } from '../db/client.js';
import {
  documentChunks,
  documents,
  documentVersions,
} from '../db/schema.js';
import {
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import {
  activateDocumentVersion,
  initiateCommittedS3Upload,
  initiateDocumentUpload,
  reapStaleIngestions,
  retryDocumentVersion,
  scheduleIngestionMaintenance,
} from '../services/ingestion.js';
import { scrubOrphanedCitations } from '../services/citations.js';
import {
  loadDocumentOutline,
  loadDocumentText,
} from '../services/document-text.js';
import { computeVersionDiff } from '../services/version-diff.js';
import { sendRouteError } from '../lib/errors.js';
import { createProductionRuntime } from '../langgraph/jobs/runtime.js';
import { removeJobThreads, scrubJobsOfDocument } from '../langgraph/jobs/cleanup.js';
import { invalidateUserDocumentCache } from '../langgraph/documents.js';
import { invalidateUserRetrievalCache } from '../services/rag.js';

function invalidateUserCaches(userId: string): void {
  invalidateUserDocumentCache(userId);
  invalidateUserRetrievalCache(userId);
}

import {
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  deleteStoredDocument,
  readStoredDocument,
} from '../services/storage.js';
import { trackGroundlyDocumentUpload } from '../services/usage-stats.js';

/** True when the saved steps of these jobs are gone; a failure is logged and reported. */
async function removeJobDataOf(jobIds: string[]): Promise<boolean> {
  try {
    await removeJobThreads(createProductionRuntime(), jobIds);
    return true;
  } catch (error) {
    console.error(
      `[langgraph-job] could not remove the saved steps of a deleted document: ${error instanceof Error ? error.name : 'error'}`
    );
    return false;
  }
}

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const uuidSchema = z.string().uuid();

const IN_PROGRESS_STATUSES = [
  DOCUMENT_STATUSES.QUEUED,
  DOCUMENT_STATUSES.PARSING,
  DOCUMENT_STATUSES.CHUNKING,
  DOCUMENT_STATUSES.EMBEDDING,
];

const EXTENSION_CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
};

function inferContentType(ext: string): string {
  return EXTENSION_CONTENT_TYPES[ext] ?? 'application/octet-stream';
}

function serializeVersion(
  row: typeof documentVersions.$inferSelect
): DocumentVersionItem {
  const validStatus =
    row.status === DOCUMENT_STATUSES.QUEUED ||
    row.status === DOCUMENT_STATUSES.PARSING ||
    row.status === DOCUMENT_STATUSES.CHUNKING ||
    row.status === DOCUMENT_STATUSES.EMBEDDING ||
    row.status === DOCUMENT_STATUSES.READY ||
    row.status === DOCUMENT_STATUSES.FAILED
      ? row.status
      : DOCUMENT_STATUSES.FAILED;

  return {
    id: row.id,
    documentId: row.documentId,
    versionNumber: row.versionNumber,
    status: validStatus,
    parserUsed: row.parserUsed,
    embeddingModel: row.embeddingModel,
    pageCount: row.pageCount,
    chunkCount: row.chunkCount,
    tableCount: row.tableCount,
    fileSizeBytes: row.fileSizeBytes,
    summary: row.summary,
    suggestedQuestions: row.suggestedQuestions ?? [],
    isActive: row.isActive,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
  };
}

documentsRouter.get('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  let hasInProgressVersion = false;

  const items: DocumentItem[] = await withTenantDb(
    authReq.user.userId,
    async (tx) => {
      const docs = await tx
        .select()
        .from(documents)
        .where(eq(documents.userId, authReq.user.userId))
        .orderBy(desc(documents.updatedAt));

      if (docs.length === 0) {
        return [];
      }

      // The list shows only each document's active and newest version, so
      // only those rows are loaded, with a count of all its versions. Any
      // version still processing is loaded too, so maintenance runs for it.
      // This is the upload status poll; the rest is left to the detail view.
      const ranked = tx
        .select({
          ...getTableColumns(documentVersions),
          newestRank: sql<number>`row_number() OVER (
            PARTITION BY ${documentVersions.documentId}
            ORDER BY ${documentVersions.versionNumber} DESC
          )`
            .mapWith(Number)
            .as('newest_rank'),
          versionCount: sql<number>`count(*) OVER (PARTITION BY ${documentVersions.documentId})`
            .mapWith(Number)
            .as('version_count'),
        })
        .from(documentVersions)
        .where(eq(documentVersions.userId, authReq.user.userId))
        .as('ranked');
      const versions = await tx
        .select()
        .from(ranked)
        .where(
          or(
            eq(ranked.newestRank, 1),
            eq(ranked.isActive, true),
            inArray(ranked.status, IN_PROGRESS_STATUSES)
          )
        )
        .orderBy(desc(ranked.versionNumber));

      const versionsByDoc = new Map<
        string,
        { active: DocumentVersionItem | null; latest: DocumentVersionItem | null; count: number }
      >();
      for (const { newestRank, versionCount, ...ver } of versions) {
        const entry = versionsByDoc.get(ver.documentId) ?? {
          active: null,
          latest: null,
          count: versionCount,
        };
        const serialized = serializeVersion(ver);
        if (
          serialized.status !== DOCUMENT_STATUSES.READY &&
          serialized.status !== DOCUMENT_STATUSES.FAILED
        ) {
          hasInProgressVersion = true;
        }
        if (newestRank === 1) {
          entry.latest = serialized;
        }
        if (serialized.isActive) {
          entry.active ??= serialized;
        }
        versionsByDoc.set(ver.documentId, entry);
      }

      return docs.map((doc) => {
        const docVersions = versionsByDoc.get(doc.id);

        return {
          id: doc.id,
          title: doc.title,
          canonicalFilename: doc.canonicalFilename,
          mimeType: doc.mimeType,
          activeVersionId: doc.activeVersionId,
          activeVersion: docVersions?.active ?? null,
          latestVersion: docVersions?.latest ?? null,
          versionCount: docVersions?.count ?? 0,
          createdAt: doc.createdAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        };
      });
    }
  );

  res.json({ documents: items });

  // Webhook reconciliation and the stuck-upload reaper only matter while
  // something is processing. They run after the response, throttled, so the
  // frequent status poll stays a single fast read.
  if (hasInProgressVersion) {
    scheduleIngestionMaintenance(authReq.user.userId);
  }
});

documentsRouter.get('/:id', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsedId = uuidSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid document ID' });
    return;
  }

  await reapStaleIngestions(authReq.user.userId);

  const detail: DocumentDetail | null = await withTenantDb(
    authReq.user.userId,
    async (tx) => {
      const [doc] = await tx
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, parsedId.data),
            eq(documents.userId, authReq.user.userId)
          )
        )
        .limit(1);

      if (!doc) {
        return null;
      }

      const rawVersions = await tx
        .select()
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.documentId, doc.id),
            eq(documentVersions.userId, authReq.user.userId)
          )
        )
        .orderBy(desc(documentVersions.versionNumber));

      const versions = rawVersions.map(serializeVersion);
      return {
        id: doc.id,
        title: doc.title,
        canonicalFilename: doc.canonicalFilename,
        mimeType: doc.mimeType,
        activeVersionId: doc.activeVersionId,
        activeVersion: versions.find((v) => v.isActive) ?? null,
        latestVersion: versions[0] ?? null,
        versionCount: versions.length,
        createdAt: doc.createdAt.toISOString(),
        updatedAt: doc.updatedAt.toISOString(),
        versions,
      };
    }
  );

  if (!detail) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }

  res.json({ document: detail });
});

documentsRouter.get('/:id/diff', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const docId = uuidSchema.safeParse(req.params.id);
  const fromVersionId = uuidSchema.safeParse(req.query.from);
  const toVersionId = uuidSchema.safeParse(req.query.to);

  if (!docId.success || !fromVersionId.success || !toVersionId.success) {
    res.status(400).json({ error: 'Valid document ID, from, and to version IDs are required' });
    return;
  }

  if (fromVersionId.data === toVersionId.data) {
    res.status(400).json({ error: 'Choose two different versions to compare' });
    return;
  }

  const loaded = await withTenantDb(authReq.user.userId, async (tx) => {
    const [doc] = await tx
      .select({ id: documents.id, title: documents.title })
      .from(documents)
      .where(
        and(
          eq(documents.id, docId.data),
          eq(documents.userId, authReq.user.userId)
        )
      )
      .limit(1);

    if (!doc) {
      return { kind: 'not_found' as const };
    }

    const versionRows = await tx
      .select({
        id: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
        status: documentVersions.status,
        pageCount: documentVersions.pageCount,
        createdAt: documentVersions.createdAt,
      })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.documentId, doc.id),
          eq(documentVersions.userId, authReq.user.userId),
          inArray(documentVersions.id, [fromVersionId.data, toVersionId.data])
        )
      );

    const fromRow = versionRows.find((v) => v.id === fromVersionId.data);
    const toRow = versionRows.find((v) => v.id === toVersionId.data);

    if (!fromRow || !toRow) {
      return { kind: 'version_not_found' as const };
    }

    if (
      fromRow.status !== DOCUMENT_STATUSES.READY ||
      toRow.status !== DOCUMENT_STATUSES.READY
    ) {
      return { kind: 'not_ready' as const };
    }

    const chunkRows = await tx
      .select({
        versionId: documentChunks.versionId,
        chunkIndex: documentChunks.chunkIndex,
        pageNumber: documentChunks.pageNumber,
        sectionPath: documentChunks.sectionPath,
        content: documentChunks.content,
      })
      .from(documentChunks)
      .where(
        and(
          eq(documentChunks.userId, authReq.user.userId),
          inArray(documentChunks.versionId, [fromRow.id, toRow.id])
        )
      )
      .orderBy(asc(documentChunks.chunkIndex));

    return {
      kind: 'ok' as const,
      doc,
      fromRow,
      toRow,
      fromChunks: chunkRows.filter((c) => c.versionId === fromRow.id),
      toChunks: chunkRows.filter((c) => c.versionId === toRow.id),
    };
  });

  if (loaded.kind === 'not_found') {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  if (loaded.kind === 'version_not_found') {
    res.status(404).json({ error: 'One or both versions were not found' });
    return;
  }
  if (loaded.kind === 'not_ready') {
    res.status(400).json({ error: 'Both versions must be ready before comparing' });
    return;
  }

  const diff = computeVersionDiff({
    documentId: loaded.doc.id,
    documentTitle: loaded.doc.title,
    fromVersion: {
      id: loaded.fromRow.id,
      versionNumber: loaded.fromRow.versionNumber,
      pageCount: loaded.fromRow.pageCount,
      createdAt: loaded.fromRow.createdAt.toISOString(),
    },
    toVersion: {
      id: loaded.toRow.id,
      versionNumber: loaded.toRow.versionNumber,
      pageCount: loaded.toRow.pageCount,
      createdAt: loaded.toRow.createdAt.toISOString(),
    },
    fromChunks: loaded.fromChunks,
    toChunks: loaded.toChunks,
  });

  res.json({ diff });
});

documentsRouter.get(
  '/:id/chunks/:chunkId',
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const docId = uuidSchema.safeParse(req.params.id);
    const chunkId = uuidSchema.safeParse(req.params.chunkId);
    if (!docId.success || !chunkId.success) {
      res.status(400).json({ error: 'Invalid document or chunk ID' });
      return;
    }

    const chunk = await withTenantDb(authReq.user.userId, async (tx) => {
      const rows = await tx
        .select({
          id: documentChunks.id,
          documentId: documentChunks.documentId,
          versionId: documentChunks.versionId,
          documentTitle: documents.title,
          versionNumber: documentVersions.versionNumber,
          chunkIndex: documentChunks.chunkIndex,
          pageNumber: documentChunks.pageNumber,
          sectionPath: documentChunks.sectionPath,
          chunkType: documentChunks.chunkType,
          content: documentChunks.content,
          tokenCount: documentChunks.tokenCount,
        })
        .from(documentChunks)
        .innerJoin(
          documentVersions,
          eq(documentVersions.id, documentChunks.versionId)
        )
        .innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(
          and(
            eq(documentChunks.id, chunkId.data),
            eq(documentChunks.documentId, docId.data),
            eq(documentChunks.userId, authReq.user.userId)
          )
        )
        .limit(1);

      return rows[0] ?? null;
    });

    if (!chunk) {
      res.status(404).json({ error: 'Source chunk not found' });
      return;
    }

    res.json({ chunk });
  }
);

const outlineQuerySchema = z
  .object({
    chunkId: z.string().uuid().optional(),
    versionId: z.string().uuid().optional(),
  })
  .refine((query) => Boolean(query.chunkId) !== Boolean(query.versionId), {
    message: 'Give either chunkId or versionId',
  });

/** Pages of one version, each with a hint of its content. */
documentsRouter.get('/:id/outline', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const docId = uuidSchema.safeParse(req.params.id);
  const query = outlineQuerySchema.safeParse(req.query);
  if (!docId.success || !query.success) {
    res.status(400).json({ error: 'Invalid document outline request' });
    return;
  }

  const { userId } = authReq.user;
  const outline = await withTenantDb(userId, (tx) =>
    loadDocumentOutline(tx, { userId, documentId: docId.data, ...query.data })
  );
  if (!outline) {
    res
      .status(404)
      .json({ error: 'This document or version is no longer available.' });
    return;
  }
  res.json(outline);
});

const documentTextQuerySchema = z.object({
  from: z.coerce.number().int().nonnegative(),
  limit: z.coerce.number().int().positive().max(DOCUMENT_TEXT_WINDOW).optional(),
});

/** Readable text of one version, rebuilt from its indexed passages. */
documentsRouter.get(
  '/:id/versions/:versionId/text',
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const docId = uuidSchema.safeParse(req.params.id);
    const versionId = uuidSchema.safeParse(req.params.versionId);
    const query = documentTextQuerySchema.safeParse(req.query);
    if (!docId.success || !versionId.success || !query.success) {
      res.status(400).json({ error: 'Invalid document text request' });
      return;
    }

    const { userId } = authReq.user;
    const segments = await withTenantDb(userId, (tx) =>
      loadDocumentText(tx, {
        userId,
        documentId: docId.data,
        versionId: versionId.data,
        ...query.data,
      })
    );
    res.json({ segments });
  }
);

async function findStoredFile(
  req: Request
): Promise<{ userId: string; storagePath: string } | null> {
  const { userId } = (req as AuthenticatedRequest).user;
  const docId = uuidSchema.safeParse(req.params.id);
  const versionId = uuidSchema.safeParse(req.params.versionId);
  if (!docId.success || !versionId.success) {
    return null;
  }
  const [version] = await withTenantDb(userId, (tx) =>
    tx
      .select({ storagePath: documentVersions.storagePath })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.id, versionId.data),
          eq(documentVersions.documentId, docId.data),
          eq(documentVersions.userId, userId)
        )
      )
      .limit(1)
  );
  return version ? { userId, storagePath: version.storagePath } : null;
}

const ORIGINAL_FILE_MISSING = 'The original file is no longer available.';

documentsRouter.get(
  '/:id/versions/:versionId/file-link',
  async (req: Request, res: Response) => {
    const file = await findStoredFile(req);
    if (!file) {
      res.status(404).json({ error: ORIGINAL_FILE_MISSING });
      return;
    }
    try {
      const url = await createPresignedDownloadUrl(
        file.storagePath,
        file.userId
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ url });
    } catch (err) {
      sendRouteError(res, err, 'Could not open the original file.');
    }
  }
);

/** Serves the file itself only when storage is the local disk. */
documentsRouter.get(
  '/:id/versions/:versionId/file',
  async (req: Request, res: Response) => {
    const file = await findStoredFile(req);
    if (!file || file.storagePath.startsWith('s3://')) {
      res.status(404).json({ error: ORIGINAL_FILE_MISSING });
      return;
    }
    try {
      const buffer = await readStoredDocument(file.storagePath);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', 'attachment');
      res.type('application/octet-stream').send(buffer);
    } catch (err) {
      console.error('[api] stored file could not be read:', err);
      res.status(404).json({ error: ORIGINAL_FILE_MISSING });
    }
  }
);

documentsRouter.post('/presign', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsed = presignUploadRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid presign request',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const ext = path.extname(parsed.data.filename).toLowerCase();
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    res.status(400).json({
      error: `Unsupported file format "${ext || 'unknown'}". Allowed formats: PDF, DOCX, MD, TXT, CSV.`,
    });
    return;
  }

  if (parsed.data.fileSizeBytes > MAX_DIRECT_UPLOAD_BYTES) {
    const presigned = await createPresignedUploadUrl({
      userId: authReq.user.userId,
      ext,
      contentType: parsed.data.contentType || inferContentType(ext),
    });

    if (presigned) {
      res.json({
        mode: 'presigned',
        uploadUrl: presigned.uploadUrl,
        storagePath: presigned.storagePath,
        maxDirectBytes: MAX_DIRECT_UPLOAD_BYTES,
      });
      return;
    }
  }

  res.json({
    mode: 'direct',
    maxDirectBytes: MAX_DIRECT_UPLOAD_BYTES,
  });
});

documentsRouter.post('/commit', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsed = commitUploadRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid commit upload request',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  try {
    const result = await initiateCommittedS3Upload({
      userId: authReq.user.userId,
      storagePath: parsed.data.storagePath,
      originalFilename: parsed.data.originalFilename,
      targetDocumentId: parsed.data.targetDocumentId,
      forceNewVersion: parsed.data.forceNewVersion,
      sessionOverrides: authReq.sessionKeys,
    });

    invalidateUserCaches(authReq.user.userId);
    trackGroundlyDocumentUpload(authReq.user.userId);
    res.status(202).json(result);
  } catch (err) {
    sendRouteError(res, err, 'Document commit failed');
  }
});

documentsRouter.post(
  '/upload',
  upload.single('file'),
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const file = req.file;

    if (!file || file.buffer.length === 0) {
      res.status(400).json({ error: 'A document file is required' });
      return;
    }

    const rawTargetId =
      typeof req.body?.documentId === 'string' && req.body.documentId.length > 0
        ? req.body.documentId
        : undefined;

    if (rawTargetId && !uuidSchema.safeParse(rawTargetId).success) {
      res.status(400).json({ error: 'Invalid target documentId' });
      return;
    }

    const forceNewVersion =
      req.body?.forceNewVersion === 'true' || req.body?.forceNewVersion === true;

    try {
      const result = await initiateDocumentUpload({
        userId: authReq.user.userId,
        originalFilename: file.originalname,
        buffer: file.buffer,
        targetDocumentId: rawTargetId,
        forceNewVersion,
        sessionOverrides: authReq.sessionKeys,
      });

      trackGroundlyDocumentUpload(authReq.user.userId);
      res.status(202).json(result);
    } catch (err) {
      sendRouteError(res, err, 'Document upload failed');
    }
  }
);

documentsRouter.post(
  '/:id/versions/:versionId/retry',
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const docId = uuidSchema.safeParse(req.params.id);
    const versionId = uuidSchema.safeParse(req.params.versionId);

    if (!docId.success || !versionId.success) {
      res.status(400).json({ error: 'Invalid document or version ID' });
      return;
    }

    try {
      const result = await retryDocumentVersion({
        userId: authReq.user.userId,
        documentId: docId.data,
        versionId: versionId.data,
        sessionOverrides: authReq.sessionKeys,
      });

      invalidateUserCaches(authReq.user.userId);
      res.status(202).json(result);
    } catch (err) {
      sendRouteError(res, err, 'Failed to retry document version');
    }
  }
);

documentsRouter.post(
  '/:id/versions/:versionId/activate',
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const docId = uuidSchema.safeParse(req.params.id);
    const versionId = uuidSchema.safeParse(req.params.versionId);

    if (!docId.success || !versionId.success) {
      res.status(400).json({ error: 'Invalid document or version ID' });
      return;
    }

    try {
      const result = await activateDocumentVersion({
        userId: authReq.user.userId,
        documentId: docId.data,
        versionId: versionId.data,
      });

      invalidateUserCaches(authReq.user.userId);
      res.json({
        activated: true,
        versionId: result.activeVersionId,
        versionNumber: result.versionNumber,
      });
    } catch (err) {
      sendRouteError(res, err, 'Failed to activate version');
    }
  }
);

/**
 * Atomic cascading hard delete of a document, all its versions,
 * all its chunks/embeddings, and all raw files on disk.
 */
documentsRouter.delete('/:id', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsedId = uuidSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid document ID' });
    return;
  }

  const deletedResult = await withTenantDb(authReq.user.userId, async (tx) => {
    const versionPaths = await tx
      .select({ storagePath: documentVersions.storagePath })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.documentId, parsedId.data),
          eq(documentVersions.userId, authReq.user.userId)
        )
      );

    const deletedDocs = await tx
      .delete(documents)
      .where(
        and(
          eq(documents.id, parsedId.data),
          eq(documents.userId, authReq.user.userId)
        )
      )
      .returning({ id: documents.id });

    if (deletedDocs.length === 0) {
      return null;
    }
    await scrubOrphanedCitations(tx, authReq.user.userId);
    // Jobs that read this document lose their result and review in the same
    // transaction; their saved steps are removed right after it.
    const jobIds = await scrubJobsOfDocument(tx, authReq.user.userId, parsedId.data);

    return { paths: versionPaths.map((v) => v.storagePath), jobIds };
  });

  if (!deletedResult) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }

  const removed = await Promise.all(
    deletedResult.paths.map((filePath) => deleteStoredDocument(filePath))
  );
  const jobDataRemoved = await removeJobDataOf(deletedResult.jobIds);
  invalidateUserCaches(authReq.user.userId);

  res.json({
    deleted: true,
    documentId: parsedId.data,
    filesRemoved: removed.every(Boolean),
    jobDataRemoved,
  });
});

/**
 * Hard delete a specific version (e.g., purging an older superseded version immediately).
 */
documentsRouter.delete(
  '/:id/versions/:versionId',
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const docId = uuidSchema.safeParse(req.params.id);
    const versionId = uuidSchema.safeParse(req.params.versionId);

    if (!docId.success || !versionId.success) {
      res.status(400).json({ error: 'Invalid document or version ID' });
      return;
    }

    let jobIds: string[] = [];
    const storagePath = await withTenantDb(authReq.user.userId, async (tx) => {
      const [ver] = await tx
        .select()
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.id, versionId.data),
            eq(documentVersions.documentId, docId.data),
            eq(documentVersions.userId, authReq.user.userId)
          )
        )
        .limit(1);

      if (!ver) {
        return null;
      }

      await tx
        .delete(documentVersions)
        .where(
          and(
            eq(documentVersions.id, versionId.data),
            eq(documentVersions.userId, authReq.user.userId)
          )
        );

      await scrubOrphanedCitations(tx, authReq.user.userId);
      // Jobs do not record versions, so this is treated like deleting the document.
      jobIds = await scrubJobsOfDocument(tx, authReq.user.userId, docId.data);

      // If the deleted version was active, promote the most recent ready version or clear activeVersionId
      if (ver.isActive) {
        const [fallback] = await tx
          .select()
          .from(documentVersions)
          .where(
            and(
              eq(documentVersions.documentId, docId.data),
              eq(documentVersions.userId, authReq.user.userId),
              eq(documentVersions.status, DOCUMENT_STATUSES.READY)
            )
          )
          .orderBy(desc(documentVersions.versionNumber))
          .limit(1);

        if (fallback) {
          await tx
            .update(documentVersions)
            .set({ isActive: true })
            .where(eq(documentVersions.id, fallback.id));
          await tx
            .update(documents)
            .set({ activeVersionId: fallback.id, updatedAt: new Date() })
            .where(eq(documents.id, docId.data));
        } else {
          await tx
            .update(documents)
            .set({ activeVersionId: null, updatedAt: new Date() })
            .where(eq(documents.id, docId.data));
        }
      }

      return ver.storagePath;
    });

    if (storagePath === null) {
      res.status(404).json({ error: 'Version not found' });
      return;
    }

    const filesRemoved = await deleteStoredDocument(storagePath);
    const jobDataRemoved = await removeJobDataOf(jobIds);
    invalidateUserCaches(authReq.user.userId);
    res.json({ deleted: true, versionId: versionId.data, filesRemoved, jobDataRemoved });
  }
);
