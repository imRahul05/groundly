'use client';

import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  DOCUMENT_STATUSES,
  type DocumentItem,
  type DocumentVersionItem,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { UPLOAD_ACCEPT, useDocumentUpload } from '@/hooks/use-document-upload';
import { useDocumentDetail, useDocuments } from '@/hooks/use-documents';
import { filterByQuery } from '@/lib/mention';
import { cn } from '@/lib/utils';
import { DocumentDrawer } from './document-drawer';
import { DocumentRow, getLibraryGroup, type LibraryFilter } from './library-rows';
import type { ScopedVersionTarget } from './version-diff-dialog';

const LIBRARY_TABS: ReadonlyArray<{ id: LibraryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'ready', label: 'Ready' },
  { id: 'processing', label: 'Processing' },
  { id: 'attention', label: 'Needs attention' },
];

interface DocumentLibraryProps {
  onAskAboutDocument: (doc: DocumentItem) => void;
  onAskAboutVersions: (versions: ScopedVersionTarget[], suggestedPrompt?: string) => void;
  onAskSuggestion: (question: string) => void;
  onOpenDocument: (
    doc: Pick<DocumentItem, 'id' | 'title'>,
    version: Pick<DocumentVersionItem, 'id' | 'versionNumber'>
  ) => void;
  /** A deleted document must also leave the chat's document limit. */
  onDocumentDeleted: (documentId: string) => void;
  /** The version may be the one shown in the source panel. */
  onVersionDeleted: (documentId: string, versionId: string) => void;
  /** Documents chosen for the next question, and how to change them. */
  selectedDocumentIds: string[];
  onToggleDocument: (documentId: string) => void;
  onClearDocuments: () => void;
  /** Start a new chat that uses only the chosen documents. */
  onAskSelected: () => void;
}

type PendingDeleteTarget =
  | { kind: 'document'; doc: DocumentItem }
  | {
      kind: 'version';
      documentId: string;
      docTitle: string;
      version: DocumentVersionItem;
    };

