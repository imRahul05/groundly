import { Router, type Request, type Response } from 'express';
import { and, eq } from 'drizzle-orm';
import {
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  keyProviderSchema,
  testKeySchema,
  upsertKeySchema,
  type KeyStatusItem,
  type LlmProvider,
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
  resolveProviderKey,
  upsertUserApiKey,
} from '../services/vault.js';
import { testProviderCredential } from '../services/providers.js';
import { getDemoTokensPerAnswer } from '../services/demo-quota.js';

export const keysRouter = Router();

keysRouter.use(requireAuth);

const ALL_PROVIDERS = [
  KEY_PROVIDERS.GOOGLE,
  KEY_PROVIDERS.OPENAI,
  KEY_PROVIDERS.ANTHROPIC,
  KEY_PROVIDERS.LLAMAPARSE,
  KEY_PROVIDERS.DEEPGRAM,
] as const;

keysRouter.get('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  const {
    storedKeys,
    activeEmbeddingProvider,
    demoTokensUsed,
    demoLlamaparseCreditsUsed,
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
      };
    });

  const storedMap = new Map(storedKeys.map((row) => [row.provider, row]));

  const keys: KeyStatusItem[] = ALL_PROVIDERS.map((provider) => {
    const entry = storedMap.get(provider);
    return {
      provider,
      hasUserKey: Boolean(entry),
      hasServerDemoKey: Boolean(getDemoKeyForProvider(provider)),
      // Never return any characters of an API key back over HTTP.
      keyHint: entry ? '••••••••' : null,
      updatedAt: entry?.updatedAt.toISOString() ?? null,
    };
  });

  const tokensPerAnswer = await getDemoTokensPerAnswer(authReq.user.userId);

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
