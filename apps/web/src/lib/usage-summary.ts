import type { TokenUsageMetrics } from '@groundly/shared';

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

export interface Allowance {
  used: number;
  limit: number;
  left: number;
  /** 0 to 100, how much of the allowance is used. */
  usedPercent: number;
  isUsedUp: boolean;
  /** 80% or more is used. */
  isLow: boolean;
  /** About how many more answers fit, from the user's own average; null when unknown. */
  questionsLeft: number | null;
  /** Not used up, but about one answer or less is left. */
  isAlmostOut: boolean;
}

/**
 * The free allowance, the one way every screen shows it: tokens used out of
 * the total, across all chats.
 */
export function getAllowance(quota: { used: number; limit: number; tokensPerAnswer?: number }): Allowance {
  const limit = Math.max(quota.limit, 1);
  const used = Math.min(Math.max(quota.used, 0), limit);
  const usedPercent = Math.round((used / limit) * 100);
  const left = limit - used;
  const questionsLeft =
    quota.tokensPerAnswer && quota.tokensPerAnswer > 0 ? Math.floor(left / quota.tokensPerAnswer) : null;
  return {
    used,
    limit,
    left,
    usedPercent,
    isUsedUp: used >= limit,
    isLow: usedPercent >= 80,
    questionsLeft,
    isAlmostOut: used < limit && questionsLeft !== null && questionsLeft <= 1,
  };
}

/** "about 3 questions left"; null when used up or unknown. */
export function formatQuestionsLeft(allowance: Allowance): string | null {
  if (allowance.isUsedUp || allowance.questionsLeft === null) return null;
  if (allowance.questionsLeft === 0) return 'less than 1 question left';
  return `about ${allowance.questionsLeft} ${allowance.questionsLeft === 1 ? 'question' : 'questions'} left`;
}

/** "45.2k of 50k used" */
export function formatAllowance(allowance: Allowance): string {
  return `${formatTokens(allowance.used)} of ${formatTokens(allowance.limit)} used`;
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
