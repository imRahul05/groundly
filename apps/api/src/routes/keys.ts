import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { and, eq } from 'drizzle-orm';
import {
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  isExtraProvider,
  keyProviderSchema,
  testKeySchema,
  upsertKeySchema,
  type KeyStatusItem,
  type LlmProvider,
  type ProviderModelList,
} from '@groundly/shared';
import { env } from '../config/env.js';
import { withTenantDb } from '../db/client.js';
import { documentVersions, userApiKeys, users } from '../db/schema.js';
import {
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import {
  deleteUserApiKey,
  getDemoKeyForProvider,
  isSelfHostedConfigured,
  isServerManagedProvider,
  resolveProviderKey,
  upsertUserApiKey,
} from '../services/vault.js';
import { listProviderModels } from '../services/extra-providers.js';
import { testProviderCredential } from '../services/providers.js';
import { loadDemoTokensPerAnswer } from '../services/demo-quota.js';

export const keysRouter = Router();

keysRouter.use(requireAuth);

const ALL_PROVIDERS = Object.values(KEY_PROVIDERS);

keysRouter.get('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  const {
    storedKeys,
    activeEmbeddingProvider,
    demoTokensUsed,
    demoLlamaparseCreditsUsed,
    tokensPerAnswer,
  } = await withTenantDb(authReq.user.userId, async (tx) => {
      const rows = await tx
        .select({
          provider: userApiKeys.provider,
          keyHint: userApiKeys.keyHint,
          updatedAt: userApiKeys.updatedAt,
        })
        .from(userApiKeys)
        .where(eq(userApiKeys.userId, authReq.user.userId));

      const activeVersion = await tx
        .select({ embeddingProvider: documentVersions.embeddingProvider })
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.userId, authReq.user.userId),
            eq(documentVersions.isActive, true)
          )
        )
        .limit(1);

      const [userRow] = await tx
        .select({
          demoTokensUsed: users.demoTokensUsed,
          demoLlamaparseCreditsUsed: users.demoLlamaparseCreditsUsed,
        })
        .from(users)
        .where(eq(users.id, authReq.user.userId))
        .limit(1);

      const embProvider = activeVersion[0]?.embeddingProvider;
      const validEmb: LlmProvider | null =
        embProvider === LLM_PROVIDERS.GOOGLE || embProvider === LLM_PROVIDERS.OPENAI
          ? embProvider
          : null;

      return {
        storedKeys: rows,
        activeEmbeddingProvider: validEmb,
        demoTokensUsed: userRow?.demoTokensUsed ?? 0,
        demoLlamaparseCreditsUsed: userRow?.demoLlamaparseCreditsUsed ?? 0,
        tokensPerAnswer: await loadDemoTokensPerAnswer(tx, authReq.user.userId),
      };
    });

  const storedMap = new Map(storedKeys.map((row) => [row.provider, row]));

  const keys: KeyStatusItem[] = ALL_PROVIDERS.map((provider) => {
    const entry = storedMap.get(provider);
    if (isServerManagedProvider(provider)) {
      return {
        provider,
        hasUserKey: false,
        hasServerDemoKey: false,
        isServerProvided: isSelfHostedConfigured(),
        keyHint: null,
        updatedAt: null,
      };
    }
    return {
      provider,
      hasUserKey: Boolean(entry),
      hasServerDemoKey: Boolean(getDemoKeyForProvider(provider)),
      // Never return any characters of an API key back over HTTP.
      keyHint: entry ? '••••••••' : null,
      updatedAt: entry?.updatedAt.toISOString() ?? null,
    };
  });

  res.json({
    keys,
    activeEmbeddingProvider,
    demoTokenQuota: {
      used: demoTokensUsed,
      limit: env.DEMO_MAX_TOKENS_PER_USER,
      // Only from the user's own answers, so it is never a guess.
      ...(tokensPerAnswer === null ? {} : { tokensPerAnswer }),
    },
    demoLlamaParseQuota: {
      used: demoLlamaparseCreditsUsed,
      limit: env.DEMO_LLAMAPARSE_MAX_CREDITS_PER_USER,
      creditsPerPage: env.LLAMAPARSE_CREDITS_PER_PAGE,
    },
  });
});

