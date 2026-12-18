import { runInBackground } from '../lib/background.js';
import {
  reserveDemoTokens,
  settleDemoTokens,
} from '../services/demo-quota.js';
import type { UsageLedger } from '../langgraph/ledger.js';

/** Cached input costs about a tenth of fresh input on every provider here. */
const CACHED_TOKEN_DISCOUNT = 0.9;

/**
 * The shared-key allowance for one turn: tokens are booked first, and the
 * real total settles the booking once, whatever way the turn ends.
 */
export class DemoBooking {
  private reserved = 0;
  private settled = false;

  constructor(
    private readonly userId: string,
    private readonly isDemoKey: boolean,
    private readonly ledger: UsageLedger
  ) {}

  get reservation(): number {
    return this.reserved;
  }

  async reserve(tokens: number): Promise<void> {
    if (!this.isDemoKey) {
      return;
    }
    await reserveDemoTokens(this.userId, tokens);
    this.reserved += tokens;
  }

  /**
   * What settling with `answerTokens` takes from the free allowance, helper
   * calls included; null when the turn does not run on the shared key.
   */
  chargeFor(answerTokens: number): number | null {
    return this.isDemoKey
      ? Math.max(0, Math.round(answerTokens + this.ledger.totals().helperTokens))
      : null;
  }

  /** `answerTokens` is what the answer used; helper calls are added here. */
  settle(answerTokens: number): void {
    const charged = this.chargeFor(answerTokens);
    if (charged === null || this.settled) {
      return;
    }
    this.settled = true;
    runInBackground(settleDemoTokens(this.userId, this.reserved, charged), 'demo-quota');
  }

  /** Tokens to settle for an answer: cached input is billed at what it costs. */
  billableAnswerTokens(answerTokens: number, cachedInputTokens: number): number {
    // Some providers report no usage; keep the estimate rather than refunding it.
    return answerTokens > 0
      ? answerTokens - cachedInputTokens * CACHED_TOKEN_DISCOUNT
      : this.reserved;
  }
}
