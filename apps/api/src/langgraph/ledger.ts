import { estimateCostUsd } from '@groundly/shared';
import type { ModelUsage } from './ports.js';

export type CallRole =
  | 'plan'
  | 'assess'
  | 'worker'
  | 'look'
  | 'check'
  | 'generate';

export interface CallRecord {
  role: CallRole;
  modelId: string;
  usage: ModelUsage;
}

export interface UsageTotals {
  /** Every model call of the turn, helpers and answers alike. */
  modelCalls: number;
  helperCalls: number;
  answerCalls: number;
  workerCalls: number;
  /** Second looks, made with the answer model. */
  lookCalls: number;
  /** Sum over the answer calls; a regenerated answer counts twice. */
  answer: ModelUsage;
  answerTokens: number;
  /** Tokens of all helper calls. */
  helperTokens: number;
  /** Null when any call has no known price. */
  answerCostUsd: number | null;
  helperCostUsd: number | null;
}

function totalTokens(usage: ModelUsage): number {
  return usage.inputTokens + usage.outputTokens;
}

function addCost(sum: number | null, cost: number | null): number | null {
  return sum === null || cost === null ? null : sum + cost;
}

/** Collects the usage of every model call so none is missed or counted twice. */
export class UsageLedger {
  private readonly records: CallRecord[] = [];

  record(role: CallRole, modelId: string, usage: ModelUsage): void {
    this.records.push({ role, modelId, usage });
  }

  get calls(): readonly CallRecord[] {
    return this.records;
  }

  countCalls(role: CallRole): number {
    return this.records.filter((r) => r.role === role).length;
  }

  totals(): UsageTotals {
    const answer: ModelUsage = {
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedInputTokens: 0,
    };
    let helperTokens = 0;
    let answerCostUsd: number | null = 0;
    let helperCostUsd: number | null = 0;
    let answerCalls = 0;

    for (const { role, modelId, usage } of this.records) {
      const cost = estimateCostUsd(modelId, {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedInputTokens: usage.cachedInputTokens,
        cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      });
      if (role === 'generate') {
        answerCalls += 1;
        answer.inputTokens += usage.inputTokens;
        answer.outputTokens += usage.outputTokens;
        answer.reasoningTokens += usage.reasoningTokens;
        answer.cachedInputTokens += usage.cachedInputTokens;
        answerCostUsd = addCost(answerCostUsd, cost);
      } else {
        helperTokens += totalTokens(usage);
        helperCostUsd = addCost(helperCostUsd, cost);
      }
    }

    return {
      modelCalls: this.records.length,
      helperCalls: this.records.length - answerCalls,
      answerCalls,
      workerCalls: this.countCalls('worker'),
      lookCalls: this.countCalls('look'),
      answer,
      answerTokens: totalTokens(answer),
      helperTokens,
      answerCostUsd,
      helperCostUsd,
    };
  }
}
