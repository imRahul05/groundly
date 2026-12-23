'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Book,
  GitCompareArrows,
  Loader2,
  MessageSquare,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DOCUMENT_STATUSES,
  type DocumentDetail,
  type DocumentItem,
  type DocumentVersionItem,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { getReadingProgress } from '@/lib/document-progress';
import { formatLongDate } from '@/lib/file-kind';
import { cn } from '@/lib/utils';
import { FileIcon } from './file-icon';
import { PipeBar } from './library-rows';
import {
  VersionDiffDialog,
  type ScopedVersionTarget,
} from './version-diff-dialog';

interface DocumentDrawerProps {
  /** The open document; null closes the drawer. */
  detail: DocumentDetail | null;
  isLoading: boolean;
  onClose: () => void;
  busyVersionId: string | null;
  onAsk: (question: string) => void;
  onAskAboutVersions: (versions: ScopedVersionTarget[], suggestedPrompt?: string) => void;
  onUploadVersion: (documentId: string) => void;
  onOpenVersion: (doc: DocumentItem, version: DocumentVersionItem) => void;
  onMakeLive: (documentId: string, versionId: string, versionNumber: number) => void;
  onRetryVersion: (documentId: string, versionId: string, versionNumber: number) => void;
  onDeleteVersion: (doc: DocumentItem, version: DocumentVersionItem) => void;
  onDeleteDocument: (doc: DocumentItem) => void;
}

const ICON_BUTTON =
  'inline-grid size-11 place-items-center rounded-[9px] text-muted-foreground transition-colors outline-none hover:bg-sunk hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 sm:size-9';

