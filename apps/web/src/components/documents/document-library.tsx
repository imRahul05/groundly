'use client';

import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  GitBranch,
  History,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DOCUMENT_STATUSES,
  type DocumentItem,
  type DocumentStatus,
  type DocumentVersionItem,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { UPLOAD_ACCEPT, useDocumentUpload } from '@/hooks/use-document-upload';
import { useDocumentDetail, useDocuments } from '@/hooks/use-documents';
import { filterByQuery } from '@/lib/mention';
import { getReadingProgress } from '@/lib/document-progress';

type LibraryFilter = 'all' | 'ready' | 'processing' | 'attention';

const LIBRARY_FILTERS: ReadonlyArray<{ id: LibraryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'ready', label: 'Ready' },
  { id: 'processing', label: 'Processing' },
  { id: 'attention', label: 'Needs attention' },
];

/** Which filter a document falls under; one with a new version still being read counts as processing. */
function getLibraryGroup(doc: DocumentItem): Exclude<LibraryFilter, 'all'> {
  const status = doc.latestVersion?.status;
  if (status && getReadingProgress(status)) return 'processing';
  if (doc.activeVersion) return 'ready';
  return 'attention';
}

function LibraryStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-card/70 px-3 py-2.5">
      <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate font-mono text-sm text-foreground tabular-nums">
        {value}
      </dd>
    </div>
  );
}

/** A new upload's way to ready: four short segments and the step it is on. */
function ReadingSteps({
  versionNumber,
  status,
}: {
  versionNumber: number;
  status: DocumentStatus;
}) {
  const progress = getReadingProgress(status);
  if (!progress) return null;
  return (
    <div className="mt-2.5 rounded-lg bg-muted/60 px-2.5 py-2">
      <div className="flex items-center justify-between gap-2 text-[11.5px]">
        <span className="flex min-w-0 items-center gap-1.5 text-foreground/85">
          <Loader2
            aria-hidden="true"
            className="size-3 shrink-0 animate-spin motion-reduce:animate-none"
          />
          <span className="truncate">
            v{versionNumber}: {progress.label}
          </span>
        </span>
        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
          step {progress.step} of {progress.total}
        </span>
      </div>
      <div aria-hidden="true" className="mt-1.5 grid grid-cols-4 gap-1">
        {Array.from({ length: progress.total }, (_, index) => (
          <span
            key={index}
            className={`h-1 rounded-full ${
              index < progress.step - 1
                ? 'bg-stage-search'
                : index === progress.step - 1
                  ? 'animate-pulse bg-stage-search/60 motion-reduce:animate-none'
                  : 'bg-border'
            }`}
          />
        ))}
      </div>
    </div>
  );
}

interface DocumentLibraryProps {
  onAskAboutDocument: (doc: DocumentItem) => void;
  onAskSuggestion: (question: string) => void;
  onOpenDocument: (
    doc: Pick<DocumentItem, 'id' | 'title'>,
    version: Pick<DocumentVersionItem, 'id' | 'versionNumber'>
  ) => void;
  /** A deleted document must also leave the chat's document limit. */
  onDocumentDeleted: (documentId: string) => void;
  /** The version may be the one shown in the source panel. */
  onVersionDeleted: (documentId: string, versionId: string) => void;
}

