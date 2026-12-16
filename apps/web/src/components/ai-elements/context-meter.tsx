'use client';

import { Gauge, ShieldCheck } from 'lucide-react';
import type { TokenUsageMetrics } from '@groundly/shared';
import { formatUsd } from '@/lib/format';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import { Progress } from '@/components/ui/progress';

interface ContextMeterProps {
  usage: TokenUsageMetrics | null;
  chatTotalTokens?: number;
  /** Null when some answers in the chat have no recorded cost. */
  chatTotalCostUsd?: number | null;
  compact?: boolean;
}

function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return value.toLocaleString();
}

export function ContextMeter({
  usage,
  chatTotalTokens,
  chatTotalCostUsd = null,
  compact = false,
}: ContextMeterProps) {
  if (!usage) {
    return null;
  }

  const ratio = Math.min(
    100,
    Math.round((usage.totalTokens / Math.max(usage.contextWindow, 1)) * 1000) /
      10
  );
  const remainingWindow = Math.max(0, usage.contextWindow - usage.totalTokens);
  const showChatTotal =
    typeof chatTotalTokens === 'number' && chatTotalTokens > usage.totalTokens;

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={120}
        closeDelay={120}
        render={
          compact ? (
            <button
              type="button"
              aria-label={`Context usage: ${usage.totalTokens.toLocaleString()} tokens (${ratio}%)`}
              className="inline-flex size-9 shrink-0 cursor-pointer sm:size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          ) : (
            <button
              type="button"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-background px-2.5 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
            />
          )
        }
      >
        {compact ? (
          usage.wasAbstained ? (
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Gauge className="h-4 w-4" />
          )
        ) : usage.wasAbstained ? (
          <>
            <ShieldCheck className="h-3 w-3 text-emerald-600" />
            <span>{usage.totalTokens.toLocaleString()} tok (no answer)</span>
          </>
        ) : (
          <>
            <Gauge className="h-3 w-3" />
            <span>{usage.totalTokens.toLocaleString()} tok</span>
            <span className="text-muted-foreground/60">({ratio}%)</span>
          </>
        )}
      </HoverCardTrigger>

      <HoverCardContent
        side={compact ? 'top' : 'bottom'}
        align="end"
        sideOffset={8}
        className="w-64 space-y-2.5 p-3 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-foreground">
            Context Window ({ratio}%)
          </span>
          <span className="truncate font-mono text-[10px] text-muted-foreground">
            {usage.modelId}
          </span>
        </div>

        <Progress
          value={Math.min(100, Math.max(ratio, usage.totalTokens > 0 ? 2 : 0))}
          className="h-1.5"
        />

        <p className="font-mono text-[10px] text-muted-foreground">
          {formatCompactTokens(usage.totalTokens)} /{' '}
          {formatCompactTokens(usage.contextWindow)} used ·{' '}
          {formatCompactTokens(remainingWindow)} left
        </p>

        <div className="space-y-1 font-mono text-[11px]">
          <MetricRow label="Context chunks" value={usage.contextChunkTokens} />
          <MetricRow label="Total input" value={usage.inputTokens} />
          {Boolean(usage.cachedInputTokens) && (
            <MetricRow
              label="↳ reused from cache"
              value={usage.cachedInputTokens ?? 0}
            />
          )}
          <MetricRow label="Reasoning (CoT)" value={usage.reasoningTokens} />
          <MetricRow label="Output" value={usage.outputTokens} />
          {Boolean(usage.overheadTokens) && (
            <MetricRow
              label="Routing & checks"
              value={usage.overheadTokens ?? 0}
            />
          )}
          <div className="flex items-center justify-between border-t border-border/60 pt-1 font-semibold text-foreground">
            <span>This turn</span>
            <span>{usage.totalTokens.toLocaleString()} tok</span>
          </div>
          {showChatTotal && (
            <div className="flex items-center justify-between text-muted-foreground">
              <span>Chat total (all turns)</span>
              <span className="font-semibold text-foreground">
                {chatTotalTokens.toLocaleString()} tok
              </span>
            </div>
          )}
        </div>

        {usage.costUsd !== undefined && (
          <div className="space-y-1 border-t border-border/60 pt-2 font-mono text-[11px]">
            <div className="flex items-center justify-between font-semibold text-foreground">
              <span>Estimated cost</span>
              <span>{formatUsd(usage.costUsd)}</span>
            </div>
            {showChatTotal && chatTotalCostUsd !== null && (
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Chat total</span>
                <span className="font-semibold text-foreground">
                  {formatUsd(chatTotalCostUsd)}
                </span>
              </div>
            )}
            <p className="font-prose text-[11px] text-muted-foreground">
              At the provider&apos;s list price. Reading your files is not included.
            </p>
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

function MetricRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between text-muted-foreground">
      <span>{label}</span>
      <span className="text-foreground">{value.toLocaleString()}</span>
    </div>
  );
}
