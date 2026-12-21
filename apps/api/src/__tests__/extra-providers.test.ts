import { describe, expect, it, vi } from 'vitest';
import {
  EXTRA_PROVIDER_IDS,
  LLM_PROVIDERS,
  PROVIDER_GROUPS,
  PROVIDER_PRESETS,
  REASONING_EFFORTS,
  getModelById,
  isFreeTierModel,
  isKnownModelId,
  parseProviderModelId,
  toProviderModelId,
} from '@groundly/shared';

const resolveProviderKey = vi.hoisted(() => vi.fn());
vi.mock('../services/vault.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/vault.js')>()),
  resolveProviderKey,
}));
const { getFastRouterModelId, getHelperReasoning, resolveLanguageModel } = await import(
  '../services/providers.js'
);
const { extractSessionOverrides } = await import('../services/vault.js');

describe('provider model ids', () => {
  it('splits at the first colon and keeps the rest of the model id', () => {
    expect(parseProviderModelId('openrouter:nvidia/nemotron-3-super-120b-a12b:free')).toEqual({
      provider: LLM_PROVIDERS.OPENROUTER,
      model: 'nvidia/nemotron-3-super-120b-a12b:free',
    });
    expect(parseProviderModelId('deepseek:deepseek-v4-flash')).toEqual({
      provider: LLM_PROVIDERS.DEEPSEEK,
      model: 'deepseek-v4-flash',
    });
  });

  it('rejects unknown providers, empty models and odd characters', () => {
    expect(parseProviderModelId('gemini-4-hydrogen')).toBeNull();
    expect(parseProviderModelId('nobody:model')).toBeNull();
    expect(parseProviderModelId('nvidia:')).toBeNull();
    expect(parseProviderModelId('nvidia:model with spaces')).toBeNull();
    expect(parseProviderModelId(`nvidia:${'x'.repeat(201)}`)).toBeNull();
    expect(isKnownModelId('nobody:model')).toBe(false);
    expect(isKnownModelId('qwen:qwen-plus')).toBe(true);
  });

  it('builds an option for featured and unlisted models', () => {
    const featured = getModelById('nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b');
    expect(featured.label).toBe('Nemotron 3.5 Super VL');
    expect(featured.provider).toBe(LLM_PROVIDERS.NVIDIA);
    expect(featured.contextWindow).toBe(1_000_000);

    const unlisted = getModelById('together:meta-llama/Llama-4-Maverick');
    expect(unlisted.id).toBe('together:meta-llama/Llama-4-Maverick');
    expect(unlisted.label).toBe('Llama-4-Maverick');
    expect(unlisted.supportsReasoning).toBe(false);
  });

  it('lists every extra provider after the built-in ones', () => {
    expect(PROVIDER_GROUPS.slice(3).map((g) => g.provider)).toEqual([...EXTRA_PROVIDER_IDS]);
  });

  it('treats only the listed Nemotron models and OpenRouter ":free" models as free', () => {
    expect(isFreeTierModel('nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b')).toBe(true);
    expect(isFreeTierModel('nvidia:nvidia/nemotron-3-ultra-550b-a55b')).toBe(false);
    expect(isFreeTierModel('openrouter:qwen/qwen3-coder:free')).toBe(true);
    expect(isFreeTierModel('openrouter:qwen/qwen3-coder')).toBe(false);
    expect(isFreeTierModel('together:some/model:free')).toBe(false);
  });
});

describe('resolving extra provider models', () => {
  it('runs any model on a personal key, and only free ones on the shared key', async () => {
    resolveProviderKey.mockResolvedValue({ apiKey: 'own', source: 'vault' });
    const own = await resolveLanguageModel(
      'user',
      'deepseek:deepseek-v4-pro',
      REASONING_EFFORTS.HIGH
    );
    expect(own.keySource).toBe('vault');
    expect(own.reasoning).toBe(REASONING_EFFORTS.HIGH);
    expect(own.requestReasoning).toBeUndefined();
    expect(own.maxOutputTokens).toBe(PROVIDER_PRESETS.deepseek.maxOutputTokens);

    resolveProviderKey.mockResolvedValue({ apiKey: 'shared', source: 'demo' });
    await expect(
      resolveLanguageModel('user', 'nvidia:nvidia/nemotron-3-ultra-550b-a55b', REASONING_EFFORTS.LOW)
    ).rejects.toThrow(/needs your own API key/);
    const free = await resolveLanguageModel(
      'user',
      'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',
      REASONING_EFFORTS.LOW
    );
    expect(free.keySource).toBe('demo');
    // NVIDIA's host gets its own default reasoning, never a reasoning_effort.
    expect(free.requestReasoning).toBe('provider-default');
  });

  it('names the provider when no key is set', async () => {
    resolveProviderKey.mockResolvedValue(null);
    await expect(
      resolveLanguageModel('user', 'moonshot:kimi-k3', REASONING_EFFORTS.LOW)
    ).rejects.toThrow(/Moonshot Kimi/);
  });

  it('uses the preset helper model, or none', () => {
    expect(getFastRouterModelId(LLM_PROVIDERS.NVIDIA)).toBe(
      toProviderModelId(LLM_PROVIDERS.NVIDIA, 'nvidia/nemotron-3.5-lightning-30b-a3b')
    );
    expect(getFastRouterModelId(LLM_PROVIDERS.OPENROUTER)).toBeNull();
    expect(getHelperReasoning(LLM_PROVIDERS.NVIDIA)).toBe('provider-default');
    expect(getHelperReasoning(LLM_PROVIDERS.DEEPSEEK)).toBe(REASONING_EFFORTS.OFF);
  });
});

describe('tab-only keys for extra providers', () => {
  it('reads one x-byok header per provider and ignores the self-hosted one', () => {
    const overrides = extractSessionOverrides({
      'x-byok-nvidia': 'nvapi-1234567890',
      'x-byok-deepseek': ' sk-abcdef123 ',
      'x-byok-selfhosted': 'should-be-ignored',
    });
    expect(overrides).toEqual({
      nvidia: 'nvapi-1234567890',
      deepseek: 'sk-abcdef123',
    });
  });
});
