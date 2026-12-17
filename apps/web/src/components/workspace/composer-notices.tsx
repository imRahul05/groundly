'use client';

import { KeyRound, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface FailedTurn {
  prompt: string;
  errorMessage: string;
}

/** The server's wording for running out of the free allowance. */
export function isFreeLimitMessage(message: string): boolean {
  return message.toLowerCase().includes('demo token limit');
}

interface ComposerNoticesProps {
  /** The free allowance is used up on the model that is selected. */
  isFreeLimitReached: boolean;
  failedTurn: FailedTurn | null;
  onAddKey: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

/** Friendly cards above the question box. */
export function ComposerNotices({
  isFreeLimitReached,
  failedTurn,
  onAddKey,
  onRetry,
  onDismiss,
}: ComposerNoticesProps) {
  const limitFromServer =
    failedTurn !== null && isFreeLimitMessage(failedTurn.errorMessage);
  const showLimit = isFreeLimitReached || limitFromServer;
  const showFailure = failedTurn !== null && !limitFromServer;

  return (
    <>
      {showLimit && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-warn/40 bg-warn-soft px-3.5 py-3"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <KeyRound aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />
            <div className="min-w-0 font-prose text-[13px]">
              <p className="font-medium text-foreground">Free limit reached</p>
              <p className="text-muted-foreground">
                You have used the free allowance. Add your own key to keep
                asking; it takes a minute.
              </p>
            </div>
          </div>
          <Button type="button" size="sm" onClick={onAddKey} className="h-11 sm:h-8">
            Add your key
          </Button>
        </div>
      )}

      {showFailure && failedTurn && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="min-w-0 font-prose text-[13px]">
              <p className="font-medium text-foreground">The answer failed</p>
              <p className="break-words text-muted-foreground">{failedTurn.errorMessage}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" onClick={onRetry} className="h-11 sm:h-8">
              <RotateCcw className="mr-1 size-3.5" />
              Try again
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onDismiss} className="h-11 sm:h-8">
              <X className="mr-1 size-3.5" />
              Dismiss
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
