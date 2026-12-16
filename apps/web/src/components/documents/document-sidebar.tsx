'use client';

import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  GitBranch,
  History,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DOCUMENT_STATUSES,
  type ConversationSummary,
  type DocumentItem,
  type DocumentVersionItem,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useDocumentDetail } from '@/hooks/use-documents';

interface DocumentSidebarProps {
  documents: DocumentItem[];
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  loadingConversationId?: string | null;
  selectedDocumentIds: string[];
  onToggleSelectDocument: (documentId: string) => void;
  onUploadFile: (params: { file: File; targetDocumentId?: string }) => Promise<{
    isNewVersion: boolean;
    versionNumber: number;
    deduplicated?: boolean;
  }>;
  onDeleteDocument: (documentId: string) => Promise<void>;
  onDeleteVersion: (params: {
    documentId: string;
    versionId: string;
  }) => Promise<void>;
  onRetryVersion: (params: {
    documentId: string;
    versionId: string;
  }) => Promise<void>;
  onActivateVersion: (params: {
    documentId: string;
    versionId: string;
  }) => Promise<void>;
  onSelectConversation: (conversationId: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onAskSuggestion: (question: string) => void;
  onOpenDocument: (
    doc: Pick<DocumentItem, 'id' | 'title'>,
    version: Pick<DocumentVersionItem, 'id' | 'versionNumber'>
  ) => void;
  isUploading: boolean;
}

export function DocumentSidebar({
  documents,
  conversations,
  activeConversationId,
  loadingConversationId = null,
  selectedDocumentIds,
  onToggleSelectDocument,
  onUploadFile,
  onDeleteDocument,
  onDeleteVersion,
  onRetryVersion,
  onActivateVersion,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onAskSuggestion,
  onOpenDocument,
  isUploading,
}: DocumentSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const [versionTargetId, setVersionTargetId] = useState<string | null>(null);
  const [inspectDocId, setInspectDocId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [busyVersionId, setBusyVersionId] = useState<string | null>(null);

  const detailQuery = useDocumentDetail(inspectDocId);

  async function processSelectedFiles(
    files: FileList | null,
    targetDocumentId?: string
  ) {
    if (!files || files.length === 0) return;

    for (const file of Array.from(files)) {
      try {
        const res = await onUploadFile({ file, targetDocumentId });
        if (res.deduplicated) {
          toast.info(
            `File matches the active v${res.versionNumber} — already indexed (no duplicate created).`
          );
        } else if (res.isNewVersion) {
          toast.success(
            `Uploaded v${res.versionNumber} of "${file.name}". Previous version remains active until indexing completes.`
          );
        } else {
          toast.success(`Uploaded "${file.name}". Parsing and indexing started.`);
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : `Failed to upload ${file.name}`
        );
      }
    }
  }

  async function handleRetryVersion(
    documentId: string,
    versionId: string,
    versionNumber: number
  ) {
    setBusyVersionId(versionId);
    try {
      await onRetryVersion({ documentId, versionId });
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
      await onActivateVersion({ documentId, versionId });
      toast.success(`Switched active RAG index to v${versionNumber}.`);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : `Failed to activate v${versionNumber}`
      );
    } finally {
      setBusyVersionId(null);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    void processSelectedFiles(event.target.files);
    event.target.value = '';
  }

  function handleVersionFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (versionTargetId) {
      void processSelectedFiles(event.target.files, versionTargetId);
    }
    setVersionTargetId(null);
    event.target.value = '';
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    void processSelectedFiles(event.dataTransfer.files);
  }

  async function handleHardDelete(doc: DocumentItem) {
    try {
      await onDeleteDocument(doc.id);
      if (inspectDocId === doc.id) {
        setInspectDocId(null);
      }
      toast.success(`"${doc.title}" and all its vectors were permanently deleted.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <aside className="flex h-full w-full flex-col border-r border-border/70 bg-muted/20">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.md,.txt,.csv"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={versionInputRef}
        type="file"
        accept=".pdf,.docx,.md,.txt,.csv"
        onChange={handleVersionFileChange}
        className="hidden"
      />

      <Tabs defaultValue="documents" className="flex h-full flex-col">
        <div className="border-b border-border/70 px-3 pt-3 pb-2">
          <TabsList className="grid w-full grid-cols-2 h-8">
            <TabsTrigger value="documents" className="text-xs gap-1.5">
              <FileText className="h-3.5 w-3.5" />
              Documents ({documents.length})
            </TabsTrigger>
            <TabsTrigger value="chats" className="text-xs gap-1.5">
              <MessageSquare className="h-3.5 w-3.5" />
              Chats ({conversations.length})
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent
          value="documents"
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="p-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border border-dashed p-3.5 text-center transition-colors ${
                isDragging
                  ? 'border-foreground bg-muted'
                  : 'border-border/90 bg-card/60 hover:border-foreground/40 hover:bg-card'
              }`}
            >
              <div className="mx-auto mb-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                {isUploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4 text-foreground/80" />
                )}
              </div>
              <p className="text-xs font-medium">
                Drop PDF, DOCX, CSV, or MD
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Same filename auto-creates v2 · Max 20 MB
              </p>
            </div>
          </div>

          <ScrollArea className="flex-1 px-3 pb-4">
            {documents.length === 0 ? (
              <div className="rounded-xl border border-border/60 bg-card/50 p-5 text-center text-xs text-muted-foreground">
                No documents uploaded yet. Upload your first file to start
                grounded Q&A.
              </div>
            ) : (
              <div className="space-y-2">
                {documents.map((doc) => {
                  const latest = doc.latestVersion;
                  const active = doc.activeVersion;
                  const isSelected = selectedDocumentIds.includes(doc.id);
                  const isProcessing =
                    latest &&
                    latest.status !== DOCUMENT_STATUSES.READY &&
                    latest.status !== DOCUMENT_STATUSES.FAILED;

                  return (
                    <div
                      key={doc.id}
                      className={`group rounded-xl border p-3 transition-colors ${
                        isSelected
                          ? 'border-foreground/50 bg-card shadow-xs'
                          : 'border-border/70 bg-card/70 hover:border-border'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleSelectDocument(doc.id)}
                          className="flex items-start gap-2 text-left min-w-0 flex-1"
                        >
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${
                              isSelected
                                ? 'border-foreground bg-foreground text-background'
                                : 'border-border bg-background'
                            }`}
                          >
                            {isSelected && <Check className="h-3 w-3" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-foreground">
                              {doc.title}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {active && (
                                <Badge
                                  variant="secondary"
                                  className="h-4 px-1.5 font-mono text-[10px]"
                                >
                                  v{active.versionNumber} active
                                </Badge>
                              )}
                              {active && active.tableCount > 0 && (
                                <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                  <Table2 className="h-2.5 w-2.5" />
                                  {active.tableCount}t
                                </span>
                              )}
                              {active && (
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  {active.pageCount}p · {active.chunkCount}ch
                                </span>
                              )}
                              {!active &&
                                !isProcessing &&
                                latest?.status !== DOCUMENT_STATUSES.FAILED && (
                                  <Badge
                                    variant="outline"
                                    className="h-4 px-1.5 font-mono text-[10px] text-amber-700 dark:text-amber-400"
                                  >
                                    No active version
                                  </Badge>
                                )}
                            </div>
                          </div>
                        </button>
                      </div>

                      {isProcessing && latest && (
                        <div className="mt-2 flex items-center gap-1.5 rounded-md bg-muted/70 px-2 py-1 font-mono text-[10px] text-foreground/80">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>
                            v{latest.versionNumber}: {latest.status}…
                          </span>
                        </div>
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

                      <div className="mt-2.5 flex items-center justify-between gap-1 border-t border-border/50 pt-2">
                        <div className="flex items-center gap-1">
                          {active && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => onOpenDocument(doc, active)}
                              aria-label={`Open ${doc.title}`}
                              className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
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
                            className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            <History className="mr-1 h-3 w-3" />
                            Details
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setVersionTargetId(doc.id);
                              versionInputRef.current?.click();
                            }}
                            className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            <RefreshCw className="mr-1 h-3 w-3" />
                            New ver
                          </Button>
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => void handleHardDelete(doc)}
                          className="h-6 w-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`Delete ${doc.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ScrollArea>
        </TabsContent>

        <TabsContent
          value="chats"
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="p-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onNewConversation}
              className="w-full justify-start gap-2 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              New conversation
            </Button>
          </div>

          <ScrollArea className="flex-1 px-3 pb-4">
            <div className="space-y-1.5">
              {conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isLoadingThis = conv.id === loadingConversationId;
                return (
                  <div
                    key={conv.id}
                    aria-busy={isLoadingThis}
                    className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      isActive || isLoadingThis
                        ? 'border-foreground/30 bg-card font-medium'
                        : 'border-transparent hover:bg-card/70'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isLoadingThis}
                      onClick={() => onSelectConversation(conv.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left disabled:cursor-wait"
                    >
                      {isLoadingThis && (
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />
                      )}
                      <span className="truncate">{conv.title}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isLoadingThis}
                      onClick={() => void onDeleteConversation(conv.id)}
                      className="cursor-pointer opacity-0 group-hover:opacity-100 rounded p-1 text-muted-foreground hover:text-destructive disabled:pointer-events-none"
                      aria-label="Delete conversation"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </TabsContent>
      </Tabs>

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
                          ? 'border-emerald-500/50 bg-emerald-500/5'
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
                            {ver.isActive ? 'Active in RAG' : ver.status}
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
                                Activate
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
                              void onDeleteVersion({
                                documentId: detailQuery.data.id,
                                versionId: ver.id,
                              })
                            }
                            className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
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
    </aside>
  );
}
