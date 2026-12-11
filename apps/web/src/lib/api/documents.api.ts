import { z } from 'zod';
import {
  chunkDetailSchema,
  documentDetailSchema,
  documentItemSchema,
  type ChunkDetail,
  type DocumentDetail,
  type DocumentItem,
} from '@verilens/shared';
import { httpRequest } from './http';

const documentListSchema = z.object({
  documents: z.array(documentItemSchema),
});

const documentDetailEnvelopeSchema = z.object({
  document: documentDetailSchema,
});

const chunkEnvelopeSchema = z.object({
  chunk: chunkDetailSchema,
});

const uploadResponseSchema = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().positive(),
  isNewVersion: z.boolean(),
});

const deleteDocResponseSchema = z.object({
  deleted: z.boolean(),
});

export interface UploadDocumentResult {
  documentId: string;
  versionId: string;
  versionNumber: number;
  isNewVersion: boolean;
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

export async function uploadDocumentFile(params: {
  file: File;
  targetDocumentId?: string;
}): Promise<UploadDocumentResult> {
  const formData = new FormData();
  formData.append('file', params.file);
  if (params.targetDocumentId) {
    formData.append('documentId', params.targetDocumentId);
  }
  return httpRequest('/api/documents/upload', {
    method: 'POST',
    body: formData,
    schema: uploadResponseSchema,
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
