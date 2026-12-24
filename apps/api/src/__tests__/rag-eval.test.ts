import { afterEach, describe, expect, it } from 'vitest';
import {
  clearConversationUrlCache,
  getRecentConversationUrls,
  rememberConversationUrl,
} from '../answer/agentic-turn.js';
import { redactSecrets } from '../lib/errors.js';
import {
  checkExternalToolRateLimit,
  clearExternalToolRateLimits,
} from '../services/external/tools.js';
import { extractUrlsFromText } from '../services/external/url-extract.js';

describe('security & caching regression evals', () => {
  afterEach(() => {
    clearExternalToolRateLimits();
    clearConversationUrlCache();
  });

  it('blocks SSRF / internal network targets before they can enter prompts', () => {
    const adversarialUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'http://localhost:4100/api/health',
      'http://127.0.0.1:5432/',
      'http://10.0.0.1/internal',
      'http://172.16.0.1/admin',
      'http://192.168.1.1/router',
      'http://[::1]:3000/',
      'http://metadata.internal/compute',
    ];
    for (const url of adversarialUrls) {
      expect(extractUrlsFromText(`Read ${url}`)).toEqual([]);
    }
    expect(
      extractUrlsFromText('Check https://imrahul.me and http://localhost:4100')
    ).toEqual(['https://imrahul.me/']);
  });

  it('enforces per-user sliding-window rate limits without penalizing other users', () => {
    const t0 = 100_000;
    for (let i = 0; i < 3; i += 1) {
      expect(checkExternalToolRateLimit('user-1', t0 + i * 100, 3).allowed).toBe(
        true
      );
    }
    const blocked = checkExternalToolRateLimit('user-1', t0 + 500, 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);

    // Separate user is unaffected.
    expect(checkExternalToolRateLimit('user-2', t0 + 500, 3).allowed).toBe(true);

    // After the 60s window expires, user-1 is allowed again.
    expect(
      checkExternalToolRateLimit('user-1', t0 + 61_000, 3).allowed
    ).toBe(true);
  });

  it('isolates recent conversation URL memory by tenant + conversation scope', () => {
    rememberConversationUrl('user-a', 'conv-1', {
      url: 'https://imrahul.me/',
      title: 'Rahul Portfolio',
      domain: 'imrahul.me',
      snippet: 'Projects',
      content: 'Vela, Shortlist, LocalDrop',
    });

    expect(getRecentConversationUrls('user-a', 'conv-1')).toHaveLength(1);
    expect(getRecentConversationUrls('user-b', 'conv-1')).toEqual([]);
    expect(getRecentConversationUrls('user-a', 'conv-2')).toEqual([]);
  });

  it('redacts accidental secret tokens from streamed text', () => {
    expect(
      redactSecrets('Using key nvapi-1234567890abcdef1234567890 and Bearer secret.jwt.token')
    ).not.toContain('nvapi-1234567890');
  });
});
