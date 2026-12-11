'use client';

import { Gauge, ShieldCheck } from 'lucide-react';
import type { TokenUsageMetrics } from '@verilens/shared';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import { Progress } from '@/components/ui/progress';

interface ContextMeterProps {
  usage: TokenUsageMetrics | null;
}

export function ContextMeter({ usage }: ContextMeterProps) {
  if (!usage) {
    return null;
  }

  const ratio = Math.min(
    100,
    Math.round((usage.totalTokens / Math.max(usage.contextWindow, 1)) * 1000) /
      10
  );

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={150}
        render={
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background px-2.5 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          />
        }
      >
        {usage.wasAbstained ? (
          <>
            <ShieldCheck className="h-3 w-3 text-emerald-600" />
            <span>0 LLM tokens (abstained)</span>
          </>
        ) : (
          <>
            <Gauge className="h-3 w-3" />
            <span>{usage.totalTokens.toLocaleString()} tok</span>
            <span className="text-muted-foreground/60">({ratio}%)</span>
          </>
        )}
      </HoverCardTrigger>

      <HoverCardContent align="end" className="w-64 space-y-2.5 p-3 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground">
            Token Efficiency Budget
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {usage.modelId}
          </span>
        </div>

        <Progress value={Math.min(100, Math.max(ratio, usage.totalTokens > 0 ? 2 : 0))} className="h-1.5" />

        <div className="space-y-1 font-mono text-[11px]">
          <MetricRow label="Context chunks" value={usage.contextChunkTokens} />
          <MetricRow label="Total input" value={usage.inputTokens} />
          <MetricRow label="Reasoning (CoT)" value={usage.reasoningTokens} />
          <MetricRow label="Output" value={usage.outputTokens} />
          <div className="flex items-center justify-between border-t border-border/60 pt-1 font-semibold text-foreground">
            <span>Total</span>
            <span>{usage.totalTokens.toLocaleString()}</span>
          </div>
        </div>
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
