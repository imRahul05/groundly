import type { DemoTokenQuota, TokenUsageMetrics } from '@groundly/shared';

/** Pure numbers behind the token meter. */

export interface ChatMemory {
  /** Tokens the chat itself takes up; helper calls (routing, checks) are not counted. */
  usedTokens: number;
  contextWindow: number;
  /** 0 to 100, one decimal. */
  percent: number;
}

/**
 * How much of the model's memory the chat uses. Helper calls run on other
 * models and are not part of the chat, so `overheadTokens` is left out.
 */
export function getChatMemory(usage: TokenUsageMetrics): ChatMemory {
  const usedTokens = Math.max(usage.totalTokens - (usage.overheadTokens ?? 0), 0);
  const percent =
    Math.min(100, Math.round((usedTokens / Math.max(usage.contextWindow, 1)) * 1000) / 10);
  return { usedTokens, contextWindow: usage.contextWindow, percent };
}

export interface AllowanceLeft {
  left: number;
  limit: number;
}

export function getAllowanceLeft(quota: DemoTokenQuota): AllowanceLeft {
  return { left: Math.max(quota.limit - quota.used, 0), limit: quota.limit };
}

export function formatTokens(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return value.toLocaleString();
}