/** The Library page: upload, find and manage documents and their versions. */
export function DocumentLibrary({
  onAskAboutDocument,
  onAskSuggestion,
  onOpenDocument,
  onDocumentDeleted,
  onVersionDeleted,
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
    for (const doc of documents) {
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
    return { ready, processing, pages, passages, tables, failed };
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

  async function handleDeleteVersion(documentId: string, versionId: string) {
    try {
      await docs.deleteVersionMutation.mutateAsync({ documentId, versionId });
      onVersionDeleted(documentId, versionId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6">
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

        <header className="space-y-1">
          <h1 className="text-lg font-semibold tracking-tight">Library</h1>
          <p className="font-prose text-[13px] text-muted-foreground">
            Everything Groundly can answer from. Same filename adds a new
            version.
          </p>
        </header>

        <button
          type="button"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`flex w-full flex-col items-center rounded-xl border border-dashed p-5 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 ${
            isDragging
              ? 'border-foreground bg-muted'
              : 'border-border/90 bg-card/60 hover:border-foreground/40 hover:bg-card'
          }`}
        >
          <span className="mb-2 flex size-9 items-center justify-center rounded-full bg-muted">
            {isUploading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4 text-foreground/80" />
            )}
          </span>
          <span className="text-sm font-medium">Drop files here or choose them</span>
          <span className="mt-0.5 font-prose text-xs text-muted-foreground">
            PDF, DOCX, CSV, Markdown or text · up to 20 MB each
          </span>
        </button>

        {documents.length > 0 && (
          <div className="space-y-2">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search documents"
                aria-label="Search documents"
                className="h-11 w-full rounded-lg border border-border bg-background pr-3 pl-9 font-prose text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 sm:h-9 sm:text-sm"
              />
            </div>
            <dl className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
              <LibraryStat
                label="Ready"
                value={`${totals.ready} of ${documents.length}`}
              />
              <LibraryStat label="Pages" value={totals.pages.toLocaleString()} />
              <LibraryStat
                label="Passages"
                value={totals.passages.toLocaleString()}
              />
              <LibraryStat label="Tables" value={totals.tables.toLocaleString()} />
            </dl>
            <div
              role="group"
              aria-label="Show documents"
              className="flex flex-wrap gap-1 pt-1"
            >
              {LIBRARY_FILTERS.map(({ id, label }) => {
                const count =
                  id === 'all'
                    ? documents.length
                    : id === 'ready'
                      ? totals.ready
                      : id === 'processing'
                        ? totals.processing
                        : totals.failed;
                if (id !== 'all' && count === 0 && filter !== id) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={filter === id}
                    onClick={() => setFilter(id)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border/80 px-3 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background sm:h-7"
                  >
                    {label}
                    <span className="font-mono text-[10.5px] tabular-nums opacity-70">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {documents.length === 0 ? (
          <div className="rounded-xl border border-border/60 bg-card/50 p-6 text-center font-prose text-sm text-muted-foreground">
            No documents yet. Upload your first file to start asking questions.
          </div>
        ) : shownDocuments.length === 0 ? (
          <p className="py-6 text-center font-prose text-sm text-muted-foreground">
            {query.trim()
              ? <>No document title matches &ldquo;{query.trim()}&rdquo;.</>
              : 'No documents in this group right now.'}
          </p>
        ) : (
          <ul className="space-y-2.5">
                {shownDocuments.map((doc) => {
                  const latest = doc.latestVersion;
                  const active = doc.activeVersion;
                    const isProcessing =
                    latest &&
                    latest.status !== DOCUMENT_STATUSES.READY &&
                    latest.status !== DOCUMENT_STATUSES.FAILED;

                  return (
                    <li
                      key={doc.id}
                      className="rounded-xl border border-border/70 bg-card/70 p-3.5 transition-colors hover:border-border"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {doc.title}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          {active && (
                            <Badge
                              variant="secondary"
                              className="h-5 px-1.5 font-mono text-[10px]"
                            >
                              v{active.versionNumber} active
                            </Badge>
                          )}
                          {active && (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {active.pageCount} {active.pageCount === 1 ? 'page' : 'pages'}
                              {` · ${active.chunkCount} passages`}
                              {active.tableCount > 0 &&
                                ` · ${active.tableCount} ${active.tableCount === 1 ? 'table' : 'tables'}`}
                              {doc.versionCount > 1 && ` · ${doc.versionCount} versions`}
                            </span>
                          )}
                          {!active &&
                            !isProcessing &&
                            latest?.status !== DOCUMENT_STATUSES.FAILED && (
                              <Badge
                                variant="outline"
                                className="h-5 px-1.5 font-mono text-[10px] text-warn"
                              >
                                No active version
                              </Badge>
                            )}
                        </div>
                      </div>

                      {isProcessing && latest && (
                        <ReadingSteps
                          versionNumber={latest.versionNumber}
                          status={latest.status}
                        />
                      )}

                      {latest?.status === DOCUMENT_STATUSES.FAILED && (
                        <div className="mt-2 flex items-start justify-between gap-2 rounded-md bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
                          <div className="flex items-start gap-1.5 min-w-0">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                            <span className="line-clamp-2">
                              {latest.errorMessage ?? 'Processing failed'}
                            </span>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busyVersionId === latest.id}
                            onClick={() =>
                              void handleRetryVersion(
                                doc.id,
                                latest.id,
                                latest.versionNumber
                              )
                            }
                            className="h-6 shrink-0 border-destructive/30 bg-background/80 px-2 text-[10px] text-destructive hover:bg-destructive hover:text-destructive-foreground"
                          >
                            {busyVersionId === latest.id ? (
                              <Loader2 className="mr-1 h-2.5 w-2.5 animate-spin" />
                            ) : (
                              <RotateCcw className="mr-1 h-2.5 w-2.5" />
                            )}
                            Retry
                          </Button>
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-1 border-t border-border/50 pt-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {active && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => onAskAboutDocument(doc)}
                              className="h-9 gap-1.5 px-2.5 text-xs sm:h-7"
                            >
                              <MessageSquare className="size-3.5" />
                              Ask about this
                            </Button>
                          )}
                          {active && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => onOpenDocument(doc, active)}
                              aria-label={`Open ${doc.title}`}
                              className="h-9 px-2 text-xs text-muted-foreground hover:text-foreground sm:h-7"
                            >
                              <BookOpen className="mr-1 h-3 w-3" />
                              Open
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setInspectDocId(doc.id)}
                            className="h-9 px-2 text-xs text-muted-foreground hover:text-foreground sm:h-7"
                          >
                            <History className="mr-1 h-3 w-3" />
                            Versions
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setVersionTargetId(doc.id);
                              versionInputRef.current?.click();
                            }}
                            className="h-9 px-2 text-xs text-muted-foreground hover:text-foreground sm:h-7"
                          >
                            <RefreshCw className="mr-1 h-3 w-3" />
                            New version
                          </Button>
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => void handleHardDelete(doc)}
                          className="size-9 text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:size-7"
                          aria-label={`Delete ${doc.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
          </ul>
        )}
      </div>

      {/* Document Overview & Version History Sheet */}
      <Sheet
        open={Boolean(inspectDocId)}
        onOpenChange={(open) => !open && setInspectDocId(null)}
      >
        <SheetContent className="overflow-y-auto p-0 data-[side=right]:w-[92vw] data-[side=right]:sm:max-w-lg data-[side=right]:lg:max-w-xl">
          {detailQuery.isLoading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : detailQuery.data ? (
            <div className="space-y-5 px-5 py-5 sm:px-6 sm:py-6">
              <SheetHeader className="p-0 pr-8 text-left">
                <SheetTitle className="text-base">
                  {detailQuery.data.title}
                </SheetTitle>
                <SheetDescription className="font-mono text-xs">
                  {detailQuery.data.canonicalFilename} ·{' '}
                  {detailQuery.data.versionCount} version(s)
                </SheetDescription>
              </SheetHeader>

              {detailQuery.data.activeVersion?.summary && (
                <div className="rounded-xl border border-border/80 bg-muted/35 p-3.5 space-y-2">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    AI Document Orientation
                  </p>
                  <p className="text-xs leading-relaxed text-foreground/90">
                    {detailQuery.data.activeVersion.summary}
                  </p>
                  {detailQuery.data.activeVersion.suggestedQuestions.length > 0 && (
                    <div className="space-y-1.5 pt-2">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        Suggested questions:
                      </p>
                      {detailQuery.data.activeVersion.suggestedQuestions.map(
                        (q, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              onAskSuggestion(q);
                              setInspectDocId(null);
                            }}
                            className="block w-full rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-left text-xs hover:border-foreground/40"
                          >
                            {q}
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold">
                    <GitBranch className="h-3.5 w-3.5" />
                    Version Timeline
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setVersionTargetId(detailQuery.data.id);
                      versionInputRef.current?.click();
                    }}
                    className="h-7 text-xs"
                  >
                    <Upload className="mr-1.5 h-3 w-3" />
                    Upload v{detailQuery.data.versionCount + 1}
                  </Button>
                </div>

                <div className="space-y-2">
                  {detailQuery.data.versions.map((ver) => (
                    <div
                      key={ver.id}
                      className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                        ver.isActive
                          ? 'border-foreground/40 bg-muted/40'
                          : 'border-border/70 bg-card/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold">
                            v{ver.versionNumber}
                          </span>
                          <Badge
                            variant={ver.isActive ? 'default' : 'secondary'}
                            className="h-4 px-1.5 font-mono text-[10px]"
                          >
                            {ver.isActive ? 'Active' : ver.status}
                          </Badge>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {ver.parserUsed}
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          {ver.status === DOCUMENT_STATUSES.READY && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Open version ${ver.versionNumber}`}
                              onClick={() => {
                                setInspectDocId(null);
                                onOpenDocument(detailQuery.data, ver);
                              }}
                              className="h-6 px-2 text-[10px]"
                            >
                              <BookOpen className="mr-1 h-2.5 w-2.5" />
                              Open
                            </Button>
                          )}
                          {!ver.isActive &&
                            ver.status === DOCUMENT_STATUSES.READY && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busyVersionId === ver.id}
                                onClick={() =>
                                  void handleActivateVersion(
                                    detailQuery.data.id,
                                    ver.id,
                                    ver.versionNumber
                                  )
                                }
                                className="h-6 px-2 text-[10px]"
                              >
                                {busyVersionId === ver.id ? (
                                  <Loader2 className="mr-1 h-2.5 w-2.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="mr-1 h-2.5 w-2.5" />
                                )}
                                Restore
                              </Button>
                            )}

                          {ver.status === DOCUMENT_STATUSES.FAILED && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busyVersionId === ver.id}
                              onClick={() =>
                                void handleRetryVersion(
                                  detailQuery.data.id,
                                  ver.id,
                                  ver.versionNumber
                                )
                              }
                              className="h-6 border-destructive/30 px-2 text-[10px] text-destructive hover:bg-destructive hover:text-destructive-foreground"
                            >
                              {busyVersionId === ver.id ? (
                                <Loader2 className="mr-1 h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <RotateCcw className="mr-1 h-2.5 w-2.5" />
                              )}
                              Retry
                            </Button>
                          )}

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              void handleDeleteVersion(detailQuery.data.id, ver.id)
                            }
                            aria-label={`Delete version ${ver.versionNumber}`}
                            className="size-9 text-muted-foreground hover:text-destructive sm:size-7"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>

                      {ver.status === DOCUMENT_STATUSES.FAILED &&
                        ver.errorMessage && (
                          <p className="text-[11px] text-destructive/90 line-clamp-2">
                            {ver.errorMessage}
                          </p>
                        )}

                      <div className="flex items-center gap-3 font-mono text-[10px] text-muted-foreground">
                        <span>{ver.pageCount} pages</span>
                        <span>{ver.chunkCount} chunks</span>
                        <span>{ver.tableCount} tables</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-2.5 w-2.5" />
                          {new Date(ver.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
