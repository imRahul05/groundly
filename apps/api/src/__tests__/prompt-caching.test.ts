import { describe, expect, it } from 'vitest';
import { LLM_PROVIDERS } from '@groundly/shared';
import {
  buildPromptHistory,
  type NormalizedChatMessage,
} from '../services/chat-history.js';
import {
  buildGroundedMessages,
  withPromptCacheKey,
} from '../services/prompt-builder.js';

function makeTurns(count: number, from = 0): NormalizedChatMessage[] {
  return Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return n % 2 === 0
      ? { role: 'user', text: `Question ${n}?` }
      : { role: 'assistant', text: `Answer ${n} is documented. [2]` };
  });
}

/** Everything the provider sees before the newest question. */
function cacheablePrefix(total: number): string {
  const messages = buildGroundedMessages({
    history: { turns: makeTurns(total), skippedCount: 0 },
    contextBlock: '<block>whole document set</block>',
    isFullContext: true,
    userQuery: 'newest',
  });
  return JSON.stringify(
    messages.slice(0, -1).map((m) => ({
      role: m.role,
      text:
        typeof m.content === 'string'
          ? m.content
          : m.content.map((p) => ('text' in p ? p.text : '')),
    }))
  );
}

describe('prompt layout for provider caching', () => {
  it('keeps the previous turn as an exact prefix of the next one', () => {
    for (const total of [2, 4, 6, 8, 12, 14, 16]) {
      const current = cacheablePrefix(total);
      const next = cacheablePrefix(total + 2);
      expect(next.startsWith(current.slice(0, -1))).toBe(true);
    }
  });

  it('puts whole documents before the history and searched passages after it', () => {
    const base = {
      history: { turns: makeTurns(2), skippedCount: 0 },
      contextBlock: 'PASSAGES',
      userQuery: 'What is the fee?',
    };
    const full = buildGroundedMessages({ ...base, isFullContext: true });
    expect(JSON.stringify(full[0])).toContain('PASSAGES');
    expect(JSON.stringify(full.at(-1))).not.toContain('PASSAGES');

    const searched = buildGroundedMessages({ ...base, isFullContext: false });
    expect(JSON.stringify(searched[0])).not.toContain('PASSAGES');
    expect(JSON.stringify(searched.at(-1))).toContain('PASSAGES');
  });

  it('always alternates roles and ends with the question', () => {
    const unanswered: NormalizedChatMessage[] = [
      { role: 'user', text: 'First?' },
      { role: 'user', text: 'Second, after a failed turn?' },
    ];
    for (const turns of [[], makeTurns(2), makeTurns(5), unanswered]) {
      for (const isFullContext of [true, false]) {
        const messages = buildGroundedMessages({
          history: { turns, skippedCount: 0 },
          contextBlock: 'PASSAGES',
          isFullContext,
          userQuery: 'Final question?',
        });
        messages.forEach((m, i) =>
          expect(m.role).toBe(i % 2 === 0 ? 'user' : 'assistant')
        );
        expect(JSON.stringify(messages.at(-1))).toContain('Final question?');
        expect(JSON.stringify(messages).split('PASSAGES')).toHaveLength(2);
      }
    }
  });

  it('adds a cache key only for OpenAI and never exposes the scope', () => {
    const options = { google: { thinkingConfig: { includeThoughts: true } } };
    expect(withPromptCacheKey(LLM_PROVIDERS.GOOGLE, options, 'scope')).toBe(
      options
    );
    const openai = withPromptCacheKey(LLM_PROVIDERS.OPENAI, {}, 'scope');
    expect(openai.openai?.promptCacheKey).toMatch(/^[a-f0-9]{32}$/);
  });
});

describe('history compaction', () => {
  it('drops old citation numbers, which would point at the wrong passages', () => {
    const text = JSON.stringify(
      buildPromptHistory({ turns: makeTurns(4), skippedCount: 0 })
    );
    expect(text).toContain('Answer 1 is documented.');
    expect(text).not.toContain('[2]');
  });

  it('keeps recent turns and stays bounded in very long chats', () => {
    const total = 200;
    const loaded = 28;
    const history = buildPromptHistory({
      turns: makeTurns(loaded, total - loaded),
      skippedCount: total - loaded,
    });
    const text = history.map((m) => m.text).join('\n');
    for (let n = total - 4; n < total; n++) {
      expect(text).toContain(n % 2 === 0 ? `Question ${n}?` : `Answer ${n} `);
    }
    expect(history.length).toBeLessThanOrEqual(13);
  });

  it('is empty for a new chat', () => {
    expect(buildPromptHistory({ turns: [], skippedCount: 0 })).toEqual([]);
  });
});
