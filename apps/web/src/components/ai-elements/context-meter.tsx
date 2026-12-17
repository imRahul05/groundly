'use client';

import { ChevronDown, Gauge } from 'lucide-react';
import type { DemoTokenQuota, TokenUsageMetrics } from '@groundly/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import { formatUsd } from '@/lib/format';
import {
  formatTokens,
  getAllowanceLeft,
  getChatMemory,
} from '@/lib/usage-summary';

interface ContextMeterProps {
  usage: TokenUsageMetrics | null;
  /** Null when some answers in the chat have no recorded cost. */
  chatCostUsd: number | null;
  /** Shared-key allowance; null unless the chosen model runs on it. */
  allowance: DemoTokenQuota | null;
}

/**
 * Cost and memory for the chat, in four plain lines. Everything else is under
 * "Details".
 */
export function ContextMeter({ usage, chatCostUsd, allowance }: ContextMeterProps) {
  if (!usage) {
    return null;
  }
  const memory = getChatMemory(usage);
  const left = allowance ? getAllowanceLeft(allowance) : null;

  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Cost and memory: chat memory ${memory.percent}% used`}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-muted/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-muted sm:size-8"
      >
        <Gauge aria-hidden="true" className="size-4" />
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-72 space-y-2.5 p-3.5 font-prose text-[13px]">
        <dl className="space-y-1.5">
          <Line
            label="This answer"
            value={usage.costUsd !== undefined ? formatUsd(usage.costUsd) : 'Not priced'}
          />
          <Line
            label="This chat"
            value={chatCostUsd !== null ? formatUsd(chatCostUsd) : 'Not priced for every answer'}
          />
          <Line
            label="Chat memory"
            value={`${formatTokens(memory.usedTokens)} of ${formatTokens(memory.contextWindow)} (${memory.percent}%)`}
          />
        </dl>
        <Progress
          aria-label="Chat memory used"
          value={Math.min(100, Math.max(memory.percent, memory.usedTokens > 0 ? 2 : 0))}
          className="h-1"
        />
        {left && (
          <dl>
            <Line
              label="Free allowance left"
              value={`${formatTokens(left.left)} of ${formatTokens(left.limit)}`}
            />
          </dl>
        )}

        <Collapsible>
          <CollapsibleTrigger className="group flex min-h-8 items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            Details
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 transition-transform group-data-panel-open:rotate-180 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-1 pt-2 font-mono text-[11px]">
            <Detail label="Model" text={usage.modelId} />
            <Detail label="Passages sent" value={usage.contextChunkTokens} />
            <Detail label="Total input" value={usage.inputTokens} />
            {Boolean(usage.cachedInputTokens) && (
              <Detail label="Reused from cache" value={usage.cachedInputTokens ?? 0} />
            )}
            <Detail label="Reasoning" value={usage.reasoningTokens} />
            <Detail label="Output" value={usage.outputTokens} />
            {Boolean(usage.overheadTokens) && (
              <Detail label="Routing and checks" value={usage.overheadTokens ?? 0} />
            )}
            <Detail label="This turn, all calls" value={usage.totalTokens} />
            <p className="pt-1.5 font-prose text-[11px] text-muted-foreground">
              Prices are the provider&apos;s list prices. Reading your files is
              not included.
              {usage.wasAbstained && ' This turn found no answer, so only the search and checks ran.'}
            </p>
          </CollapsibleContent>
        </Collapsible>
      </PopoverContent>
    </Popover>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium text-foreground tabular-nums">{value}</dd>
    </div>
  );
}

function Detail({ label, value, text }: { label: string; value?: number; text?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-muted-foreground">
      <span>{label}</span>
      <span className="truncate text-foreground">{text ?? (value ?? 0).toLocaleString()}</span>
    </div>
  );
}