keysRouter.put('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsed = upsertKeySchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid API key payload',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  if (isServerManagedProvider(parsed.data.provider)) {
    res.status(400).json({
      error: 'The self-hosted model server is set up by whoever runs Groundly, not with a key here.',
    });
    return;
  }

  const saved = await upsertUserApiKey(
    authReq.user.userId,
    parsed.data.provider,
    parsed.data.apiKey
  );

  res.json({
    provider: parsed.data.provider,
    keyHint: '••••••••',
    updatedAt: saved.updatedAt,
  });
});

keysRouter.delete('/:provider', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsedProvider = keyProviderSchema.safeParse(req.params.provider);

  if (!parsedProvider.success) {
    res.status(400).json({ error: 'Invalid provider name' });
    return;
  }

  const deleted = await deleteUserApiKey(
    authReq.user.userId,
    parsedProvider.data
  );

  res.json({
    provider: parsedProvider.data,
    deleted,
  });
});

keysRouter.post('/test', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsed = testKeySchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid test key payload' });
    return;
  }

  let keyToTest = parsed.data.apiKey;
  if (!keyToTest) {
    const resolved = await resolveProviderKey(
      authReq.user.userId,
      parsed.data.provider,
      authReq.sessionKeys
    );
    if (resolved?.source === 'demo') {
      res.json({
        isValid: false,
        provider: parsed.data.provider,
        message:
          'Built-in workspace default is managed server-side. Enter your own key to test a custom credential.',
      });
      return;
    }
    keyToTest = resolved?.apiKey;
  }

  if (!keyToTest) {
    res.json({
      isValid: false,
      provider: parsed.data.provider,
      message: 'No key found for this provider.',
    });
    return;
  }

  const result = await testProviderCredential(parsed.data.provider, keyToTest);
  res.json({
    isValid: result.isValid,
    provider: parsed.data.provider,
    message: result.message,
  });
});

const MODEL_LIST_TTL_MS = 10 * 60 * 1000;
const MODEL_LIST_CACHE_SIZE = 200;
const modelListCache = new Map<string, { list: ProviderModelList; expiresAt: number }>();

/** Cache entries are keyed by a hash of the key, never the key itself. */
function modelListCacheKey(provider: string, apiKey: string | null): string {
  return crypto
    .createHash('sha256')
    .update(`${provider}\n${apiKey ?? ''}`)
    .digest('hex');
}

/**
 * The provider's live model list, read with the key this user would chat
 * with, so the picker can offer every model the provider serves.
 */
keysRouter.get('/:provider/models', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsedProvider = keyProviderSchema.safeParse(req.params.provider);
  if (!parsedProvider.success || !isExtraProvider(parsedProvider.data)) {
    res.status(400).json({ error: 'This provider has no model list.' });
    return;
  }
  const provider = parsedProvider.data;

  const resolved = await resolveProviderKey(
    authReq.user.userId,
    provider,
    authReq.sessionKeys
  );
  if (!resolved) {
    const empty: ProviderModelList = {
      provider,
      models: [],
      error: 'Add a key for this provider to see its models.',
    };
    res.json(empty);
    return;
  }

  const cacheKey = modelListCacheKey(provider, resolved.apiKey);
  const cached = modelListCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json(cached.list);
    return;
  }

  const list = await listProviderModels(provider, resolved.apiKey);
  if (list.error === null) {
    if (modelListCache.size >= MODEL_LIST_CACHE_SIZE) {
      const oldest = modelListCache.keys().next().value;
      if (oldest !== undefined) modelListCache.delete(oldest);
    }
    modelListCache.set(cacheKey, { list, expiresAt: Date.now() + MODEL_LIST_TTL_MS });
  }
  res.json(list);
});
