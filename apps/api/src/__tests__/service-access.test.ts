import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CitationItem } from '@groundly/shared';

const DOC_A = '11111111-1111-4111-8111-111111111111';
const DOC_B = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const GOOD_KEY = `gly_${'a'.repeat(43)}`;
const READ_ONLY_KEY = `gly_${'b'.repeat(43)}`;

vi.mock('../db/client.js', () => ({ db: {}, withTenantDb: vi.fn() }));
vi.mock('../access/access-keys.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../access/access-keys.js')>();
  return {
    ...actual,
    verifyAccessKey: vi.fn(async (token: string, via: 'api' | 'mcp') => {
      if (token === GOOD_KEY) {
        return {
          userId: USER,
          via,
          keyId: 'key-1',
          clientId: null,
          scopes: new Set(['read', 'ask']),
          documentIds: null,
        };
      }
      if (token === READ_ONLY_KEY) {
        return {
          userId: USER,
          via,
          keyId: 'key-2',
          clientId: null,
          scopes: new Set(['read']),
          documentIds: [DOC_A],
        };
      }
      return null;
    }),
  };
});
vi.mock('../access/oauth.js', () => ({ verifyMcpOAuthToken: vi.fn(async () => null) }));
vi.mock('../chat/start-turn.js', () => ({
  startTurn: vi.fn(async () => ({ conversation: { id: 'conv-1', title: 'Test' } })),
}));

const citation: CitationItem = {
  index: 1,
  documentId: DOC_A,
  documentTitle: 'Lease',
  versionNumber: 1,
  pageNumber: 4,
  sectionPath: 'Rent',
  text: 'Rent is due on the 1st.',
} as unknown as CitationItem;

vi.mock('../services/rag.js', () => ({
  retrieveGroundedContext: vi.fn(async () => ({ citations: [citation, citation], activeDocumentCount: 2 })),
}));
vi.mock('../answer/engine.js', () => ({
  answerQuestion: vi.fn(async (_request: unknown, sink: import('../answer/sink.js').AnswerSink) => {
    sink.start({ id: 'conv-1', title: 'Test' });
    sink.trace({ id: 'search', label: 'Searching documents', status: 'done' } as never);
    sink.citations([citation], 'high' as never);
    sink.answerDelta('Rent is due ');
    sink.answerDelta('on the 1st [1].');
    const result = {
      conversationId: 'conv-1',
      userMessageId: 'u-1',
      assistantMessageId: 'a-1',
      text: 'Rent is due on the 1st [1].',
      reasoning: 'secret thoughts',
      citations: [citation],
      confidence: 'high',
      verification: null,
      usage: { modelId: 'test-model', totalTokens: 42, costUsd: 0.001 },
    };
    sink.finish(result as never);
    return result;
  }),
}));

const { generateAccessKey, hashAccessKey, looksLikeAccessKey } = await import('../access/access-keys.js');
const { resolveDocumentScope, requireScope, normalizeScopes, CallerScopeError } = await import(
  '../access/caller.js'
);
const { answerQuestion } = await import('../answer/engine.js');
const { retrieveGroundedContext } = await import('../services/rag.js');
const { v1Router } = await import('../routes/v1.js');
const { mcpRouter } = await import('../routes/mcp.js');

type Caller = import('../access/caller.js').Caller;

function caller(overrides: Partial<Caller> = {}): Caller {
  return {
    userId: USER,
    via: 'api',
    keyId: 'k',
    clientId: null,
    scopes: new Set(['read', 'ask']),
    documentIds: null,
    ...overrides,
  };
}

describe('access keys', () => {
  it('generates keys that look like keys and hash stably', () => {
    const key = generateAccessKey();
    expect(key.startsWith('gly_')).toBe(true);
    expect(looksLikeAccessKey(key)).toBe(true);
    expect(hashAccessKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAccessKey(key)).toBe(hashAccessKey(key));
    expect(generateAccessKey()).not.toBe(key);
  });

  it('rejects tokens that are not access keys', () => {
    expect(looksLikeAccessKey('gly_short')).toBe(false);
    expect(looksLikeAccessKey(`sk_${'a'.repeat(43)}`)).toBe(false);
    expect(looksLikeAccessKey('eyJhbGciOiJFZERTQSJ9.e30.sig')).toBe(false);
  });
});

describe('caller scope', () => {
  it('keeps unknown scopes out', () => {
    expect([...normalizeScopes(['read', 'admin', 'ask'])].sort()).toEqual(['ask', 'read']);
  });

  it('refuses a scope the key lacks', () => {
    expect(() => requireScope(caller({ scopes: new Set(['read']) }), 'ask')).toThrow(CallerScopeError);
    expect(() => requireScope(caller(), 'ask')).not.toThrow();
  });

  it('limits documents to the key allowlist', () => {
    const limited = caller({ documentIds: [DOC_A] });
    expect(resolveDocumentScope(limited, undefined)).toEqual([DOC_A]);
    expect(resolveDocumentScope(limited, [DOC_A])).toEqual([DOC_A]);
    expect(() => resolveDocumentScope(limited, [DOC_B])).toThrow(CallerScopeError);
    expect(resolveDocumentScope(caller(), undefined)).toBeUndefined();
    expect(resolveDocumentScope(caller(), [DOC_B])).toEqual([DOC_B]);
  });
});

