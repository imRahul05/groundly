'use client';

import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DOCUMENT_STATUSES, type DocumentItem } from '@verilens/shared';
import { KEYS_QUERY_KEY } from '@/hooks/use-keys';
import {
  activateDocumentVersion,
  deleteDocument,
  deleteDocumentVersion,
  fetchDocumentDetail,
  fetchDocuments,
  retryDocumentVersion,
  uploadDocumentFile,
} from '@/lib/api/documents.api';

export const DOCUMENTS_QUERY_KEY = ['documents'] as const;

function getInProgressPollIntervalMs(
  docs: DocumentItem[] | undefined
): number | false {
  if (!docs) return false;

  let oldestCreatedMs: number | null = null;
  for (const doc of docs) {
    const latest = doc.latestVersion;
    if (!latest) continue;
    const isInProgress =
      latest.status === DOCUMENT_STATUSES.QUEUED ||
      latest.status === DOCUMENT_STATUSES.PARSING ||
      latest.status === DOCUMENT_STATUSES.CHUNKING ||
      latest.status === DOCUMENT_STATUSES.EMBEDDING;
    if (isInProgress) {
      const createdMs = Date.parse(latest.createdAt);
      if (Number.isFinite(createdMs)) {
        oldestCreatedMs =
          oldestCreatedMs === null
            ? createdMs
            : Math.min(oldestCreatedMs, createdMs);
      } else if (oldestCreatedMs === null) {
        oldestCreatedMs = Date.now();
      }
    }
  }

  if (oldestCreatedMs === null) {
    return false;
  }

  const elapsedMs = Math.max(0, Date.now() - oldestCreatedMs);
  if (elapsedMs < 15_000) return 3000;
  if (elapsedMs < 45_000) return 5000;
  return 8000;
}

function hasInProgressDocument(docs: DocumentItem[] | undefined): boolean {
  return getInProgressPollIntervalMs(docs) !== false;
}

export function useDocuments(isAuthenticated: boolean) {
  const queryClient = useQueryClient();

  const documentsQuery = useQuery({
    queryKey: DOCUMENTS_QUERY_KEY,
    queryFn: fetchDocuments,
    enabled: isAuthenticated,
    refetchInterval: (query) => getInProgressPollIntervalMs(query.state.data),
  });

  const uploadMutation = useMutation({
    mutationFn: (params: { file: File; targetDocumentId?: string }) =>
      uploadDocumentFile(params),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DOCUMENTS_QUERY_KEY });
    },
  });

  const deleteDocumentMutation = useMutation({
    mutationFn: (documentId: string) => deleteDocument(documentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DOCUMENTS_QUERY_KEY });
    },
  });

  const deleteVersionMutation = useMutation({
    mutationFn: (params: { documentId: string; versionId: string }) =>
      deleteDocumentVersion(params),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: DOCUMENTS_QUERY_KEY });
      void queryClient.invalidateQueries({
        queryKey: ['documents', variables.documentId],
      });
    },
  });

  const retryVersionMutation = useMutation({
    mutationFn: (params: { documentId: string; versionId: string }) =>
      retryDocumentVersion(params),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: DOCUMENTS_QUERY_KEY });
      void queryClient.invalidateQueries({
        queryKey: ['documents', variables.documentId],
      });
    },
  });

  const activateVersionMutation = useMutation({
    mutationFn: (params: { documentId: string; versionId: string }) =>
      activateDocumentVersion(params),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: DOCUMENTS_QUERY_KEY });
      void queryClient.invalidateQueries({
        queryKey: ['documents', variables.documentId],
      });
    },
  });

  const hasActiveUploads = hasInProgressDocument(documentsQuery.data);
  const hadActiveUploadsRef = useRef(false);

  useEffect(() => {
    if (hadActiveUploadsRef.current && !hasActiveUploads) {
      void queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY });
    }
    hadActiveUploadsRef.current = hasActiveUploads;
  }, [hasActiveUploads, queryClient]);

  return {
    documents: documentsQuery.data ?? [],
    isLoading: documentsQuery.isLoading,
    hasActiveUploads,
    uploadMutation,
    deleteDocumentMutation,
    deleteVersionMutation,
    retryVersionMutation,
    activateVersionMutation,
  };
}

export function useDocumentDetail(documentId: string | null) {
  return useQuery({
    queryKey: ['documents', documentId],
    queryFn: () => fetchDocumentDetail(documentId!),
    enabled: Boolean(documentId),
  });
}
