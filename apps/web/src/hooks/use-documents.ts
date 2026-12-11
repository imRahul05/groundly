'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DOCUMENT_STATUSES, type DocumentItem } from '@verilens/shared';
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

function hasInProgressDocument(docs: DocumentItem[] | undefined): boolean {
  if (!docs) return false;
  return docs.some((doc) => {
    const status = doc.latestVersion?.status;
    return (
      status === DOCUMENT_STATUSES.QUEUED ||
      status === DOCUMENT_STATUSES.PARSING ||
      status === DOCUMENT_STATUSES.CHUNKING ||
      status === DOCUMENT_STATUSES.EMBEDDING
    );
  });
}

export function useDocuments(isAuthenticated: boolean) {
  const queryClient = useQueryClient();

  const documentsQuery = useQuery({
    queryKey: DOCUMENTS_QUERY_KEY,
    queryFn: fetchDocuments,
    enabled: isAuthenticated,
    refetchInterval: (query) =>
      hasInProgressDocument(query.state.data) ? 2000 : false,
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

  return {
    documents: documentsQuery.data ?? [],
    isLoading: documentsQuery.isLoading,
    hasActiveUploads: hasInProgressDocument(documentsQuery.data),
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
