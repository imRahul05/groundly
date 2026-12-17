'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Library, Loader2, PanelLeft, Plus, Search, Trash2 } from 'lucide-react';
import type { ConversationSummary, DemoTokenQuota } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { groupChatsByDay } from '@/lib/chat-groups';
import { formatCompactQuota } from './chat-message-view';
import { ProfileMenu } from './profile-menu';
import { cn } from '@/lib/utils';

interface WorkspaceSidebarProps {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  loadingConversationId: string | null;
  isLibraryOpen: boolean;
  onSelectConversation: (conversationId: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onNavigate: () => void;
  /** Shared-key allowance; null unless the chosen model runs on it. */
  allowance: DemoTokenQuota | null;
  onOpenKeys: () => void;
  onOpenUsage: () => void;
  onOpenAppearance: () => void;
  user: { email: string; name: string };
  onOpenGuide: () => void;
  onOpenShortcuts: () => void;
  onLogout: () => void;
  onDeleteAccount: () => void;
  /** Folds the sidebar away on wide screens; left out in the phone sheet. */
  onCollapse?: () => void;
}

/** Chats first: new chat, Library, search, history; account and allowance at the bottom. */
export function WorkspaceSidebar({
  conversations,
  activeConversationId,
  loadingConversationId,
  isLibraryOpen,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onNavigate,
  allowance,
  onOpenKeys,
  onOpenUsage,
  onOpenAppearance,
  user,
  onOpenGuide,
  onOpenShortcuts,
  onLogout,
  onDeleteAccount,
  onCollapse,
}: WorkspaceSidebarProps) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? conversations.filter((c) => c.title.toLowerCase().includes(needle))
    : conversations;
  const groups = groupChatsByDay(shown, new Date());

  return (
    <aside
      aria-label="Chats"
      className="flex h-full w-full flex-col border-r border-border/70 bg-muted/20"
    >
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <div
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-md bg-foreground font-mono text-sm font-bold text-background"
        >
          G
        </div>
        <span className="flex-1 text-sm font-semibold tracking-tight">Groundly</span>
        {onCollapse && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onCollapse}
            aria-label="Hide sidebar"
            title="Hide sidebar"
            aria-controls="workspace-sidebar"
            className="hidden size-8 text-muted-foreground hover:text-foreground lg:inline-flex"
          >
            <PanelLeft className="size-4" />
          </Button>
        )}
      </div>

      <div className="space-y-1 px-3">
        <Button
          type="button"
          variant="outline"
          onClick={onNewConversation}
          className="h-11 w-full justify-start gap-2 text-xs sm:h-9"
        >
          <Plus className="size-4" />
          New chat
        </Button>
        <Link
          href="/library"
          onClick={onNavigate}
          aria-current={isLibraryOpen ? 'page' : undefined}
          className={cn(
            'flex h-11 items-center gap-2 rounded-lg px-2.5 text-xs outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 sm:h-9',
            isLibraryOpen && 'bg-muted font-medium'
          )}
        >
          <Library className="size-4 text-muted-foreground" />
          Library
        </Link>
      </div>

      <div className="relative px-3 pt-3 pb-2">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-[35%] text-muted-foreground"
        />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.stopPropagation();
              setQuery('');
            }
          }}
          placeholder="Search chats"
          aria-label="Search chats"
          className="h-11 w-full rounded-lg border border-border bg-background pr-2 pl-8 font-prose text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 sm:h-8 sm:text-xs"
        />
      </div>

      <ScrollArea className="min-h-0 flex-1 px-3">
        {conversations.length === 0 ? (
          <p className="px-2 py-6 text-center font-prose text-xs leading-relaxed text-muted-foreground">
            Your chats will appear here.
          </p>
        ) : groups.length === 0 ? (
          <p className="px-2 py-6 text-center font-prose text-xs text-muted-foreground">
            No chat title matches &ldquo;{query.trim()}&rdquo;.
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="pb-3">
              <h3 className="px-2 pb-1 font-prose text-[11px] font-medium text-muted-foreground">
                {group.label}
              </h3>
              <ul className="space-y-0.5">
                {group.items.map((conv) => {
                  const isActive = conv.id === activeConversationId && !isLibraryOpen;
                  const isLoadingThis = conv.id === loadingConversationId;
                  return (
                    <li
                      key={conv.id}
                      aria-busy={isLoadingThis}
                      className={cn(
                        'group flex items-center gap-1 rounded-lg text-xs transition-colors',
                        isActive || isLoadingThis ? 'bg-muted font-medium' : 'hover:bg-muted/60'
                      )}
                    >
                      <button
                        type="button"
                        disabled={isLoadingThis}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onSelectConversation(conv.id)}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-wait sm:min-h-8"
                      >
                        {isLoadingThis && (
                          <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
                        )}
                        <span className="truncate">{conv.title}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isLoadingThis}
                        onClick={() => void onDeleteConversation(conv.id)}
                        aria-label={`Delete chat ${conv.title}`}
                        className="mr-1 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none group-focus-within:opacity-100 group-hover:opacity-100 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none sm:size-7 [@media(hover:none)]:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </ScrollArea>

      <div className="space-y-1 border-t border-border/70 p-2">
        {allowance && <AllowanceBar quota={allowance} onOpenKeys={onOpenKeys} />}
        <ProfileMenu
          email={user.email}
          name={user.name}
          onOpenKeys={onOpenKeys}
          onOpenUsage={onOpenUsage}
          onOpenAppearance={onOpenAppearance}
          onOpenGuide={onOpenGuide}
          onOpenShortcuts={onOpenShortcuts}
          onLogout={onLogout}
          onDeleteAccount={onDeleteAccount}
        />
      </div>
    </aside>
  );
}

function AllowanceBar({
  quota,
  onOpenKeys,
}: {
  quota: DemoTokenQuota;
  onOpenKeys: () => void;
}) {
  const left = Math.max(quota.limit - quota.used, 0);
  const leftPct = Math.round((left / Math.max(quota.limit, 1)) * 100);
  const isLow = leftPct <= 20;
  return (
    <button
      type="button"
      onClick={onOpenKeys}
      title="Free allowance on the shared key. Add your own key to remove the limit."
      className="block min-h-11 w-full rounded-lg px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span className="flex items-baseline justify-between gap-2 font-prose text-[11.5px]">
        <span className={isLow ? 'text-warn' : 'text-muted-foreground'}>
          {left === 0 ? 'Free allowance used up' : 'Free allowance left'}
        </span>
        <span className="font-mono tabular-nums">
          {formatCompactQuota(left)} / {formatCompactQuota(quota.limit)}
        </span>
      </span>
      <span aria-hidden="true" className="mt-1.5 block h-1 overflow-hidden rounded-full bg-border">
        <span
          className={cn('block h-full rounded-full', isLow ? 'bg-warn' : 'bg-foreground/60')}
          style={{ width: `${leftPct}%` }}
        />
      </span>
    </button>
  );
}
