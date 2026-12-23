'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  GitCompareArrows,
  Loader2,
  MessageSquare,
  Minus,
  Pencil,
  Plus,
} from 'lucide-react';
import type { DocumentVersionItem, VersionDiffLineKind } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useDocumentVersionDiff } from '@/hooks/use-documents';
import { cleanSectionPath } from '@/lib/format';
import { cn } from '@/lib/utils';

type DiffFilter = 'all' | 'added' | 'removed' | 'modified';

export interface ScopedVersionTarget {
  versionId: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
}

interface VersionDiffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
  documentTitle: string;
  readyVersions: DocumentVersionItem[];
  onAskAiInChat?: (versions: ScopedVersionTarget[], suggestedPrompt: string) => void;
}

export function VersionDiffDialog({
  open,
  onOpenChange,
  documentId,
  documentTitle,
  readyVersions,
  onAskAiInChat,
}: VersionDiffDialogProps) {
  const orderedVersions = useMemo(
    () => [...readyVersions].sort((a, b) => a.versionNumber - b.versionNumber),
    [readyVersions]
  );

  const defaultTo = orderedVersions[orderedVersions.length - 1]?.id ?? null;
  const defaultFrom =
    orderedVersions.length >= 2
      ? (orderedVersions[orderedVersions.length - 2]?.id ?? null)
      : null;

  const [selectedFromId, setSelectedFromId] = useState<string | null>(null);
  const [selectedToId, setSelectedToId] = useState<string | null>(null);
  const [filter, setFilter] = useState<DiffFilter>('all');
  const [showContext, setShowContext] = useState(true);

  const validIds = useMemo(
    () => new Set(orderedVersions.map((v) => v.id)),
    [orderedVersions]
  );

  const fromVersionId =
    selectedFromId && validIds.has(selectedFromId) ? selectedFromId : defaultFrom;
  const toVersionId =
    selectedToId && validIds.has(selectedToId) ? selectedToId : defaultTo;

  const isSameVersion =
    Boolean(fromVersionId) && fromVersionId === toVersionId;

  const diffQuery = useDocumentVersionDiff({
    documentId,
    fromVersionId,
    toVersionId,
    enabled: open && !isSameVersion,
  });

  const diff = diffQuery.data ?? null;

  const visibleHunks = useMemo(() => {
    if (!diff) return [];
    return diff.hunks
      .map((hunk) => ({
        ...hunk,
        lines: hunk.lines.filter((line) => {
          if (line.kind === 'unchanged') {
            return showContext && filter === 'all';
          }
          return filter === 'all' || line.kind === filter;
        }),
      }))
      .filter((hunk) => hunk.lines.some((line) => line.kind !== 'unchanged'));
  }, [diff, filter, showContext]);

  function handleSwap() {
    if (!fromVersionId || !toVersionId) return;
    setSelectedFromId(toVersionId);
    setSelectedToId(fromVersionId);
  }

  function handleAskInChat() {
    if (!onAskAiInChat || !fromVersionId || !toVersionId || isSameVersion) return;
    const fromVer = orderedVersions.find((v) => v.id === fromVersionId);
    const toVer = orderedVersions.find((v) => v.id === toVersionId);
    if (!fromVer || !toVer) return;
    onOpenChange(false);
    onAskAiInChat(
      [
        {
          versionId: fromVer.id,
          documentId,
          documentTitle,
          versionNumber: fromVer.versionNumber,
        },
        {
          versionId: toVer.id,
          documentId,
          documentTitle,
          versionNumber: toVer.versionNumber,
        },
      ],
      `Compare v${fromVer.versionNumber} and v${toVer.versionNumber} of ${documentTitle} and explain the key differences.`
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="border-b border-line px-5 py-4 text-left">
          <div className="flex items-center gap-2">
            <GitCompareArrows
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <DialogTitle className="truncate text-base font-semibold">
              Compare versions · {documentTitle}
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Review added, removed, and modified lines between any two ready versions.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-sunk/40 px-5 py-3">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>From</span>
            <select
              aria-label="Base version"
              value={fromVersionId ?? ''}
              onChange={(e) => setSelectedFromId(e.target.value)}
              className="h-9 rounded-lg border border-line2 bg-card px-2.5 font-mono text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {orderedVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNumber}
                  {v.isActive ? ' (live)' : ''}
                </option>
              ))}
            </select>
          </label>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleSwap}
            aria-label="Swap versions"
            className="size-9 rounded-lg text-muted-foreground hover:bg-sunk hover:text-foreground"
          >
            <ArrowLeftRight aria-hidden="true" className="size-3.5" />
          </Button>

          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>To</span>
            <select
              aria-label="Target version"
              value={toVersionId ?? ''}
              onChange={(e) => setSelectedToId(e.target.value)}
              className="h-9 rounded-lg border border-line2 bg-card px-2.5 font-mono text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {orderedVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNumber}
                  {v.isActive ? ' (live)' : ''}
                </option>
              ))}
            </select>
          </label>

          <span className="flex-1" />

          {onAskAiInChat && (
            <Button
              type="button"
              size="sm"
              disabled={isSameVersion || !fromVersionId || !toVersionId}
              onClick={handleAskInChat}
              className="h-9 gap-1.5 rounded-lg px-3 text-xs font-medium"
            >
              <MessageSquare aria-hidden="true" className="size-3.5" />
              Ask AI in chat
            </Button>
          )}

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={showContext}
              onChange={(e) => setShowContext(e.target.checked)}
              className="size-3.5 accent-foreground"
            />
            Context lines
          </label>
        </div>

        {diff && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-5 py-2.5">
            {(
              [
                ['all', `All changes (${diff.summary.totalChanges})`],
                ['added', `+${diff.summary.addedLines} added`],
                ['removed', `-${diff.summary.removedLines} removed`],
                ['modified', `~${diff.summary.modifiedLines} modified`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={cn(
                  'inline-flex h-7 cursor-pointer items-center rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors',
                  filter === id
                    ? 'border-foreground bg-foreground text-background'
                    : id === 'added'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                      : id === 'removed'
                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                        : id === 'modified'
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'
                          : 'border-line2 bg-card text-muted-foreground hover:text-foreground'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {isSameVersion ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Select two different versions above to see what changed.
            </p>
          ) : diffQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Comparing versions…
            </div>
          ) : diffQuery.isError ? (
            <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-sm text-destructive">
              <AlertCircle className="size-4 shrink-0" />
              <span>
                {diffQuery.error instanceof Error
                  ? diffQuery.error.message
                  : 'Could not compare these versions.'}
              </span>
            </div>
          ) : !diff || diff.summary.totalChanges === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No text differences found between v{diff?.fromVersion.versionNumber} and v
              {diff?.toVersion.versionNumber}.
            </p>
          ) : visibleHunks.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No {filter} lines in this comparison.
            </p>
          ) : (
            <div className="space-y-4">
              {diff.truncated && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  Large document comparison — showing the first {diff.hunks.length} changed sections.
                </p>
              )}

              {visibleHunks.map((hunk, hunkIdx) => (
                <section
                  key={`${hunk.sectionPath}-${hunkIdx}`}
                  className="overflow-hidden rounded-xl border border-line bg-card"
                >
                  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sunk/60 px-3.5 py-2 text-xs">
                    <span className="truncate font-medium text-foreground">
                      {cleanSectionPath(hunk.sectionPath)}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {hunk.fromPage !== null ? `v${diff.fromVersion.versionNumber} p.${hunk.fromPage}` : ''}
                      {hunk.fromPage !== null && hunk.toPage !== null ? ' → ' : ''}
                      {hunk.toPage !== null ? `v${diff.toVersion.versionNumber} p.${hunk.toPage}` : ''}
                    </span>
                  </header>

                  <div className="divide-y divide-line/50 font-mono text-[12px] leading-relaxed">
                    {hunk.lines.map((line, lineIdx) => (
                      <DiffLineRow
                        key={`${hunkIdx}-${lineIdx}`}
                        kind={line.kind}
                        text={line.text}
                        previousText={line.previousText}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DiffLineRow({
  kind,
  text,
  previousText,
}: {
  kind: VersionDiffLineKind;
  text: string;
  previousText?: string;
}) {
  if (kind === 'modified') {
    return (
      <div className="bg-amber-500/[0.06]">
        {previousText && (
          <div className="flex items-start gap-2 bg-rose-500/[0.08] px-3 py-1.5 text-rose-800 dark:text-rose-200">
            <Minus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 opacity-75" />
            <span className="min-w-0 break-words line-through decoration-rose-500/60">
              {previousText}
            </span>
          </div>
        )}
        <div className="flex items-start gap-2 bg-emerald-500/[0.08] px-3 py-1.5 text-emerald-900 dark:text-emerald-200">
          <Pencil aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 break-words">{text}</span>
        </div>
      </div>
    );
  }

  if (kind === 'added') {
    return (
      <div className="flex items-start gap-2 bg-emerald-500/[0.10] px-3 py-1.5 text-emerald-900 dark:text-emerald-200">
        <Plus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="min-w-0 break-words">{text}</span>
      </div>
    );
  }

  if (kind === 'removed') {
    return (
      <div className="flex items-start gap-2 bg-rose-500/[0.10] px-3 py-1.5 text-rose-800 dark:text-rose-200">
        <Minus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
        <span className="min-w-0 break-words line-through decoration-rose-500/50">
          {text}
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2 px-3 py-1.5 text-muted-foreground">
      <span aria-hidden="true" className="w-3.5 shrink-0 text-center opacity-40">
        ·
      </span>
      <span className="min-w-0 break-words">{text}</span>
    </div>
  );
}
