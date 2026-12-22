import { z } from 'zod';
import {
  MAX_DIRECT_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  chunkDetailSchema,
  documentDetailSchema,
  documentFileLinkSchema,
  documentItemSchema,
  documentOutlineSchema,
  documentTextSchema,
  documentVersionDiffSchema,
  presignUploadResponseSchema,
  uploadDocumentResponseSchema,
  type ChunkDetail,
  type DocumentDetail,
  type DocumentItem,
  type DocumentOutline,
  type DocumentTextSegment,
  type DocumentVersionDiff,
  type UploadDocumentResponse,
} from '@groundly/shared';
import { httpDownload, httpRequest } from './http';

const documentListSchema = z.object({
  documents: z.array(documentItemSchema),
});

const documentDetailEnvelopeSchema = z.object({
  document: documentDetailSchema,
});

const chunkEnvelopeSchema = z.object({
  chunk: chunkDetailSchema,
});

const versionDiffEnvelopeSchema = z.object({
  diff: documentVersionDiffSchema,
});

const deleteDocResponseSchema = z.object({
  deleted: z.boolean(),
});

const versionActionResponseSchema = z.object({});

export interface UploadDocumentResult {
  documentId: string;
  versionId: string;
  versionNumber: number;
  isNewVersion: boolean;
  deduplicated?: boolean;
}

export async function fetchDocuments(): Promise<DocumentItem[]> {
  const res = await httpRequest('/api/documents', {
    schema: documentListSchema,
  });
  return res.documents;
}

export async function fetchDocumentDetail(
  documentId: string
): Promise<DocumentDetail> {
  const res = await httpRequest(`/api/documents/${documentId}`, {
    schema: documentDetailEnvelopeSchema,
  });
  return res.document;
}

export async function fetchChunkDetail(
  documentId: string,
  chunkId: string
): Promise<ChunkDetail> {
  const res = await httpRequest(
    `/api/documents/${documentId}/chunks/${chunkId}`,
    {
      schema: chunkEnvelopeSchema,
    }
  );
  return res.chunk;
}

export type DocumentStart = { chunkId: string } | { versionId: string };

export async function fetchDocumentOutline(
  documentId: string,
  start: DocumentStart,
  signal?: AbortSignal
): Promise<DocumentOutline> {
  const query = new URLSearchParams(start);
  return httpRequest(`/api/documents/${documentId}/outline?${query}`, {
    schema: documentOutlineSchema,
    signal,
  });
}

export async function fetchDocumentVersionDiff(
  params: {
    documentId: string;
    fromVersionId: string;
    toVersionId: string;
  },
  signal?: AbortSignal
): Promise<DocumentVersionDiff> {
  const query = new URLSearchParams({
    from: params.fromVersionId,
    to: params.toVersionId,
  });
  const res = await httpRequest(
    `/api/documents/${params.documentId}/diff?${query}`,
    {
      schema: versionDiffEnvelopeSchema,
      signal,
    }
  );
  return res.diff;
}

export async function fetchDocumentText(
  params: {
    documentId: string;
    versionId: string;
    from: number;
    limit: number;
  },
  signal?: AbortSignal
): Promise<DocumentTextSegment[]> {
  const { documentId, versionId, from, limit } = params;
  const res = await httpRequest(
    `/api/documents/${documentId}/versions/${versionId}/text?from=${from}&limit=${limit}`,
    { schema: documentTextSchema, signal }
  );
  return res.segments;
}

/** The file exactly as it was uploaded. */
export async function fetchOriginalFile(
  documentId: string,
  versionId: string,
  signal?: AbortSignal
): Promise<Blob> {
  const base = `/api/documents/${documentId}/versions/${versionId}`;
  const { url } = await httpRequest(`${base}/file-link`, {
    schema: documentFileLinkSchema,
    signal,
  });
  if (url === null) {
    return httpDownload(`${base}/file`, signal);
  }
  // The link is signed, so it must not carry our cookies or tokens.
  const response = await fetch(url, { credentials: 'omit', signal });
  if (!response.ok) {
    throw new Error('The original file could not be downloaded.');
  }
  return response.blob();
}

export async function uploadDocumentFile(params: {
  file: File;
  targetDocumentId?: string;
}): Promise<UploadDocumentResponse> {
  if (params.file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `File exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB maximum upload limit.`
    );
  }

  if (params.file.size > MAX_DIRECT_UPLOAD_BYTES) {
    const contentType = params.file.type || 'application/octet-stream';
    const presign = await httpRequest('/api/documents/presign', {
      method: 'POST',
      body: {
        filename: params.file.name,
        contentType,
        fileSizeBytes: params.file.size,
        ...(params.targetDocumentId
          ? { targetDocumentId: params.targetDocumentId }
          : {}),
      },
      schema: presignUploadResponseSchema,
    });

    if (
      presign.mode === 'presigned' &&
      presign.uploadUrl &&
      presign.storagePath
    ) {
      const putResponse = await fetch(presign.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: params.file,
      });

      if (!putResponse.ok) {
        throw new Error(
          `Direct storage upload failed with status ${putResponse.status}`
        );
      }

      return httpRequest('/api/documents/commit', {
        method: 'POST',
        body: {
          storagePath: presign.storagePath,
          originalFilename: params.file.name,
          ...(params.targetDocumentId
            ? { targetDocumentId: params.targetDocumentId }
            : {}),
        },
        schema: uploadDocumentResponseSchema,
      });
    }
  }

  const formData = new FormData();
  formData.append('file', params.file);
  if (params.targetDocumentId) {
    formData.append('documentId', params.targetDocumentId);
  }
  return httpRequest('/api/documents/upload', {
    method: 'POST',
    body: formData,
    schema: uploadDocumentResponseSchema,
  });
}

export async function deleteDocument(documentId: string): Promise<void> {
  await httpRequest(`/api/documents/${documentId}`, {
    method: 'DELETE',
    schema: deleteDocResponseSchema,
  });
}

export async function deleteDocumentVersion(params: {
  documentId: string;
  versionId: string;
}): Promise<void> {
  await httpRequest(
    `/api/documents/${params.documentId}/versions/${params.versionId}`,
    {
      method: 'DELETE',
      schema: deleteDocResponseSchema,
    }
  );
}

export async function retryDocumentVersion(params: {
  documentId: string;
  versionId: string;
}): Promise<void> {
  await httpRequest(
    `/api/documents/${params.documentId}/versions/${params.versionId}/retry`,
    {
      method: 'POST',
      schema: versionActionResponseSchema,
    }
  );
}

export async function activateDocumentVersion(params: {
  documentId: string;
  versionId: string;
}): Promise<void> {
  await httpRequest(
    `/api/documents/${params.documentId}/versions/${params.versionId}/activate`,
    {
      method: 'POST',
      schema: versionActionResponseSchema,
    }
  );
}
