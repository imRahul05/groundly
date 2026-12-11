import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  ALLOWED_EXTENSIONS,
  DOCUMENT_STATUSES,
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
import {
  createPresignedUploadUrl,
  deleteStoredDocument,
} from '../services/storage.js';

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const uuidSchema = z.string().uuid();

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

      const versions = await tx
        .select()
        .from(documentVersions)
        .where(eq(documentVersions.userId, authReq.user.userId))
        .orderBy(desc(documentVersions.versionNumber));

      const versionsByDoc = new Map<string, DocumentVersionItem[]>();
      for (const ver of versions) {
        const list = versionsByDoc.get(ver.documentId) ?? [];
        const serialized = serializeVersion(ver);
        if (
          serialized.status !== DOCUMENT_STATUSES.READY &&
          serialized.status !== DOCUMENT_STATUSES.FAILED
        ) {
          hasInProgressVersion = true;
        }
        list.push(serialized);
        versionsByDoc.set(ver.documentId, list);
      }

      return docs.map((doc) => {
        const docVersions = versionsByDoc.get(doc.id) ?? [];
        const activeVersion =
          docVersions.find((v) => v.isActive) ?? null;
        const latestVersion = docVersions[0] ?? null;

        return {
          id: doc.id,
          title: doc.title,
          canonicalFilename: doc.canonicalFilename,
          mimeType: doc.mimeType,
          activeVersionId: doc.activeVersionId,
          activeVersion,
          latestVersion,
          versionCount: docVersions.length,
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

    res.status(202).json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Document commit failed';
    const status = message.toLowerCase().includes('unauthorized') ? 403 : 400;
    res.status(status).json({ error: message });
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

      res.status(202).json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Document upload failed';
      res.status(400).json({ error: message });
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

      res.status(202).json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to retry document version';
      const status = message.toLowerCase().includes('not found') ? 404 : 400;
      res.status(status).json({ error: message });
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

      res.json({
        activated: true,
        versionId: result.activeVersionId,
        versionNumber: result.versionNumber,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to activate version';
      const status = message.toLowerCase().includes('not found') ? 404 : 400;
      res.status(status).json({ error: message });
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

    return versionPaths.map((v) => v.storagePath);
  });

  if (!deletedResult) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }

  await Promise.all(
    deletedResult.map((filePath) => deleteStoredDocument(filePath))
  );

  res.json({ deleted: true, documentId: parsedId.data });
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

    await deleteStoredDocument(storagePath);
    res.json({ deleted: true, versionId: versionId.data });
  }
);
