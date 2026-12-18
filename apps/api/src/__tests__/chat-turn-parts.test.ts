import { describe, expect, it, vi } from 'vitest';
import { buildAbstentionText, getIncompleteAnswerNotice } from '../chat/answer-text.js';

vi.mock('../services/demo-quota.js', () => ({
  reserveDemoTokens: vi.fn(),
  settleDemoTokens: vi.fn(async () => undefined),
}));
const { DemoBooking } = await import('../chat/turn-account.js');
const { UsageLedger } = await import('../langgraph/ledger.js');
const { settleDemoTokens, reserveDemoTokens } = await import('../services/demo-quota.js');

describe('answer notices', () => {
  it('explains a cut-off, a blocked and an empty answer, and says nothing about a complete one', () => {
    expect(getIncompleteAnswerNotice('text', 'length')).toContain('length limit');
    expect(getIncompleteAnswerNotice('', 'content-filter')).toContain('blocked');
    expect(getIncompleteAnswerNotice('  ', 'stop')).toContain('empty answer');
    expect(getIncompleteAnswerNotice('fine', 'stop')).toBeNull();
  });

  it('words the abstention for no documents and for no match', () => {
    expect(buildAbstentionText(0)).toContain('Upload a PDF');
    expect(buildAbstentionText(3)).toContain('3 active document(s)');
  });
});

describe('shared-key booking', () => {
  it('settles once, with helper tokens added, and discounts cached input', async () => {
    const ledger = new UsageLedger();
    ledger.record('plan', 'gemini-3.5-flash-lite', {
      inputTokens: 100,
      outputTokens: 20,
      reasoningTokens: 0,
      cachedInputTokens: 0,
    });
    const booking = new DemoBooking('user-1', true, ledger);
    await booking.reserve(5_000);
    expect(reserveDemoTokens).toHaveBeenCalledWith('user-1', 5_000);
    expect(booking.billableAnswerTokens(1_000, 500)).toBe(550);
    expect(booking.billableAnswerTokens(0, 0)).toBe(5_000);
    booking.settle(550);
    booking.settle(0);
    await Promise.resolve();
    expect(settleDemoTokens).toHaveBeenCalledTimes(1);
    expect(settleDemoTokens).toHaveBeenCalledWith('user-1', 5_000, 670);
  });

  it('books nothing for a user with their own key', async () => {
    const booking = new DemoBooking('user-2', false, new UsageLedger());
    await booking.reserve(5_000);
    booking.settle(100);
    expect(reserveDemoTokens).toHaveBeenCalledTimes(1);
    expect(settleDemoTokens).toHaveBeenCalledTimes(1);
  });

  it('reports the same charge that settle bills, and none on an own key', async () => {
    const ledger = new UsageLedger();
    ledger.record('plan', 'gemini-3.5-flash-lite', {
      inputTokens: 100,
      outputTokens: 20,
      reasoningTokens: 0,
      cachedInputTokens: 0,
    });
    const booking = new DemoBooking('user-3', true, ledger);
    await booking.reserve(5_000);
    expect(booking.chargeFor(550.4)).toBe(670);
    booking.settle(550.4);
    await Promise.resolve();
    expect(settleDemoTokens).toHaveBeenLastCalledWith('user-3', 5_000, 670);
    expect(new DemoBooking('user-4', false, ledger).chargeFor(550)).toBeNull();
  });
});
