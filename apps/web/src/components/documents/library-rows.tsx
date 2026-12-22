'use client';

import {
  AlertTriangle,
  Book,
  Clock,
  Ellipsis,
  MessageSquare,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { DOCUMENT_STATUSES, type DocumentItem, type DocumentStatus } from '@groundly/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getReadingProgress } from '@/lib/document-progress';
import { formatShortDate } from '@/lib/file-kind';
import { cn } from '@/lib/utils';
import { FileIcon } from './file-icon';

export type LibraryFilter = 'all' | 'ready' | 'processing' | 'attention';

/** Which tab a document falls under; one with a new version still being read counts as processing. */
export function getLibraryGroup(doc: DocumentItem): Exclude<LibraryFilter, 'all'> {
  const status = doc.latestVersion?.status;
  if (status && getReadingProgress(status)) return 'processing';
  if (doc.activeVersion) return 'ready';
  return 'attention';
}

const PILL_BASE =
  'inline-flex h-6 items-center gap-1.5 rounded-full px-[9px] text-[12.5px] font-medium whitespace-nowrap';

export function StatusPill({ doc }: { doc: DocumentItem }) {
  const group = getLibraryGroup(doc);
  const progress = doc.latestVersion ? getReadingProgress(doc.latestVersion.status) : null;
  if (group === 'processing' && progress) {
    return (
      <span className={cn(PILL_BASE, 'bg-warn-soft text-warn')}>
        <span
          aria-hidden="true"
          className="size-2.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent motion-reduce:animate-none"
        />
        {progress.step >= 4 ? 'Embedding' : progress.step === 1 ? 'Queued' : progress.step === 2 ? 'Parsing' : 'Chunking'}
      </span>
    );
  }
  if (group === 'attention') {
    return (
      <span className={cn(PILL_BASE, 'bg-bad-soft text-destructive')}>
        <span aria-hidden="true" className="size-[7px] rounded-full bg-current" />
        Couldn&apos;t read
      </span>
    );
  }
  return (
    <span className={cn(PILL_BASE, 'bg-sunk text-muted-foreground')}>
      <span aria-hidden="true" className="size-[7px] rounded-full bg-current" />
      Ready
    </span>
  );
}

/** Four short segments: done, the one running, and the rest. */
export function PipeBar({
  status,
  height = 4,
}: {
  status: DocumentStatus;
  height?: 4 | 6;
}) {
  const progress = getReadingProgress(status);
  if (!progress) return null;
  return (
    <span
      role="img"
      aria-label={progress.label}
      className={cn('flex gap-[3px]', height === 4 ? 'mt-1.5' : '')}
    >
      {Array.from({ length: progress.total }, (_, index) => (
        <i
          key={index}
          className={cn(
            'flex-1 rounded-[3px]',
            height === 4 ? 'h-1' : 'h-1.5',
            index < progress.step - 1
              ? 'bg-muted-foreground'
              : index === progress.step - 1
                ? 'animate-pulse bg-warn motion-reduce:animate-none'
                : 'bg-line'
          )}
        />
      ))}
    </span>
  );
}

interface DocumentRowProps {
  doc: DocumentItem;
  isSelected: boolean;
  onToggleSelected: (doc: DocumentItem) => void;
  onOpenDetails: (doc: DocumentItem) => void;
  onAsk: (doc: DocumentItem) => void;
  onOpen: (doc: DocumentItem) => void;
  onNewVersion: (doc: DocumentItem) => void;
  onRetry: (doc: DocumentItem) => void;
  onDelete: (doc: DocumentItem) => void;
}

/** One document: checkbox, file icon, name and details, status, version, date and menu. */
export function DocumentRow({
  doc,
  isSelected,
  onToggleSelected,
  onOpenDetails,
  onAsk,
  onOpen,
  onNewVersion,
  onRetry,
  onDelete,
}: DocumentRowProps) {
  const latest = doc.latestVersion;
  const active = doc.activeVersion;
  const group = getLibraryGroup(doc);
  const shownVersion = active ?? latest;
  const progress = latest ? getReadingProgress(latest.status) : null;
  const isFailed = latest?.status === DOCUMENT_STATUSES.FAILED;

  return (
    <li className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-x-1 rounded-[10px] border-b border-line px-1 py-2.5 transition-colors hover:bg-rail min-[861px]:grid-cols-[28px_minmax(0,1fr)_150px_70px_90px_40px] min-[861px]:gap-x-3 min-[861px]:px-2 min-[861px]:py-3">
      <label className="grid size-11 cursor-pointer place-items-center min-[861px]:size-7">
        <input
          type="checkbox"
          checked={isSelected}
          disabled={!isSelected && group !== 'ready'}
          onChange={() => onToggleSelected(doc)}
          aria-label={
            isSelected
              ? `Stop limiting answers to ${doc.title}`
              : `Ask only about ${doc.title}`
          }
          className="size-[18px] cursor-pointer accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
        />
      </label>

      <button
        type="button"
        onClick={() => onOpenDetails(doc)}
        className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <FileIcon filename={doc.canonicalFilename} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{doc.title}</span>
          {group === 'ready' && active && (
            <span className="block text-[13px] text-faint">
              {active.pageCount} {active.pageCount === 1 ? 'page' : 'pages'} ·{' '}
              {active.chunkCount} passages
              {active.tableCount > 0 &&
                ` · ${active.tableCount} ${active.tableCount === 1 ? 'table' : 'tables'}`}
            </span>
          )}
          {group === 'processing' && progress && (
            <>
              <span className="block text-[13px] text-faint">
                Step {progress.step} of {progress.total}
              </span>
              {latest && <PipeBar status={latest.status} />}
            </>
          )}
          {isFailed && (
            <span className="mt-1.5 flex items-center gap-2 text-[13px] text-destructive">
              <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
              <span className="line-clamp-2">{latest?.errorMessage ?? 'Processing failed'}</span>
            </span>
          )}
          {group === 'attention' && !isFailed && (
            <span className="block text-[13px] text-warn">No active version</span>
          )}
        </span>
      </button>

      <span className="hidden min-[861px]:block">
        <StatusPill doc={doc} />
      </span>
      <span className="hidden font-mono text-[13.5px] text-muted-foreground min-[861px]:block">
        {shownVersion ? `v${shownVersion.versionNumber}` : ''}
      </span>
      <span className="hidden text-[13.5px] text-muted-foreground min-[861px]:block">
        {formatShortDate(doc.updatedAt)}
      </span>

      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More for ${doc.title}`}
          className="inline-grid size-11 place-items-center rounded-[9px] text-muted-foreground transition-colors outline-none hover:bg-sunk hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:bg-sunk min-[861px]:size-9"
        >
          <Ellipsis aria-hidden="true" className="size-[18px]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="min-w-[200px]">
          {group === 'ready' && active && (
            <DropdownMenuItem onClick={() => onAsk(doc)}>
              <MessageSquare aria-hidden="true" />
              Ask about this
            </DropdownMenuItem>
          )}
          {active && (
            <DropdownMenuItem aria-label={`Open ${doc.title}`} onClick={() => onOpen(doc)}>
              <Book aria-hidden="true" />
              Read the document
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => onOpenDetails(doc)}>
            <Clock aria-hidden="true" />
            Details and versions
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onNewVersion(doc)}>
            <Upload aria-hidden="true" />
            Upload new version
          </DropdownMenuItem>
          {isFailed && latest && (
            <DropdownMenuItem onClick={() => onRetry(doc)}>
              <RotateCcw aria-hidden="true" />
              Try again
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => onDelete(doc)}>
            <Trash2 aria-hidden="true" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
