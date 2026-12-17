'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import {
  FileText,
  BarChart3,
  KeyRound,
  MoonStar,
  Library,
  MessageSquare,
  Plus,
  Search,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import type {
  ConversationSummary,
  DocumentItem,
  DocumentVersionItem,
} from '@groundly/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { UPLOAD_ACCEPT, useDocumentUpload } from '@/hooks/use-document-upload';
import { filterByQuery } from '@/lib/mention';
import { cn } from '@/lib/utils';

interface PaletteItem {
  id: string;
  group: 'Actions' | 'Chats' | 'Documents';
  label: string;
  hint?: string;
  icon: LucideIcon;
  run: () => void;
}

const MAX_PER_GROUP = 6;

interface CommandPaletteProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  conversations: ConversationSummary[];
  documents: DocumentItem[];
  onNewChat: () => void;
  onOpenLibrary: () => void;
  onOpenKeys: () => void;
  onOpenUsage: () => void;
  onOpenAppearance: () => void;
  onSelectConversation: (conversationId: string) => void;
  onOpenDocument: (
    doc: Pick<DocumentItem, 'id' | 'title'>,
    version: Pick<DocumentVersionItem, 'id' | 'versionNumber'>
  ) => void;
}

/** Ctrl or Cmd + K: find a chat or document, or run an action. */
export function CommandPalette({
  isOpen,
  onOpenChange,
  conversations,
  documents,
  onNewChat,
  onOpenLibrary,
  onOpenKeys,
  onOpenUsage,
  onOpenAppearance,
  onSelectConversation,
  onOpenDocument,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { uploadFiles } = useDocumentUpload();

  function close() {
    onOpenChange(false);
    setQuery('');
    setActiveIndex(0);
  }

  const actions: PaletteItem[] = [
    { id: 'new-chat', group: 'Actions', label: 'New chat', icon: Plus, run: onNewChat },
    { id: 'library', group: 'Actions', label: 'Library', icon: Library, run: onOpenLibrary },
    {
      id: 'upload',
      group: 'Actions',
      label: 'Upload documents',
      icon: Upload,
      // Opened by `choose`, in the same click or key press: the browser
      // blocks a file picker that opens later.
      run: () => undefined,
    },
    { id: 'keys', group: 'Actions', label: 'API keys', icon: KeyRound, run: onOpenKeys },
    { id: 'usage', group: 'Actions', label: 'Usage', icon: BarChart3, run: onOpenUsage },
    { id: 'appearance', group: 'Actions', label: 'Appearance', icon: MoonStar, run: onOpenAppearance },
  ];
  const items: PaletteItem[] = [
    ...filterByQuery(
      actions.map((a) => ({ ...a, title: a.label })),
      query
    ),
    ...filterByQuery(conversations, query)
      .slice(0, MAX_PER_GROUP)
      .map(
        (c): PaletteItem => ({
          id: `chat-${c.id}`,
          group: 'Chats',
          label: c.title,
          icon: MessageSquare,
          run: () => onSelectConversation(c.id),
        })
      ),
    ...filterByQuery(
      documents.filter((d) => d.activeVersion !== null),
      query
    )
      .slice(0, MAX_PER_GROUP)
      .map(
        (d): PaletteItem => ({
          id: `doc-${d.id}`,
          group: 'Documents',
          label: d.title,
          hint: d.activeVersion ? `v${d.activeVersion.versionNumber}` : undefined,
          icon: FileText,
          run: () => d.activeVersion && onOpenDocument(d, d.activeVersion),
        })
      ),
  ];
  const active = Math.min(activeIndex, Math.max(items.length - 1, 0));

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    close();
    if (item.id === 'upload') {
      fileInputRef.current?.click();
      return;
    }
    item.run();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((active + 1) % Math.max(items.length, 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((active - 1 + items.length) % Math.max(items.length, 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(items[active]);
    }
  }

  let lastGroup: PaletteItem['group'] | null = null;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        className="hidden"
        aria-label="Choose files to upload"
        onChange={(event) => {
          void uploadFiles(event.target.files);
          event.target.value = '';
        }}
      />
      <Dialog open={isOpen} onOpenChange={(open) => (open ? onOpenChange(true) : close())}>
        <DialogContent
          showCloseButton={false}
          className="top-[12%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        >
          <DialogTitle className="sr-only">Command palette</DialogTitle>
          <DialogDescription className="sr-only">
            Search chats and documents, or choose an action.
          </DialogDescription>
          <div className="flex items-center gap-2.5 border-b border-border/70 px-4">
            <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-list"
              aria-activedescendant={items[active] ? `palette-${items[active].id}` : undefined}
              aria-label="Search chats, documents and actions"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search chats, documents, actions"
              className="h-12 min-w-0 flex-1 bg-transparent font-prose text-base outline-none placeholder:text-muted-foreground sm:text-sm"
            />
          </div>
          <ul
            id="palette-list"
            role="listbox"
            aria-label="Results"
            className="max-h-[min(24rem,60dvh)] overflow-y-auto p-1.5"
          >
            {items.length === 0 && (
              <li role="presentation" className="px-3 py-8 text-center font-prose text-sm text-muted-foreground">
                Nothing matches &ldquo;{query.trim()}&rdquo;.
              </li>
            )}
            {items.map((item, index) => {
              const showHeading = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <li key={item.id} role="presentation">
                  {showHeading && (
                    <p className="px-2.5 pt-2 pb-1 font-prose text-[11px] font-medium text-muted-foreground">
                      {item.group}
                    </p>
                  )}
                  <div
                    id={`palette-${item.id}`}
                    role="option"
                    aria-selected={index === active}
                    onMouseMove={() => setActiveIndex(index)}
                    onClick={() => choose(item)}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 sm:min-h-9',
                      index === active && 'bg-muted'
                    )}
                  >
                    <item.icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-prose text-[13px]">
                      {item.label}
                    </span>
                    {item.hint && (
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        {item.hint}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
