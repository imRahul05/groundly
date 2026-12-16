'use client';

import { useEffect, useRef } from 'react';
import {
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  DOCUMENT_STATUSES,
  DOCUMENT_TEXT_WINDOW,
  type DocumentItem,
} from '@groundly/shared';
import { KEYS_QUERY_KEY } from '@/hooks/use-keys';
import {
  activateDocumentVersion,
  deleteDocument,
  deleteDocumentVersion,
  fetchDocumentDetail,
  fetchDocuments,
  fetchDocumentText,
  fetchOriginalFile,
  retryDocumentVersion,
  uploadDocumentFile,
  type DocumentTextPosition,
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

/** Text of one version, loaded in both directions from where reading starts. */
export function useDocumentText(
  documentId: string,
  start: DocumentTextPosition
) {
  return useInfiniteQuery({
    queryKey: ['documents', documentId, 'text', start],
    queryFn: ({ pageParam, signal }) =>
      fetchDocumentText(documentId, pageParam, signal),
    initialPageParam: start,
    getNextPageParam: (last): DocumentTextPosition | null => {
      const end = (last.segments.at(-1)?.chunkIndex ?? last.totalSegments) + 1;
      return end < last.totalSegments
        ? { versionId: last.versionId, from: end }
        : null;
    },
    getPreviousPageParam: (first): DocumentTextPosition | null => {
      const begin = first.segments[0]?.chunkIndex ?? 0;
      const from = Math.max(0, begin - DOCUMENT_TEXT_WINDOW);
      return begin > 0
        ? { versionId: first.versionId, from, limit: begin - from }
        : null;
    },
    // A version never changes once it is ready.
    staleTime: Infinity,
    retry: false,
  });
}

export function originalFileQuery(documentId: string, versionId: string) {
  return queryOptions({
    queryKey: ['documents', documentId, 'file', versionId],
    queryFn: ({ signal }) => fetchOriginalFile(documentId, versionId, signal),
    staleTime: Infinity,
    // Files can be 20 MB, so do not keep closed ones for long.
    gcTime: 60_000,
    retry: 1,
  });
}

export function useOriginalFile(documentId: string, versionId: string) {
  return useQuery(originalFileQuery(documentId, versionId));
}
