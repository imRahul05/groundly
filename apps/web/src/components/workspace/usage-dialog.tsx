'use client';

import { Loader2, RotateCcw } from 'lucide-react';
import type { DemoTokenQuota, UsageSummaryResponse, UsageTotals } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { findModelLabel } from '@/components/workspace/chat-message-view';
import { useUsageSummary } from '@/hooks/use-usage-summary';
import { formatUsd } from '@/lib/format';
import { formatTokens, getAllowanceLeft } from '@/lib/usage-summary';

interface UsageDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** Shared-key allowance; null unless the chosen model runs on it. */
  allowance: DemoTokenQuota | null;
}

function modelName(modelId: string): string {
  return findModelLabel(modelId) ?? modelId;
}

function pluralAnswers(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? 'answer' : 'answers'}`;
}

/** What the account has cost so far, in plain words. */
export function UsageDialog({ isOpen, onOpenChange, allowance }: UsageDialogProps) {
  const usage = useUsageSummary(isOpen);
  const left = allowance ? getAllowanceLeft(allowance) : null;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Usage</DialogTitle>
          <DialogDescription>What your answers have cost so far.</DialogDescription>
        </DialogHeader>

        {left && (
          <Row label="Free allowance left" value={`${formatTokens(left.left)} of ${formatTokens(left.limit)}`} />
        )}

        {usage.isPending ? (
          <div role="status" className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            Loading your usage…
          </div>
        ) : usage.isError ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center">
            <p className="font-prose text-[13px] text-muted-foreground">
              Your usage could not be loaded.
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void usage.refetch()} className="h-11 sm:h-8">
              <RotateCcw className="mr-1.5 size-3.5" />
              Try again
            </Button>
          </div>
        ) : usage.data.allTime.answers === 0 ? (
          <p className="py-6 text-center font-prose text-[13px] text-muted-foreground">
            No answers yet. Ask a question and its cost shows up here.
          </p>
        ) : (
          <UsageBody data={usage.data} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function UsageBody({ data }: { data: UsageSummaryResponse }) {
  const hasUnpriced = data.allTime.unpricedAnswers > 0;
  return (
    <div className="space-y-5 font-prose text-[13px]">
      <Totals title="This month" totals={data.thisMonth} />
      <Totals title="All time" totals={data.allTime} />

      <section aria-labelledby="usage-by-model" className="space-y-2">
        <h3 id="usage-by-model" className="text-xs font-medium text-muted-foreground">
          Cost by model
        </h3>
        <ul className="divide-y divide-border/70 rounded-xl border border-border/80">
          {data.byModel.slice(0, 6).map((model) => (
            <li key={model.modelId} className="flex items-baseline justify-between gap-3 px-3 py-2.5">
              <span className="min-w-0">
                <span className="block truncate font-medium">{modelName(model.modelId)}</span>
                <span className="block text-xs text-muted-foreground">
                  {pluralAnswers(model.answers)} · {formatTokens(model.tokens)} tokens
                </span>
              </span>
              <span className="shrink-0 tabular-nums">{formatUsd(model.costUsd)}</span>
            </li>
          ))}
        </ul>
      </section>

      <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
        <li>Prices are the providers&apos; list prices.</li>
        <li>Reading your files is not included.</li>
        <li>Answers in deleted chats are not counted.</li>
        {hasUnpriced && (
          <li>
            Some older answers have no price ({data.allTime.unpricedAnswers.toLocaleString()}), so
            the cost is at least this much.
          </li>
        )}
      </ul>
    </div>
  );
}

function Totals({ title, totals }: { title: string; totals: UsageTotals }) {
  return (
    <section aria-label={title} className="space-y-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <Row label={formatUsd(totals.costUsd)} value={pluralAnswers(totals.answers)} isLead />
      <p className="text-xs text-muted-foreground">{formatTokens(totals.tokens)} tokens</p>
    </section>
  );
}

function Row({ label, value, isLead = false }: { label: string; value: string; isLead?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 font-prose text-[13px]">
      <span className={isLead ? 'text-lg font-semibold tabular-nums' : 'text-muted-foreground'}>{label}</span>
      <span className={isLead ? 'text-muted-foreground' : 'font-medium tabular-nums'}>{value}</span>
    </div>
  );
}
