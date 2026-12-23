'use client';

import { useMemo, useState } from 'react';
import type { DocumentItem, ScopedVersionRef } from '@groundly/shared';
import {
  buildChatScopePayload,
  buildScopedChipItems,
  decodeVersionChipId,
  dedupeScopedVersions,
  pruneVersionById,
  pruneVersionsForDocument,
  type ChatScopePayload,
  type ScopedChipItem,
} from '@/lib/workspace-scope';

export interface WorkspaceScopeController {
  selectedDocIds: string[];
  selectedVersions: ScopedVersionRef[];
  scopedChips: ScopedChipItem[];
  toggleScopeItem: (id: string) => void;
  mentionDocument: (docId: string) => void;
  selectDocumentOnly: (docId: string) => void;
  selectAllDocuments: (docIds: string[]) => void;
  pinVersions: (versions: ScopedVersionRef[]) => void;
  clearAll: () => void;
  restoreFromConversation: (params: {
    documentIds: string[];
    versions: ScopedVersionRef[];
  }) => void;
  pruneDeletedDocument: (documentId: string) => void;
  pruneDeletedVersion: (documentId: string) => void;
  getChatPayload: (isDocumentsLoading: boolean) => ChatScopePayload;
}

/**
 * Manages the active chat's document & version scope cleanly outside the
 * WorkspaceShell presentation layer.
 */
export function useWorkspaceScope(
  documents: readonly DocumentItem[]
): WorkspaceScopeController {
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [selectedVersions, setSelectedVersions] = useState<ScopedVersionRef[]>(
    []
  );

  const scopedChips = useMemo(
    () => buildScopedChipItems(documents, selectedDocIds, selectedVersions),
    [documents, selectedDocIds, selectedVersions]
  );

  function toggleScopeItem(id: string) {
    const versionId = decodeVersionChipId(id);
    if (versionId !== null) {
      setSelectedVersions((prev) => pruneVersionById(prev, versionId));
      return;
    }
    setSelectedDocIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function mentionDocument(docId: string) {
    setSelectedVersions([]);
    setSelectedDocIds((prev) => (prev.includes(docId) ? prev : [...prev, docId]));
  }

  function selectDocumentOnly(docId: string) {
    setSelectedVersions([]);
    setSelectedDocIds([docId]);
  }

  function selectAllDocuments(docIds: string[]) {
    setSelectedVersions([]);
    setSelectedDocIds(docIds);
  }

  function pinVersions(versions: ScopedVersionRef[]) {
    setSelectedDocIds([]);
    setSelectedVersions(dedupeScopedVersions(versions));
  }

  function clearAll() {
    setSelectedDocIds([]);
    setSelectedVersions([]);
  }

  function restoreFromConversation(params: {
    documentIds: string[];
    versions: ScopedVersionRef[];
  }) {
    const restoredVersions = dedupeScopedVersions(params.versions);
    if (restoredVersions.length > 0) {
      setSelectedDocIds([]);
      setSelectedVersions(restoredVersions);
      return;
    }
    setSelectedVersions([]);
    setSelectedDocIds(params.documentIds);
  }

  function pruneDeletedDocument(documentId: string) {
    setSelectedDocIds((prev) => prev.filter((id) => id !== documentId));
    setSelectedVersions((prev) => pruneVersionsForDocument(prev, documentId));
  }

  function pruneDeletedVersion(documentId: string) {
    setSelectedVersions((prev) => pruneVersionsForDocument(prev, documentId));
  }

  function getChatPayload(isDocumentsLoading: boolean): ChatScopePayload {
    return buildChatScopePayload(
      documents,
      isDocumentsLoading,
      selectedDocIds,
      selectedVersions
    );
  }

  return {
    selectedDocIds,
    selectedVersions,
    scopedChips,
    toggleScopeItem,
    mentionDocument,
    selectDocumentOnly,
    selectAllDocuments,
    pinVersions,
    clearAll,
    restoreFromConversation,
    pruneDeletedDocument,
    pruneDeletedVersion,
    getChatPayload,
  };
}
