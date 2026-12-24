import { afterEach, describe, expect, it } from 'vitest';
import { CHUNK_TYPES } from '@groundly/shared';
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
import type { HybridCandidate } from '../services/rag.js';
import { localPrecisionRerank } from '../services/rerank.js';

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

function makeCandidate(
  id: string,
  title: string,
  sectionPath: string,
  content: string,
  rrfScore: number
): HybridCandidate {
  return {
    chunkId: id,
    documentId: 'doc-1',
    documentTitle: title,
    versionNumber: 1,
    pageNumber: 1,
    sectionPath,
    chunkType: CHUNK_TYPES.TEXT,
    content,
    tokenCount: 50,
    semanticScore: rrfScore,
    lexicalScore: rrfScore,
    rrfScore,
  };
}

describe('provider-agnostic RAG precision reranker eval dataset', () => {
  const EVAL_CASES: readonly {
    name: string;
    query: string;
    expectedTopId: string;
    candidates: readonly HybridCandidate[];
  }[] = [
    {
      name: 'pre-existing disease waiting period clause',
      query: 'What is the pre-existing disease waiting period?',
      expectedTopId: 'ped-clause',
      candidates: [
        makeCandidate(
          'distractor-1',
          'Policy Wording',
          'General Definitions',
          'A disease means any illness or medical condition diagnosed by a registered physician.',
          0.032
        ),
        makeCandidate(
          'distractor-2',
          'Policy Wording',
          'Renewal Benefits',
          'Waiting periods may be reduced on continuity transfers subject to underwriting.',
          0.031
        ),
        makeCandidate(
          'ped-clause',
          'Policy Wording',
          'Waiting Periods > Pre-Existing Disease',
          'Expenses related to the treatment of a pre-existing disease (PED) and its direct complications shall be excluded until the expiry of 36 months of continuous coverage.',
          0.029
        ),
      ],
    },
    {
      name: 'room rent sub-limit table lookup',
      query: 'What is the room rent limit for single private room?',
      expectedTopId: 'room-rent',
      candidates: [
        makeCandidate(
          'distractor-1',
          'Policy Wording',
          'Hospitalization Overview',
          'In-patient hospitalization expenses are covered up to the base sum insured.',
          0.033
        ),
        makeCandidate(
          'room-rent',
          'Policy Wording',
          'Schedule of Benefits > Room Rent Limit',
          'Room rent limit: Single Private Room at actuals with no daily sub-limit cap.',
          0.028
        ),
        makeCandidate(
          'distractor-2',
          'Policy Wording',
          'Claim Procedure',
          'Submit hospital room bills and discharge summary within 15 days.',
          0.030
        ),
      ],
    },
    {
      name: 'resume project tech stack lookup',
      query: 'What tech stack does LocalDrop P2P file sharing use?',
      expectedTopId: 'localdrop',
      candidates: [
        makeCandidate(
          'vela',
          'Rahul Portfolio',
          'Projects > Vela',
          'Vela is a native Swift 6 macOS notch companion using SwiftUI and CryptoKit.',
          0.031
        ),
        makeCandidate(
          'shortlist',
          'Rahul Portfolio',
          'Projects > Shortlist',
          'Shortlist is a Chrome Extension MV3 resume matcher using Gemini Nano and Next.js.',
          0.030
        ),
        makeCandidate(
          'localdrop',
          'Rahul Portfolio',
          'Projects > LocalDrop',
          'LocalDrop is a P2P file sharing web app built with Next.js 16, WebRTC, WebSockets, OPFS, and Web Crypto.',
          0.028
        ),
      ],
    },
    {
      name: 'policy exclusions section alignment',
      query: 'Are cosmetic surgery procedures excluded under standard exclusions?',
      expectedTopId: 'exclusions',
      candidates: [
        makeCandidate(
          'distractor-1',
          'Policy Wording',
          'Covered Benefits',
          'Reconstructive plastic surgery following an accident is covered.',
          0.032
        ),
        makeCandidate(
          'exclusions',
          'Policy Wording',
          'Standard Exclusions > Cosmetic Surgery',
          'Standard exclusions: Cosmetic or plastic surgery procedures are excluded unless required due to accident or burns.',
          0.029
        ),
      ],
    },
  ];

  it('achieves 100% Recall@1 across the eval dataset (improving over noisy RRF order)', () => {
    let top1Hits = 0;
    for (const testCase of EVAL_CASES) {
      const reranked = localPrecisionRerank(testCase.query, testCase.candidates);
      if (reranked[0]?.chunkId === testCase.expectedTopId) {
        top1Hits += 1;
      }
      expect(reranked[0]?.chunkId, `Eval failed: ${testCase.name}`).toBe(
        testCase.expectedTopId
      );
    }
    expect(top1Hits / EVAL_CASES.length).toBe(1);
  });
});
