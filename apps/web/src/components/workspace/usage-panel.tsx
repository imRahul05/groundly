'use client';

import { Loader2, RotateCcw } from 'lucide-react';
import {
  FREE_TIER_MODEL_IDS,
  getModelById,
  type DemoLlamaParseQuota,
  type DemoTokenQuota,
  type UsageSummaryResponse,
  type UsageTotals,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { findModelLabel } from '@/components/workspace/chat-message-view';
import { useUsageSummary } from '@/hooks/use-usage-summary';
import { formatUsd } from '@/lib/format';
import { cn } from '@/lib/utils';
import { formatQuestionsLeft, formatTokens, getAllowance } from '@/lib/usage-summary';

interface UsagePanelProps {
  /** Shared-key allowance; null unless the chosen model runs on it. */
  allowance: DemoTokenQuota | null;
  /** Shared LlamaParse credits; null when they use their own key or there is none. */
  readingAllowance: DemoLlamaParseQuota | null;
}

function modelName(modelId: string): string {
  return findModelLabel(modelId) ?? modelId;
}

/** "A, B and C", with each name once. */
function formatList(items: readonly string[]): string {
  const unique = [...new Set(items)];
  if (unique.length <= 1) return unique.join('');
  return `${unique.slice(0, -1).join(', ')} and ${unique.at(-1)}`;
}

function pluralAnswers(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? 'answer' : 'answers'}`;
}

/** What the account has cost so far, in plain words. */
export function UsagePanel({ allowance, readingAllowance }: UsagePanelProps) {
  const usage = useUsageSummary(true);

  return (
    <div className="space-y-[18px]">
        {allowance && (
          <AllowanceCard
            title="Chat tokens"
            used={allowance.used}
            limit={allowance.limit}
            questionsLeft={formatQuestionsLeft(getAllowance(allowance))}
            note={`Works with ${formatList(FREE_TIER_MODEL_IDS.map((id) => getModelById(id).label))} where this server offers them. Your own keys aren't counted here.`}
          />
        )}
        {readingAllowance && (
          <AllowanceCard
            title="LlamaParse credits"
            used={readingAllowance.used}
            limit={readingAllowance.limit}
            detail={`about ${toPages(readingAllowance.used, readingAllowance)} of ${toPages(readingAllowance.limit, readingAllowance)} pages`}
          />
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
    </div>
  );
}

function toPages(credits: number, quota: DemoLlamaParseQuota): string {
  return Math.floor(credits / quota.creditsPerPage).toLocaleString();
}

function AllowanceCard({
  title,
  used,
  limit,
  detail,
  note,
  questionsLeft = null,
}: {
  title: string;
  used: number;
  limit: number;
  detail?: string;
  note?: string;
  /** "about 3 questions left", for chat tokens. */
  questionsLeft?: string | null;
}) {
  // Same numbers as the sidebar and the chat meter: used out of the total.
  const free = getAllowance({ used, limit });
  const isUsedUp = free.isUsedUp;
  return (
    <section aria-label={title} className="rounded-[14px] border border-line p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px]">{title}</h3>
        <span
          className={cn(
            'inline-flex h-6 items-center rounded-full px-[9px] text-[12.5px] font-medium',
            isUsedUp ? 'bg-bad-soft text-destructive' : 'bg-sunk text-muted-foreground'
          )}
        >
          {isUsedUp ? 'Used up' : 'Free tier'}
        </span>
      </div>
      <p className="text-[26px] leading-tight font-semibold tracking-[-0.01em]">
        {free.used.toLocaleString()}{' '}
        <small className="text-sm font-normal tracking-normal text-faint">
          of {free.limit.toLocaleString()} used{detail && ` · ${detail}`}
        </small>
      </p>
      <span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-sunk">
        <span
          className={cn('block h-full rounded-full', isUsedUp ? 'bg-destructive' : 'bg-foreground/70')}
          style={{ width: `${free.usedPercent}%` }}
        />
      </span>
      <p className="mt-2 text-[12.5px] text-faint">
        {free.left.toLocaleString()} left{questionsLeft && `, ${questionsLeft}`}{note && `. ${note}`}
      </p>
    </section>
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