/** The Library page: upload, find and manage documents and their versions. */
export function DocumentLibrary({
  onAskAboutDocument,
  onAskAboutVersions,
  onAskSuggestion,
  onOpenDocument,
  onDocumentDeleted,
  onVersionDeleted,
  selectedDocumentIds,
  onToggleDocument,
  onClearDocuments,
  onAskSelected,
}: DocumentLibraryProps) {
  const docs = useDocuments(true);
  const { documents } = docs;
  const { uploadFiles, isUploading } = useDocumentUpload();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const [versionTargetId, setVersionTargetId] = useState<string | null>(null);
  const [inspectDocId, setInspectDocId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [busyVersionId, setBusyVersionId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(null);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');

  const shownDocuments = useMemo(
    () =>
      filterByQuery(documents, query).filter(
        (doc) => filter === 'all' || getLibraryGroup(doc) === filter
      ),
    [documents, query, filter]
  );
  const totals = useMemo(() => {
    let ready = 0;
    let processing = 0;
    let pages = 0;
    let passages = 0;
    let tables = 0;
    let failed = 0;
    let versions = 0;
    for (const doc of documents) {
      versions += doc.versionCount;
      if (doc.activeVersion) {
        ready += 1;
        pages += doc.activeVersion.pageCount;
        passages += doc.activeVersion.chunkCount;
        tables += doc.activeVersion.tableCount;
      }
      if (getLibraryGroup(doc) === 'attention') {
        failed += 1;
      }
      const status = doc.latestVersion?.status;
      if (
        status &&
        status !== DOCUMENT_STATUSES.READY &&
        status !== DOCUMENT_STATUSES.FAILED
      ) {
        processing += 1;
      }
    }
    return { ready, processing, pages, passages, tables, failed, versions };
  }, [documents]);

  const detailQuery = useDocumentDetail(inspectDocId);

  async function handleRetryVersion(
    documentId: string,
    versionId: string,
    versionNumber: number
  ) {
    setBusyVersionId(versionId);
    try {
      await docs.retryVersionMutation.mutateAsync({ documentId, versionId });
      toast.success(`Re-queued v${versionNumber} for parsing and indexing.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `Failed to retry v${versionNumber}`
      );
    } finally {
      setBusyVersionId(null);
    }
  }

  async function handleActivateVersion(
    documentId: string,
    versionId: string,
    versionNumber: number
  ) {
    setBusyVersionId(versionId);
    try {
      await docs.activateVersionMutation.mutateAsync({ documentId, versionId });
      toast.success(`Restored v${versionNumber} as the version that answers use.`);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : `Failed to restore v${versionNumber}`
      );
    } finally {
      setBusyVersionId(null);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    void uploadFiles(event.target.files);
    event.target.value = '';
  }

  function handleVersionFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (versionTargetId) {
      void uploadFiles(event.target.files, versionTargetId);
    }
    setVersionTargetId(null);
    event.target.value = '';
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setIsDragging(false);
    void uploadFiles(event.dataTransfer.files);
  }

  async function handleHardDelete(doc: DocumentItem) {
    try {
      await docs.deleteDocumentMutation.mutateAsync(doc.id);
      onDocumentDeleted(doc.id);
      if (inspectDocId === doc.id) {
        setInspectDocId(null);
      }
      toast.success(`"${doc.title}" and all its vectors were permanently deleted.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDelete) return;
    setIsConfirmingDelete(true);
    try {
      if (pendingDelete.kind === 'document') {
        await handleHardDelete(pendingDelete.doc);
      } else {
        await handleDeleteVersion(
          pendingDelete.documentId,
          pendingDelete.version.id,
          pendingDelete.version.versionNumber
        );
      }
      setPendingDelete(null);
    } finally {
      setIsConfirmingDelete(false);
    }
  }

  async function handleDeleteVersion(
    documentId: string,
    versionId: string,
    versionNumber: number
  ) {
    try {
      await docs.deleteVersionMutation.mutateAsync({ documentId, versionId });
      onVersionDeleted(documentId, versionId);
      toast.success(`Version v${versionNumber} was permanently deleted.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  const tabCount = (id: LibraryFilter) =>
    id === 'all'
      ? documents.length
      : id === 'ready'
        ? totals.ready
        : id === 'processing'
          ? totals.processing
          : totals.failed;
  const selectedCount = useMemo(() => {
    const existingIds = new Set(documents.map((d) => d.id));
    return selectedDocumentIds.filter((id) => existingIds.has(id)).length;
  }, [documents, selectedDocumentIds]);

  function openVersionPicker(documentId: string) {
    setVersionTargetId(documentId);
    versionInputRef.current?.click();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        onChange={handleFileChange}
        className="hidden"
        aria-label="Choose files to upload"
      />
      <input
        ref={versionInputRef}
        type="file"
        accept={UPLOAD_ACCEPT}
        onChange={handleVersionFileChange}
        className="hidden"
        aria-label="Choose the new version file"
      />

      <div className="hidden h-14 shrink-0 items-center border-b border-line px-4 lg:flex">
        <h1 className="truncate text-[15px] font-semibold">Library</h1>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1040px] px-4 pt-2 pb-10 sm:px-6">
          <div className="mt-2.5 mb-5 flex flex-wrap items-end gap-4">
            <div>
              <h2 className="text-[30px] leading-[1.1] font-semibold tracking-[-0.015em] max-lg:text-2xl">
                Library
              </h2>
              <p className="mt-1 text-muted-foreground">
                {totals.ready} of {documents.length}{' '}
                {documents.length === 1 ? 'document is' : 'documents are'} ready for answers.
              </p>
            </div>
            <span className="flex-1" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search documents"
              aria-label="Search documents"
              autoComplete="off"
              className="h-11 w-full rounded-[10px] border border-line2 bg-background px-3 text-base outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring/60 sm:h-10 sm:max-w-60 sm:text-sm"
            />
          </div>

          <p className="-mt-2 mb-[18px] flex flex-wrap gap-x-[18px] gap-y-1 text-[13.5px] text-muted-foreground">
            <span><b className="font-semibold text-foreground">{totals.pages.toLocaleString()}</b> pages</span>
            <span><b className="font-semibold text-foreground">{totals.passages.toLocaleString()}</b> passages</span>
            <span><b className="font-semibold text-foreground">{totals.tables.toLocaleString()}</b> {totals.tables === 1 ? 'table' : 'tables'}</span>
            <span><b className="font-semibold text-foreground">{totals.versions.toLocaleString()}</b> versions kept</span>
          </p>

          <button
            type="button"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              'flex w-full cursor-pointer items-center gap-4 rounded-2xl border-[1.5px] border-dashed px-5 py-[18px] text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
              isDragging
                ? 'border-foreground bg-sunk'
                : 'border-line2 hover:border-faint hover:bg-sunk'
            )}
          >
            <span className="grid size-[42px] shrink-0 place-items-center rounded-xl bg-sunk">
              {isUploading ? (
                <Loader2 aria-hidden="true" className="size-[18px] animate-spin motion-reduce:animate-none" />
              ) : (
                <Upload aria-hidden="true" className="size-[18px]" />
              )}
            </span>
            <span className="min-w-0">
              <b className="block font-medium">
                {isUploading ? 'Uploading files…' : 'Drop PDF, Word, CSV or Markdown files here, or click to upload'}
              </b>
              <small className="block text-[13px] text-faint">
                Up to 20 MB each. A file with the same name becomes a new version, and the old one stays live until it&apos;s ready.
              </small>
            </span>
          </button>

          <div
            role="tablist"
            aria-label="Show documents"
            className="mt-[22px] mb-2 flex gap-1 overflow-x-auto border-b border-line"
          >
            {LIBRARY_TABS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={filter === id}
                onClick={() => setFilter(id)}
                className="-mb-px h-11 shrink-0 border-b-2 border-transparent px-3 text-sm whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-selected:border-foreground aria-selected:font-medium aria-selected:text-foreground sm:h-[38px]"
              >
                {label}
                <span className="ml-1 text-[13px] font-normal text-faint">{tabCount(id)}</span>
              </button>
            ))}
          </div>

          {documents.length === 0 ? (
            <p className="px-2 py-5 text-faint">
              No documents yet. Upload your first file to start asking questions.
            </p>
          ) : shownDocuments.length === 0 ? (
            <p className="px-2 py-5 text-faint">
              {query.trim() ? 'No document matches that.' : 'Nothing here.'}
            </p>
          ) : (
            <ul className="flex flex-col">
              {shownDocuments.map((doc) => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  isSelected={selectedDocumentIds.includes(doc.id)}
                  onToggleSelected={(d) => onToggleDocument(d.id)}
                  onOpenDetails={(d) => setInspectDocId(d.id)}
                  onAsk={onAskAboutDocument}
                  onOpen={(d) => d.activeVersion && onOpenDocument(d, d.activeVersion)}
                  onNewVersion={(d) => openVersionPicker(d.id)}
                  onRetry={(d) =>
                    d.latestVersion &&
                    void handleRetryVersion(d.id, d.latestVersion.id, d.latestVersion.versionNumber)
                  }
                  onDelete={(d) => setPendingDelete({ kind: 'document', doc: d })}
                />
              ))}
            </ul>
          )}

          {selectedCount > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-[14px] bg-warn-soft px-3.5 py-2.5 text-sm">
              <span className="min-w-0 flex-1 text-foreground">
                {selectedCount} {selectedCount === 1 ? 'document' : 'documents'} selected. New questions will use only{' '}
                {selectedCount === 1 ? 'this one' : 'these'}.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={onClearDocuments}
                  className="h-11 shrink-0 rounded-lg px-2.5 text-[13px] font-medium text-foreground/80 hover:bg-background/50 sm:h-8"
                >
                  Clear
                </Button>
                <Button
                  type="button"
                  onClick={onAskSelected}
                  className="h-11 shrink-0 rounded-lg px-[11px] text-[13px] font-medium sm:h-8"
                >
                  Ask about {selectedCount === 1 ? 'it' : 'them'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <DocumentDrawer
        detail={inspectDocId ? (detailQuery.data ?? null) : null}
        isLoading={Boolean(inspectDocId) && detailQuery.isLoading}
        onClose={() => setInspectDocId(null)}
        busyVersionId={busyVersionId}
        onAsk={(question) => {
          onAskSuggestion(question);
          setInspectDocId(null);
        }}
        onAskAboutVersions={(versions, suggestedPrompt) => {
          setInspectDocId(null);
          onAskAboutVersions(versions, suggestedPrompt);
        }}
        onUploadVersion={openVersionPicker}
        onOpenVersion={(doc, version: DocumentVersionItem) => {
          setInspectDocId(null);
          onOpenDocument(doc, version);
        }}
        onMakeLive={(documentId, versionId, versionNumber) =>
          void handleActivateVersion(documentId, versionId, versionNumber)
        }
        onRetryVersion={(documentId, versionId, versionNumber) =>
          void handleRetryVersion(documentId, versionId, versionNumber)
        }
        onDeleteVersion={(doc, version) =>
          setPendingDelete({
            kind: 'version',
            documentId: doc.id,
            docTitle: doc.title,
            version,
          })
        }
        onDeleteDocument={(doc: DocumentItem) =>
          setPendingDelete({ kind: 'document', doc })
        }
      />

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !isConfirmingDelete) {
            setPendingDelete(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {pendingDelete?.kind === 'version'
                ? `Delete version v${pendingDelete.version.versionNumber}?`
                : 'Delete document?'}
            </DialogTitle>
            <DialogDescription>
              {pendingDelete?.kind === 'version' ? (
                <>
                  This will permanently remove{' '}
                  <strong className="font-medium text-foreground">
                    v{pendingDelete.version.versionNumber}
                  </strong>{' '}
                  of{' '}
                  <strong className="font-medium text-foreground">
                    {pendingDelete.docTitle}
                  </strong>{' '}
                  and all its indexed passages.
                  {pendingDelete.version.isActive &&
                    ' This version is currently live in answers — another ready version will be promoted if available.'}
                </>
              ) : pendingDelete?.kind === 'document' ? (
                <>
                  This will permanently delete{' '}
                  <strong className="font-medium text-foreground">
                    {pendingDelete.doc.title}
                  </strong>{' '}
                  along with all its versions, uploaded files, and indexed passages. This cannot be undone.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isConfirmingDelete}
              onClick={() => setPendingDelete(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isConfirmingDelete}
              onClick={() => void handleConfirmDelete()}
            >
              {isConfirmingDelete ? (
                <Loader2 aria-hidden="true" className="mr-1.5 size-4 animate-spin" />
              ) : null}
              {pendingDelete?.kind === 'version' ? 'Delete version' : 'Delete document'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
