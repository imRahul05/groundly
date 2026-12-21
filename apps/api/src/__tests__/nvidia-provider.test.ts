import { afterEach, describe, expect, it, vi } from 'vitest';
import { APICallError } from 'ai';
import {
  EXTRA_LLM_PROVIDERS,
  FREE_TIER_MODEL_IDS,
  LLM_PROVIDERS,
  MODEL_AVAILABILITY_STATUSES,
  MODEL_IDS,
  MODEL_MODALITIES,
  MODEL_PRICING_CATEGORIES,
  NVIDIA_SPECIALISED_MODELS,
  PROVIDER_PRESETS,
  SPECIALISED_MODEL_CATEGORIES,
  getModelById,
  getModelsByProvider,
  isNvidiaNonChatModel,
} from '@groundly/shared';
import { listProviderModels, testExtraProviderKey } from '../services/extra-providers.js';
import { decryptApiKey, encryptApiKey } from '../services/vault.js';
import { redactSecrets, toClientErrorMessage } from '../lib/errors.js';

describe('NVIDIA provider registration & verified catalogue', () => {
  it('registers NVIDIA with official OpenAI-compatible endpoint and verified Nemotron 3.5 models', () => {
    const preset = PROVIDER_PRESETS[EXTRA_LLM_PROVIDERS.NVIDIA];
    expect(preset.baseURL).toBe('https://integrate.api.nvidia.com/v1');
    expect(preset.keyUrl).toBe('https://build.nvidia.com');
    expect(preset.keyCheck).toEqual({
      kind: 'chat',
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      fallbackModels: ['nvidia/nemotron-3.5-super-vl-120b-a12b'],
      disableThinking: true,
    });

    const models = getModelsByProvider(LLM_PROVIDERS.NVIDIA);
    expect(models.map((m) => m.id)).toEqual([
      'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia:nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia:nvidia/nemotron-3.5-bolt-e4b',
      'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
    ]);

    expect(models[0]?.availabilityStatus).toBe(MODEL_AVAILABILITY_STATUSES.AVAILABLE);
    expect(models[1]?.availabilityStatus).toBe(MODEL_AVAILABILITY_STATUSES.AVAILABLE);
    expect(models[2]?.availabilityStatus).toBe(MODEL_AVAILABILITY_STATUSES.LIMITED);
    expect(models[3]?.availabilityStatus).toBe(MODEL_AVAILABILITY_STATUSES.LIMITED);

    for (const model of models) {
      expect(model.pricingCategory).toBe(MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT);
      expect(model.requiresByok).toBe(true);
      expect(model.isReasoningCapable).toBe(true);
      expect(model.supportsStreaming).toBe(true);
      expect(model.specialisedCategory).toBe(SPECIALISED_MODEL_CATEGORIES.CHAT);
      expect(model.lastVerifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }

    const superVl = getModelById('nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b');
    expect(superVl.inputModalities).toEqual([
      MODEL_MODALITIES.TEXT,
      MODEL_MODALITIES.IMAGE,
      MODEL_MODALITIES.VIDEO,
    ]);
    expect(superVl.contextWindow).toBe(1_000_000);
  });

  it('preserves existing Gemini starter models unchanged', () => {
    expect(FREE_TIER_MODEL_IDS).toContain(MODEL_IDS.GOOGLE_HYDROGEN);
    expect(FREE_TIER_MODEL_IDS).toContain(MODEL_IDS.GOOGLE_GEMINI_3_5_LITE);
    expect(getModelById(MODEL_IDS.GOOGLE_HYDROGEN).provider).toBe(LLM_PROVIDERS.GOOGLE);
  });

  it('tracks specialised NVIDIA models separately and excludes them from chat listing', () => {
    expect(NVIDIA_SPECIALISED_MODELS.some((m) => m.model === 'nvidia/nemotron-3.5-decision-8b')).toBe(true);
    expect(isNvidiaNonChatModel('nvidia/nemotron-3.5-decision-8b')).toBe(true);
    expect(isNvidiaNonChatModel('nvidia/nemotron-3.5-embed-8b')).toBe(true);
    expect(isNvidiaNonChatModel('nvidia/llama-3.1-nemotron-safety-guard-8b-v3')).toBe(true);
    expect(isNvidiaNonChatModel('nvidia/riva-translate-4b-instruct-v2')).toBe(true);
    expect(isNvidiaNonChatModel('nvidia/nemotron-3.5-super-vl-120b-a12b')).toBe(false);
    expect(isNvidiaNonChatModel('nvidia/nemotron-3.5-bolt-e4b')).toBe(false);
  });
});

describe('NVIDIA live /models filtering & key verification (mocked)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('filters embeddings, safety guards, and decision models out of live NVIDIA /models', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
            { id: 'nvidia/nemotron-3.5-bolt-e4b' },
            { id: 'nvidia/nemotron-3.5-decision-8b' },
            { id: 'nvidia/nemotron-3.5-embed-8b' },
            { id: 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3' },
            { id: 'nvidia/riva-translate-4b-instruct-v2' },
            { id: 'qwen/qwen4-35b-a3b' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const list = await listProviderModels(EXTRA_LLM_PROVIDERS.NVIDIA, 'nvapi-test-key-123456');
    expect(list.error).toBeNull();
    expect(list.models.map((m) => m.model)).toEqual([
      'nvidia/nemotron-3.5-bolt-e4b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'qwen/qwen4-35b-a3b',
    ]);
  });

  it('maps NVIDIA key verification HTTP statuses cleanly without exposing secrets', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    const unauth = await testExtraProviderKey(EXTRA_LLM_PROVIDERS.NVIDIA, 'nvapi-bad-secret-123456');
    expect(unauth.isValid).toBe(false);
    expect(unauth.message).toContain('401');
    expect(unauth.message).not.toContain('nvapi-bad-secret-123456');

    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 403 }));
    const forbidden = await testExtraProviderKey(EXTRA_LLM_PROVIDERS.NVIDIA, 'nvapi-no-access-123456');
    expect(forbidden.isValid).toBe(false);
    expect(forbidden.message).toContain('403');

    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    const missing = await testExtraProviderKey(EXTRA_LLM_PROVIDERS.NVIDIA, 'nvapi-valid-key-123456');
    expect(missing.isValid).toBe(false);
    expect(missing.message).toContain('404');

    // Falls back to Super VL when the primary verification model times out
    const timeoutErr = new Error('The operation timed out');
    timeoutErr.name = 'TimeoutError';
    fetchSpy.mockRejectedValueOnce(timeoutErr);
    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const recovered = await testExtraProviderKey(EXTRA_LLM_PROVIDERS.NVIDIA, 'nvapi-valid-key-123456');
    expect(recovered.isValid).toBe(true);

    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    const rateLimited = await testExtraProviderKey(EXTRA_LLM_PROVIDERS.NVIDIA, 'nvapi-valid-key-123456');
    expect(rateLimited.isValid).toBe(true);

    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const ok = await testExtraProviderKey(EXTRA_LLM_PROVIDERS.NVIDIA, 'nvapi-valid-key-123456');
    expect(ok.isValid).toBe(true);
  });
});

