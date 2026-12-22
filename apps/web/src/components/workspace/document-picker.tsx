'use client';

import { useState, type KeyboardEvent } from 'react';
import { AtSign, Check, ChevronDown, Search } from 'lucide-react';
import type { DocumentItem } from '@groundly/shared';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { filterByQuery } from '@/lib/mention';
import { cn } from '@/lib/utils';

interface DocumentPickerProps {
  /** Documents that have an active version. */
  documents: DocumentItem[];
  selectedIds: string[];
  onToggle: (documentId: string) => void;
  onSelectAll: (documentIds: string[]) => void;
  onClear: () => void;
}

export function formatDocumentScope(count: number, totalCount?: number): string {
  if (count === 0) {
    return 'All ready documents';
  }
  if (totalCount !== undefined && totalCount > 0 && count >= totalCount) {
    return `All ${totalCount} ${totalCount === 1 ? 'document' : 'documents'}`;
  }
  return `${count} ${count === 1 ? 'document' : 'documents'}`;
}

/** The pill at the top of the chat: limit questions to chosen documents. */
export function DocumentPicker({
  documents,
  selectedIds,
  onToggle,
  onSelectAll,
  onClear,
}: DocumentPickerProps) {
  const [query, setQuery] = useState('');
  const shown = filterByQuery(documents, query);
  const scopedCount = documents.filter((d) => selectedIds.includes(d.id)).length;
  const isAllSelected = documents.length > 0 && scopedCount === documents.length;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        'input[type="search"], input[type="checkbox"], button'
      )
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = items[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <Popover onOpenChange={() => setQuery('')}>
      <PopoverTrigger
        aria-label={`Documents for questions: ${formatDocumentScope(scopedCount, documents.length)}`}
        className={cn(
          'inline-flex h-11 max-w-full items-center gap-1.5 rounded-full border bg-background px-3.5 text-xs text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-muted sm:h-8 sm:px-3',
          scopedCount > 0 ? 'border-foreground/40' : 'border-border'
        )}
      >
        <AtSign aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{formatDocumentScope(scopedCount, documents.length)}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80" onKeyDown={handleKeyDown}>
        <div className="relative px-1 pb-1.5">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-[60%] text-muted-foreground"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search documents"
            aria-label="Search documents"
            className="h-10 w-full rounded-lg border border-border bg-background pr-2 pl-8 font-prose text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 sm:h-8 sm:text-xs"
          />
        </div>

        {documents.length === 0 ? (
          <p className="px-3 py-6 text-center font-prose text-xs text-muted-foreground">
            No documents are ready yet. Upload one to ask about it.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 px-2 py-1 font-prose text-xs text-muted-foreground">
              <span className="truncate">
                {scopedCount === 0
                  ? 'Questions use every ready document'
                  : isAllSelected
                    ? `All ${documents.length} ${documents.length === 1 ? 'document' : 'documents'} selected`
                    : `Limited to ${formatDocumentScope(scopedCount)}`}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {!isAllSelected && (
                  <button
                    type="button"
                    onClick={() => onSelectAll(documents.map((d) => d.id))}
                    className="min-h-8 cursor-pointer rounded-md px-1.5 font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    Use all
                  </button>
                )}
                {scopedCount > 0 && (
                  <button
                    type="button"
                    onClick={onClear}
                    className="min-h-8 cursor-pointer rounded-md px-1.5 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <ul className="max-h-64 overflow-y-auto" aria-label="Documents">
              {shown.map((doc) => {
                const isSelected = selectedIds.includes(doc.id);
                return (
                  <li key={doc.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/70 has-focus-visible:ring-2 has-focus-visible:ring-ring/50 sm:min-h-9">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggle(doc.id)}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center rounded border',
                          isSelected
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-border bg-background'
                        )}
                      >
                        {isSelected && <Check className="size-3" />}
                      </span>
                      <span className="min-w-0 flex-1 font-prose text-[13px]">
                        <span className="block truncate">{doc.title}</span>
                        {doc.activeVersion && (
                          <span className="block text-[11px] text-muted-foreground">
                            v{doc.activeVersion.versionNumber} ·{' '}
                            {doc.activeVersion.pageCount}{' '}
                            {doc.activeVersion.pageCount === 1 ? 'page' : 'pages'}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
              {shown.length === 0 && (
                <li className="px-3 py-6 text-center font-prose text-xs text-muted-foreground">
                  No document matches &ldquo;{query.trim()}&rdquo;.
                </li>
              )}
            </ul>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
