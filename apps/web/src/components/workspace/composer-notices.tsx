'use client';

import { KeyRound, RotateCcw, ShieldAlert, X } from 'lucide-react';
import type { DemoTokenQuota } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { formatQuestionsLeft, getAllowance } from '@/lib/usage-summary';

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
  /** Shared-key allowance; null unless the chosen model runs on it. */
  freeAllowance: DemoTokenQuota | null;
  failedTurn: FailedTurn | null;
  /** The chosen model still runs on the shared key. */
  isOnSharedKey: boolean;
  /** False when nothing is known to send again; the button is hidden then. */
  canRetry: boolean;
  onAddKey: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

/** Friendly cards above the question box. */
export function ComposerNotices({
  isFreeLimitReached,
  freeAllowance,
  failedTurn,
  isOnSharedKey,
  canRetry,
  onAddKey,
  onRetry,
  onDismiss,
}: ComposerNoticesProps) {
  const limitFromServer =
    failedTurn !== null && isFreeLimitMessage(failedTurn.errorMessage);
  // Once the user has their own key, the limit no longer applies; the
  // question that was not sent can be tried again.
  const limitApplies = limitFromServer && isOnSharedKey;
  const showLimit = isFreeLimitReached || limitApplies;
  const showFailure = failedTurn !== null && !limitApplies && !isFreeLimitReached;
  const free = freeAllowance ? getAllowance(freeAllowance) : null;
  // Warn before the last question, so the next answer is not the one that fails.
  const showAlmostOut = free !== null && free.isAlmostOut && !showLimit && !showFailure;
  const failureTitle = limitFromServer ? 'Your question was not sent' : 'The answer failed';
  const failureText = limitFromServer
    ? 'The free allowance ran out. You can send it again now.'
    : failedTurn?.errorMessage;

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

      {showAlmostOut && free && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-warn/40 bg-warn-soft px-3 py-2 sm:flex-wrap sm:gap-x-4 sm:gap-y-2 sm:px-3.5 sm:py-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:items-start sm:gap-2.5">
            <KeyRound
              aria-hidden="true"
              className="size-4 shrink-0 text-warn sm:mt-0.5"
            />
            <div className="min-w-0 font-prose text-[12.5px] leading-snug sm:text-[13px] sm:leading-normal">
              <p className="truncate font-medium text-foreground sm:whitespace-normal">
                Free tokens almost used up
              </p>
              <p className="truncate text-muted-foreground sm:whitespace-normal">
                <span className="sm:hidden">{formatQuestionsLeft(free)}</span>
                <span className="hidden sm:inline">
                  You have {formatQuestionsLeft(free)}. Add your own key to keep going.
                </span>
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onAddKey}
            className="h-9 shrink-0 px-3 text-xs sm:h-8 sm:text-sm"
          >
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
              <p className="font-medium text-foreground">{failureTitle}</p>
              <p className="break-words text-muted-foreground">{failureText}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {canRetry && (
              <Button type="button" size="sm" variant="outline" onClick={onRetry} className="h-11 sm:h-8">
                <RotateCcw className="mr-1 size-3.5" />
                Try again
              </Button>
            )}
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
