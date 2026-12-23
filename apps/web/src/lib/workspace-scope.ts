import type { DocumentItem, ScopedVersionRef } from '@groundly/shared';

export const VERSION_SCOPE_PREFIX = 'ver:';

export interface ScopedChipItem {
  id: string;
  title: string;
}

export interface ChatScopePayload {
  documentIds: string[] | undefined;
  versionIds: string[] | undefined;
}

export function encodeVersionChipId(versionId: string): string {
  return `${VERSION_SCOPE_PREFIX}${versionId}`;
}

export function decodeVersionChipId(chipId: string): string | null {
  if (!chipId.startsWith(VERSION_SCOPE_PREFIX)) {
    return null;
  }
  const versionId = chipId.slice(VERSION_SCOPE_PREFIX.length).trim();
  return versionId.length > 0 ? versionId : null;
}

export function dedupeScopedVersions(
  versions: readonly ScopedVersionRef[]
): ScopedVersionRef[] {
  const seen = new Set<string>();
  const result: ScopedVersionRef[] = [];
  for (const version of versions) {
    if (seen.has(version.versionId)) continue;
    seen.add(version.versionId);
    result.push(version);
  }
  return result;
}

export function buildScopedChipItems(
  documents: readonly Pick<DocumentItem, 'id' | 'title'>[],
  selectedDocIds: readonly string[],
  selectedVersions: readonly ScopedVersionRef[]
): ScopedChipItem[] {
  const docItems = documents
    .filter((doc) => selectedDocIds.includes(doc.id))
    .map((doc) => ({ id: doc.id, title: doc.title }));

  const versionItems = selectedVersions.map((ver) => ({
    id: encodeVersionChipId(ver.versionId),
    title: `${ver.documentTitle} · v${ver.versionNumber}`,
  }));

  return [...docItems, ...versionItems];
}

export function buildChatScopePayload(
  documents: readonly Pick<DocumentItem, 'id'>[],
  isDocumentsLoading: boolean,
  selectedDocIds: readonly string[],
  selectedVersions: readonly ScopedVersionRef[]
): ChatScopePayload {
  const existingDocIds = new Set(documents.map((doc) => doc.id));

  // Filter out versions whose parent document has been deleted (once loaded).
  const validVersions = isDocumentsLoading
    ? selectedVersions
    : selectedVersions.filter((ver) => existingDocIds.has(ver.documentId));

  if (validVersions.length > 0) {
    return {
      documentIds: undefined,
      versionIds: validVersions.map((ver) => ver.versionId),
    };
  }

  const validDocIds = isDocumentsLoading
    ? [...selectedDocIds]
    : selectedDocIds.filter((id) => existingDocIds.has(id));

  return {
    documentIds: validDocIds.length > 0 ? validDocIds : undefined,
    versionIds: undefined,
  };
}

export function pruneVersionsForDocument(
  versions: readonly ScopedVersionRef[],
  documentId: string
): ScopedVersionRef[] {
  return versions.filter((ver) => ver.documentId !== documentId);
}

export function pruneVersionById(
  versions: readonly ScopedVersionRef[],
  versionId: string
): ScopedVersionRef[] {
  return versions.filter((ver) => ver.versionId !== versionId);
}
