'use client';

import { Loader2, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Placeholder while a saved chat loads. */
export function ConversationLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-4 py-6">
      <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
        <span>Fetching conversation messages…</span>
      </div>
      <div className="flex justify-end">
        <div className="h-10 w-64 max-w-[75%] animate-pulse rounded-2xl bg-muted/80 motion-reduce:animate-none" />
      </div>
      <div className="space-y-3 rounded-2xl border border-border/60 bg-card/70 p-5">
        <div className="h-3.5 w-44 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="space-y-2 pt-1">
          <div className="h-3.5 w-full animate-pulse rounded bg-muted/80 motion-reduce:animate-none" />
          <div className="h-3.5 w-11/12 animate-pulse rounded bg-muted/80 motion-reduce:animate-none" />
          <div className="h-3.5 w-4/5 animate-pulse rounded bg-muted/70 motion-reduce:animate-none" />
        </div>
      </div>
    </div>
  );
}

export function ConversationLoadFailed({
  onRetry,
  onNewChat,
}: {
  onRetry: () => void;
  onNewChat: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-4 py-14 text-center">
      <p className="text-sm text-muted-foreground">
        This chat could not be loaded. Check your connection and try again.
      </p>
      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={onRetry}>
          <RotateCcw className="mr-1.5 size-3.5" />
          Try again
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onNewChat}>
          New chat
        </Button>
      </div>
    </div>
  );
}