/** The side drawer for one document: what it holds, questions to ask, and its versions. */
export function DocumentDrawer({
  detail,
  isLoading,
  onClose,
  busyVersionId,
  onAsk,
  onAskAboutVersions,
  onUploadVersion,
  onOpenVersion,
  onMakeLive,
  onRetryVersion,
  onDeleteVersion,
  onDeleteDocument,
}: DocumentDrawerProps) {
  const [isCompareOpen, setIsCompareOpen] = useState(false);
  const active = detail?.activeVersion ?? null;
  const latest = detail?.latestVersion ?? null;
  const progress = latest ? getReadingProgress(latest.status) : null;
  const failed = latest?.status === DOCUMENT_STATUSES.FAILED ? latest : null;
  const questions = active?.suggestedQuestions ?? [];
  const nextVersion = (detail?.versions.reduce((max, v) => Math.max(max, v.versionNumber), 0) ?? 0) + 1;
  const readyVersions =
    detail?.versions.filter((v) => v.status === DOCUMENT_STATUSES.READY) ?? [];

  return (
    <>
    <Sheet open={detail !== null || isLoading} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        showCloseButton={false}
        className="w-[min(520px,100vw)] gap-0 border-0 bg-card p-0 shadow-[0_2px_6px_rgb(0_0_0/.08),0_24px_64px_rgb(0_0_0/.18)] data-[side=right]:w-[min(520px,100vw)] data-[side=right]:sm:max-w-[520px]"
      >
        {isLoading || !detail ? (
          <>
            <SheetTitle className="sr-only">Document details</SheetTitle>
            <div className="flex flex-1 items-center justify-center" role="status">
              <Loader2 className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none" />
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start gap-3 border-b border-line px-5 pt-[18px] pb-3.5">
              <FileIcon filename={detail.canonicalFilename} />
              <div className="min-w-0 flex-1">
                <SheetTitle className="font-sans text-lg leading-tight font-semibold">
                  {detail.title}
                </SheetTitle>
                <SheetDescription className="text-[13px] text-faint">
                  {detail.canonicalFilename} · {detail.versionCount}{' '}
                  {detail.versionCount === 1 ? 'version' : 'versions'}
                </SheetDescription>
              </div>
              <SheetClose aria-label="Close" className={ICON_BUTTON}>
                <X aria-hidden="true" className="size-[18px]" />
              </SheetClose>
            </div>

            <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 pt-[18px] pb-7">
              {active && (
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    [String(active.pageCount), active.pageCount === 1 ? 'page' : 'pages'],
                    [String(active.chunkCount), 'passages'],
                    [String(active.tableCount), active.tableCount === 1 ? 'table' : 'tables'],
                    [`v${active.versionNumber}`, 'live version'],
                  ].map(([value, label]) => (
                    <div key={label} className="rounded-xl bg-sunk px-3 py-2.5">
                      <dd className="order-first text-xl font-semibold">{value}</dd>
                      <dt className="text-[12.5px] text-faint">{label}</dt>
                    </div>
                  ))}
                </dl>
              )}

              {active?.summary && (
                <section>
                  <h4 className="mb-2 text-[13.5px] font-medium text-faint">What it covers</h4>
                  <p className="text-[15px] leading-relaxed">{active.summary}</p>
                </section>
              )}

              {failed && (
                <div role="alert" className="flex items-center gap-2.5 rounded-[14px] bg-bad-soft px-3.5 py-2.5 text-sm text-destructive">
                  <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 text-foreground">
                    {failed.errorMessage ?? 'Processing failed.'} Upload an unlocked copy, or try again.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyVersionId === failed.id}
                    onClick={() => onRetryVersion(detail.id, failed.id, failed.versionNumber)}
                    className="h-9 rounded-lg border-line2 bg-card text-[13px] sm:h-8"
                  >
                    Try again
                  </Button>
                </div>
              )}

              {progress && latest && (
                <section>
                  <h4 className="mb-2 text-[13.5px] font-medium text-faint">Getting it ready</h4>
                  <PipeBar status={latest.status} height={6} />
                  <p className="mt-2 text-sm text-muted-foreground">{progress.label}</p>
                </section>
              )}

              {questions.length > 0 && (
                <section>
                  <h4 className="mb-2 text-[13.5px] font-medium text-faint">Ask about it</h4>
                  {questions.map((question) => (
                    <button
                      key={question}
                      type="button"
                      onClick={() => onAsk(question)}
                      className="mb-2 flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-line px-3 py-2.5 text-left text-sm transition-colors outline-none hover:border-line2 focus-visible:ring-2 focus-visible:ring-ring/60"
                    >
                      <MessageSquare aria-hidden="true" className="size-4 shrink-0 text-faint" />
                      {question}
                    </button>
                  ))}
                </section>
              )}

              <section>
                <div className="mb-1 flex items-center justify-between">
                  <h4 className="text-[13.5px] font-medium text-faint">Versions</h4>
                  <div className="flex items-center gap-1.5">
                    {readyVersions.length >= 2 && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setIsCompareOpen(true)}
                        className="h-11 gap-1.5 rounded-lg border-line2 bg-card px-[11px] text-[13px] font-medium sm:h-8"
                      >
                        <GitCompareArrows aria-hidden="true" className="size-4" />
                        Compare
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onUploadVersion(detail.id)}
                      className="h-11 gap-2 rounded-lg border-line2 bg-card px-[11px] text-[13px] font-medium sm:h-8"
                    >
                      <Upload aria-hidden="true" className="size-4" />
                      Upload v{nextVersion}
                    </Button>
                  </div>
                </div>
                {detail.versions.map((version) => {
                  const isBusy = busyVersionId === version.id;
                  const isReady = version.status === DOCUMENT_STATUSES.READY;
                  const label = version.isActive
                    ? 'Live in answers'
                    : isReady
                      ? 'Ready, not live'
                      : version.status === DOCUMENT_STATUSES.FAILED
                        ? "Couldn't read"
                        : (getReadingProgress(version.status)?.label ?? version.status);
                  return (
                    <div
                      key={version.id}
                      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-line py-3"
                    >
                      <span
                        className={cn(
                          'grid size-[34px] place-items-center rounded-[10px] bg-sunk font-mono text-[13px] font-medium',
                          version.isActive && 'bg-foreground/15'
                        )}
                      >
                        v{version.versionNumber}
                      </span>
                      <div className="min-w-0">
                        <b className="block font-medium">{label}</b>
                        <small className="block text-[13px] text-faint">
                          {version.pageCount} {version.pageCount === 1 ? 'page' : 'pages'} · {version.parserUsed} ·{' '}
                          {formatLongDate(version.createdAt)}
                        </small>
                        {version.status === DOCUMENT_STATUSES.FAILED && version.errorMessage && (
                          <small className="line-clamp-2 text-[13px] text-destructive">{version.errorMessage}</small>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        {isReady && (
                          <>
                            <button
                              type="button"
                              aria-label={`Ask AI about version ${version.versionNumber}`}
                              title={`Ask AI about v${version.versionNumber}`}
                              onClick={() => {
                                onClose();
                                onAskAboutVersions([
                                  {
                                    versionId: version.id,
                                    documentId: detail.id,
                                    documentTitle: detail.title,
                                    versionNumber: version.versionNumber,
                                  },
                                ]);
                              }}
                              className={ICON_BUTTON}
                            >
                              <MessageSquare aria-hidden="true" className="size-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Open version ${version.versionNumber}`}
                              title={`Read v${version.versionNumber}`}
                              onClick={() => onOpenVersion(detail, version)}
                              className={ICON_BUTTON}
                            >
                              <Book aria-hidden="true" className="size-4" />
                            </button>
                          </>
                        )}
                        {!version.isActive && isReady && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => onMakeLive(detail.id, version.id, version.versionNumber)}
                            className="h-11 rounded-lg border-line2 bg-card px-[11px] text-[13px] font-medium sm:h-8"
                          >
                            {isBusy ? <Loader2 className="size-3.5 animate-spin" /> : 'Make live'}
                          </Button>
                        )}
                        {version.status === DOCUMENT_STATUSES.FAILED && (
                          <button
                            type="button"
                            aria-label={`Retry version ${version.versionNumber}`}
                            disabled={isBusy}
                            onClick={() => onRetryVersion(detail.id, version.id, version.versionNumber)}
                            className={ICON_BUTTON}
                          >
                            <RotateCcw aria-hidden="true" className="size-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Delete version ${version.versionNumber}`}
                          onClick={() => onDeleteVersion(detail, version)}
                          className={ICON_BUTTON}
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>

              <div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => onDeleteDocument(detail)}
                  className="h-11 gap-2 px-2 text-sm font-medium text-destructive hover:bg-sunk hover:text-destructive sm:h-10"
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  Delete document and all its versions
                </Button>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
    {detail && readyVersions.length >= 2 && (
      <VersionDiffDialog
        open={isCompareOpen}
        onOpenChange={setIsCompareOpen}
        documentId={detail.id}
        documentTitle={detail.title}
        readyVersions={readyVersions}
        onAskAiInChat={(versions, suggestedPrompt) => {
          setIsCompareOpen(false);
          onClose();
          onAskAboutVersions(versions, suggestedPrompt);
        }}
      />
    )}
    </>
  );
}