describe('NVIDIA API key encryption & error handling', () => {
  it('encrypts and decrypts NVIDIA keys via AES-256-GCM with unique IVs and redacts secrets', () => {
    const rawKey = 'nvapi-example-test-key-0123456789abcdef';
    const secret = 'test-secret-key-with-sufficient-entropy-1234567890';
    const enc1 = encryptApiKey(rawKey, secret);
    const enc2 = encryptApiKey(rawKey, secret);

    expect(enc1.encryptedKey).not.toBe(rawKey);
    expect(enc1.encryptedKey).not.toBe(enc2.encryptedKey);
    expect(decryptApiKey(enc1, secret)).toBe(rawKey);
    expect(() => decryptApiKey(enc1, 'wrong-secret-with-sufficient-entropy-123456')).toThrow();
    expect(redactSecrets(`Authorization: Bearer ${rawKey} failed`)).toBe(
      'Authorization: [REDACTED] failed'
    );
  });

  it('maps 401, 403, 404, 429, context overflow, 5xx, and timeouts to safe user messages', () => {
    const makeApiErr = (statusCode: number, message: string, responseBody = '') =>
      new APICallError({
        message,
        url: 'https://integrate.api.nvidia.com/v1/chat/completions',
        requestBodyValues: {},
        statusCode,
        responseHeaders: {},
        responseBody,
        isRetryable: statusCode === 429 || statusCode >= 500,
      });

    expect(toClientErrorMessage(makeApiErr(401, 'Unauthorized'))).toMatch(/rejected the API key/i);
    expect(toClientErrorMessage(makeApiErr(403, 'Forbidden'))).toMatch(/does not have access/i);
    expect(toClientErrorMessage(makeApiErr(404, 'Not Found'))).toMatch(/unavailable or not found/i);
    expect(toClientErrorMessage(makeApiErr(429, 'Too Many Requests'))).toMatch(/rate limiting/i);
    expect(
      toClientErrorMessage(makeApiErr(400, 'maximum context length exceeded'))
    ).toMatch(/context window/i);
    expect(
      toClientErrorMessage(
        makeApiErr(400, 'Bad Request', '{"detail":"DEGRADED function cannot be invoked"}')
      )
    ).toMatch(/degraded or unavailable/i);
    expect(toClientErrorMessage(makeApiErr(503, 'Service Unavailable'))).toMatch(/having trouble/i);

    const timeout = new Error('The operation timed out');
    timeout.name = 'TimeoutError';
    expect(toClientErrorMessage(timeout)).toMatch(/timed out/i);
  });
});
