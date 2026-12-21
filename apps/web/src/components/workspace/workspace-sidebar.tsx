'use client';

import Link from 'next/link';
import { Book, Loader2, PanelLeft, Plus, Search, Settings, Trash2, X } from 'lucide-react';
import type { ConversationSummary, DemoTokenQuota } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { groupChatsByDay } from '@/lib/chat-groups';
import { formatAllowance, formatQuestionsLeft, getAllowance } from '@/lib/usage-summary';
import { ProfileMenu } from './profile-menu';
import { cn } from '@/lib/utils';

interface WorkspaceSidebarProps {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  loadingConversationId: string | null;
  streamingConversationIds: ReadonlySet<string>;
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
  /** Folds the sidebar away on wide screens; left out in the phone sheet. */
  onCollapse?: () => void;
  /** Closes the mobile drawer sheet; rendered inline beside Search so they never overlap. */
  onCloseMobile?: () => void;
  /** Opens the full-screen Settings hub on mobile. */
  onOpenSettings?: () => void;
  /** Opens the command palette, which finds every chat. */
  onOpenSearch: () => void;
  /** Documents in the Library; null until they have loaded. */
  documentCount: number | null;
}

/** Chats first: new chat, Library, search, history; account and allowance at the bottom. */
export function WorkspaceSidebar({
  conversations,
  activeConversationId,
  loadingConversationId,
  streamingConversationIds,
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
  onCollapse,
  onCloseMobile,
  onOpenSettings,
  onOpenSearch,
  documentCount,
}: WorkspaceSidebarProps) {
  const groups = groupChatsByDay(conversations, new Date());

  return (
    <aside
      aria-label="Chats"
      className="flex h-full w-full flex-col border-r border-line bg-rail"
    >
      <div className="flex items-center gap-2.5 px-3.5 pt-3.5 pb-2">
        <div
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-bold text-background"
        >
          G
        </div>
        <span className="flex-1 truncate text-base font-semibold tracking-tight">Groundly</span>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onOpenSearch}
            aria-label="Search chats and documents"
            title="Search (Ctrl K or ⌘K)"
            className="size-9 text-muted-foreground hover:text-foreground sm:size-8"
          >
            <Search className="size-4" />
          </Button>
          {onCloseMobile && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="size-9 text-muted-foreground hover:text-foreground lg:hidden"
            >
              <X className="size-4" />
            </Button>
          )}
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
      </div>

      <div className="space-y-1 px-2.5">
        <Button
          type="button"
          variant="ghost"
          onClick={onNewConversation}
          className="h-11 w-full justify-start gap-2.5 rounded-[9px] px-2.5 text-sm font-normal sm:h-[38px]"
        >
          <Plus className="size-4" />
          New chat
        </Button>
        <Link
          href="/library"
          onClick={onNavigate}
          aria-current={isLibraryOpen ? 'page' : undefined}
          className={cn(
            'flex h-11 items-center gap-2.5 rounded-[9px] px-2.5 text-sm outline-none transition-colors hover:bg-sunk focus-visible:ring-2 focus-visible:ring-ring/50 sm:h-[38px]',
            isLibraryOpen && 'bg-card ring-1 ring-line'
          )}
        >
          <Book className="size-4" />
          <span className="flex-1">Library</span>
          {documentCount !== null && (
            <span className="font-mono text-xs text-faint">{documentCount}</span>
          )}
        </Link>
      </div>

      <ScrollArea className="min-h-0 flex-1 px-2.5">
        {conversations.length === 0 ? (
          <p className="px-2 pt-8 text-center text-[13px] leading-relaxed text-faint">
            Your chats will appear here.
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="pb-3">
              <h3 className="px-2.5 pt-3 pb-1 text-[12.5px] text-faint">
                {group.label}
              </h3>
              <ul className="space-y-0.5">
                {group.items.map((conv) => {
                  const isActive = conv.id === activeConversationId && !isLibraryOpen;
                  const isLoadingThis = conv.id === loadingConversationId;
                  const isStreamingThis = streamingConversationIds.has(conv.id);
                  return (
                    <li
                      key={conv.id}
                      aria-busy={isLoadingThis || isStreamingThis}
                      className={cn(
                        'group flex items-center gap-1 rounded-lg text-sm transition-colors',
                        isActive || isLoadingThis ? 'bg-sunk font-medium' : 'text-muted-foreground hover:bg-sunk/60 hover:text-foreground'
                      )}
                    >
                      <button
                        type="button"
                        disabled={isLoadingThis}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onSelectConversation(conv.id)}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-wait sm:min-h-8"
                      >
                        {isLoadingThis ? (
                          <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
                        ) : isStreamingThis ? (
                          <span
                            title="Generating answer…"
                            aria-label="Generating answer"
                            className="relative flex size-2.5 shrink-0 items-center justify-center"
                          >
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-75" />
                            <span className="relative inline-flex size-2 rounded-full bg-blue-500" />
                          </span>
                        ) : null}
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

      <div className="space-y-1.5 p-2.5">
        {allowance && <AllowanceBar quota={allowance} onOpenKeys={onOpenKeys} />}
        {onOpenSettings ? (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={`Settings for ${user.email}`}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-sunk focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground font-mono text-xs font-semibold text-background"
            >
              {(user.name || user.email).trim().charAt(0).toUpperCase() || '?'}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm leading-tight font-medium">
                {user.name.trim().length > 0 ? user.name : user.email}
              </span>
              {user.name.trim().length > 0 && (
                <span className="block truncate text-[12.5px] leading-tight text-faint">
                  {user.email}
                </span>
              )}
            </span>
            <Settings aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ) : (
          <ProfileMenu
            email={user.email}
            name={user.name}
            onOpenKeys={onOpenKeys}
            onOpenUsage={onOpenUsage}
            onOpenAppearance={onOpenAppearance}
            onOpenGuide={onOpenGuide}
            onOpenShortcuts={onOpenShortcuts}
            onLogout={onLogout}
          />
        )}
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
  const free = getAllowance(quota);
  const questionsLeft = formatQuestionsLeft(free);
  return (
    <button
      type="button"
      onClick={onOpenKeys}
      title="Free allowance on the shared key. Add your own key to remove the limit."
      className="block min-h-11 w-full rounded-xl border border-line bg-card px-3 py-2.5 text-left outline-none hover:border-line2 focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className={free.isLow ? 'text-warn' : 'text-foreground'}>
          {free.isUsedUp ? 'Free tokens used up' : 'Free tokens'}
        </span>
        <span className="font-mono text-xs tabular-nums text-faint">
          {formatAllowance(free)}
        </span>
      </span>
      <span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-sunk">
        <span
          className={cn('block h-full rounded-full', free.isLow ? 'bg-warn' : 'bg-foreground/60')}
          style={{ width: `${free.usedPercent}%` }}
        />
      </span>
      {questionsLeft && (
        <span className={cn('mt-1.5 block text-xs', free.isAlmostOut ? 'text-warn' : 'text-faint')}>
          {questionsLeft[0].toUpperCase() + questionsLeft.slice(1)}
        </span>
      )}
    </button>
  );
}
