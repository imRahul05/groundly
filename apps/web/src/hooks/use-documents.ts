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
  type DocumentPage,
} from '@groundly/shared';
import { KEYS_QUERY_KEY } from '@/hooks/use-keys';
import {
  activateDocumentVersion,
  deleteDocument,
  deleteDocumentVersion,
  fetchDocumentDetail,
  fetchDocumentOutline,
  fetchChunkDetail,
  fetchDocuments,
  fetchDocumentText,
  fetchDocumentVersionDiff,
  fetchOriginalFile,
  retryDocumentVersion,
  uploadDocumentFile,
  type DocumentStart,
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

export function useDocumentOutline(documentId: string, start: DocumentStart) {
  return useQuery({
    queryKey: ['documents', documentId, 'outline', start],
    queryFn: ({ signal }) => fetchDocumentOutline(documentId, start, signal),
    // A version never changes once it is ready.
    staleTime: Infinity,
    retry: false,
  });
}

/**
 * Full text of one cited passage. Saved chat history sends only excerpts, so
 * the text is read when a passage is opened, and only if `enabled`.
 */
export function useChunkText(params: {
  documentId: string;
  chunkId: string;
  enabled: boolean;
}) {
  const { documentId, chunkId, enabled } = params;
  return useQuery({
    queryKey: ['documents', documentId, 'chunk', chunkId],
    queryFn: () => fetchChunkDetail(documentId, chunkId),
    select: (chunk) => chunk.content,
    enabled,
    // A chunk's text never changes; a new version has new chunks.
    staleTime: Infinity,
    retry: false,
  });
}

export function useDocumentVersionDiff(params: {
  documentId: string | null;
  fromVersionId: string | null;
  toVersionId: string | null;
  enabled: boolean;
}) {
  const { documentId, fromVersionId, toVersionId, enabled } = params;
  const canQuery =
    enabled &&
    Boolean(documentId) &&
    Boolean(fromVersionId) &&
    Boolean(toVersionId) &&
    fromVersionId !== toVersionId;

  return useQuery({
    queryKey: ['documents', documentId, 'diff', fromVersionId, toVersionId],
    queryFn: ({ signal }) =>
      fetchDocumentVersionDiff(
        {
          documentId: documentId ?? '',
          fromVersionId: fromVersionId ?? '',
          toVersionId: toVersionId ?? '',
        },
        signal
      ),
    enabled: canQuery,
    staleTime: Infinity,
    retry: false,
  });
}

/** Passages shown above a cited one in a page too long to load at once. */
const PASSAGES_BEFORE_FOCUS = 8;

/** Text of one page, loaded in both directions from where reading starts. */
export function useDocumentPageText(params: {
  documentId: string;
  versionId: string;
  page: DocumentPage;
  /** Index of the cited passage, when it is on this page. */
  focusIndex: number | null;
}) {
  const { documentId, versionId, page, focusIndex } = params;
  const pageEnd = page.lastIndex + 1;
  const from =
    focusIndex === null || pageEnd - page.firstIndex <= DOCUMENT_TEXT_WINDOW
      ? page.firstIndex
      : Math.max(page.firstIndex, focusIndex - PASSAGES_BEFORE_FOCUS);

  return useInfiniteQuery({
    queryKey: ['documents', documentId, 'text', versionId, page.firstIndex, from],
    queryFn: ({ pageParam, signal }) =>
      fetchDocumentText(
        {
          documentId,
          versionId,
          from: pageParam.from,
          limit: pageParam.to - pageParam.from,
        },
        signal
      ),
    initialPageParam: {
      from,
      to: Math.min(pageEnd, from + DOCUMENT_TEXT_WINDOW),
    },
    getNextPageParam: (_last, _all, { to }) =>
      to < pageEnd
        ? { from: to, to: Math.min(pageEnd, to + DOCUMENT_TEXT_WINDOW) }
        : null,
    getPreviousPageParam: (_first, _all, range) =>
      range.from > page.firstIndex
        ? {
            from: Math.max(page.firstIndex, range.from - DOCUMENT_TEXT_WINDOW),
            to: range.from,
          }
        : null,
    staleTime: Infinity,
    retry: 1,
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