describe('/v1 and /mcp over HTTP', () => {
  let base = '';
  let close: () => void = () => undefined;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/v1', v1Router);
    app.use('/mcp', mcpRouter);
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());
  beforeEach(() => {
    vi.mocked(answerQuestion).mockClear();
    vi.mocked(retrieveGroundedContext).mockClear();
  });

  const auth = (key: string) => ({ authorization: `Bearer ${key}`, 'content-type': 'application/json' });

  it('refuses requests without a valid key', async () => {
    const none = await fetch(`${base}/v1/search`, { method: 'POST' });
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain('Bearer');
    const bad = await fetch(`${base}/v1/search`, {
      method: 'POST',
      headers: auth(`gly_${'z'.repeat(43)}`),
      body: '{}',
    });
    expect(bad.status).toBe(401);
    expect(bad.headers.get('www-authenticate')).toContain('invalid_token');
  });

  it('searches and caps the passages at the limit', async () => {
    const res = await fetch(`${base}/v1/search`, {
      method: 'POST',
      headers: auth(GOOD_KEY),
      body: JSON.stringify({ query: 'rent', limit: 1 }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { passages: unknown[] };
    expect(body.passages).toHaveLength(1);
  });

  it('answers as JSON without the model reasoning', async () => {
    const res = await fetch(`${base}/v1/answers`, {
      method: 'POST',
      headers: auth(GOOD_KEY),
      body: JSON.stringify({ question: 'When is rent due?' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.answer).toBe('Rent is due on the 1st [1].');
    expect(body.conversationId).toBe('conv-1');
    expect(body.usage).toEqual({ modelId: 'test-model', totalTokens: 42, costUsd: 0.001, freeTokens: null });
    expect(JSON.stringify(body)).not.toContain('secret thoughts');
    expect(answerQuestion).toHaveBeenCalledOnce();
    expect(vi.mocked(answerQuestion).mock.calls[0]?.[0]).toMatchObject({
      userId: USER,
      sessionKeys: undefined,
    });
  });

  it('streams an answer as server-sent events', async () => {
    const res = await fetch(`${base}/v1/answers`, {
      method: 'POST',
      headers: { ...auth(GOOD_KEY), accept: 'text/event-stream' },
      body: JSON.stringify({ question: 'When is rent due?' }),
    });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const text = await res.text();
    const events = [...text.matchAll(/^event: (\w+)$/gm)].map((m) => m[1]);
    expect(events).toEqual(['conversation', 'step', 'citations', 'delta', 'delta', 'done']);
    expect(text).not.toContain('secret thoughts');
  });

  it('refuses answers to a read-only key and documents outside its list', async () => {
    const ask = await fetch(`${base}/v1/answers`, {
      method: 'POST',
      headers: auth(READ_ONLY_KEY),
      body: JSON.stringify({ question: 'When is rent due?' }),
    });
    expect(ask.status).toBe(403);
    const search = await fetch(`${base}/v1/search`, {
      method: 'POST',
      headers: auth(READ_ONLY_KEY),
      body: JSON.stringify({ query: 'rent', documentIds: [DOC_B] }),
    });
    expect(search.status).toBe(403);
    expect(answerQuestion).not.toHaveBeenCalled();
  });

  async function mcp(key: string, method: string, params: Record<string, unknown> = {}) {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...auth(key), accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const raw = await res.text();
    const json = raw.startsWith('{') ? raw : (raw.match(/^data: (.*)$/m)?.[1] ?? raw);
    return { status: res.status, body: JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown } };
  }

  it('serves 2026-07-28 MCP clients without a session', async () => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...auth(GOOD_KEY), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': {name:'t',version:'1'}, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { tools: Array<{ name: string }> } };
    expect(body.result.tools.map((t) => t.name)).toContain('ask_documents');
  });

  it('refuses MCP requests without a key', async () => {
    const res = await fetch(`${base}/mcp`, { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
  });

  it('lists only the MCP tools the key may use', async () => {
    await mcp(GOOD_KEY, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    const full = await mcp(GOOD_KEY, 'tools/list');
    const names = (full.body.result?.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(names).toEqual(['ask_documents', 'list_documents', 'search_documents']);

    const readOnly = await mcp(READ_ONLY_KEY, 'tools/list');
    const readNames = (readOnly.body.result?.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(readNames).toEqual(['list_documents', 'search_documents']);
  });

  it('answers through the ask_documents MCP tool', async () => {
    const { body } = await mcp(GOOD_KEY, 'tools/call', {
      name: 'ask_documents',
      arguments: { question: 'When is rent due?' },
    });
    const result = body.result as { content: Array<{ text: string }>; structuredContent: { answer: string } };
    expect(result.structuredContent.answer).toBe('Rent is due on the 1st [1].');
    expect(result.content[0]?.text).toContain('Sources:');
    expect(result.content[0]?.text).toContain('Lease, page 4');
  });
});
