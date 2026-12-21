import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { KEY_PROVIDERS, type KeyProvider } from '@groundly/shared';
import { env } from '../config/env.js';
import { withTenantDb, type TenantDb } from '../db/client.js';
import { userApiKeys } from '../db/schema.js';

export interface EncryptedSecret {
  encryptedKey: string;
  iv: string;
  authTag: string;
  keyHint: string;
}

/** Keys sent by the browser for this request only, one per provider. */
export type SessionKeyOverrides = Partial<Record<KeyProvider, string>>;

export interface ResolvedKey {
  apiKey: string;
  /**
   * `server` is the operator's self-hosted model server: it is not a shared
   * free allowance, so no free-tier limits apply to it.
   */
  source: 'session' | 'vault' | 'demo' | 'server';
}

/** Header that carries a tab-only key, such as `x-byok-deepseek`. */
export function sessionKeyHeaderName(provider: KeyProvider): string {
  return `x-byok-${provider}`;
}

/** The operator's self-hosted server runs for every user; no key is stored for it. */
export function isServerManagedProvider(provider: KeyProvider): boolean {
  return provider === KEY_PROVIDERS.SELF_HOSTED;
}

export function isSelfHostedConfigured(): boolean {
  return env.SELF_HOSTED_LLM_BASE_URL.length > 0;
}

/** The self-hosted server's key, or a placeholder for servers that need none. */
const NO_KEY_PLACEHOLDER = 'not-needed';

function deriveEncryptionKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 8) {
    return '••••';
  }
  const prefix = trimmed.slice(0, 4);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function encryptApiKey(
  rawKey: string,
  secret: string = env.KEY_ENCRYPTION_SECRET
): EncryptedSecret {
  const key = deriveEncryptionKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(rawKey.trim(), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedKey: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyHint: maskApiKey(rawKey),
  };
}

export function decryptApiKey(
  payload: Pick<EncryptedSecret, 'encryptedKey' | 'iv' | 'authTag'>,
  secret: string = env.KEY_ENCRYPTION_SECRET
): string {
  const key = deriveEncryptionKey(secret);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.encryptedKey, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function getDemoKeyForProvider(provider: KeyProvider): string | null {
  switch (provider) {
    case KEY_PROVIDERS.GOOGLE:
      return env.DEMO_GOOGLE_API_KEY || null;
    case KEY_PROVIDERS.OPENAI:
      return env.DEMO_OPENAI_API_KEY || null;
    case KEY_PROVIDERS.ANTHROPIC:
      return env.DEMO_ANTHROPIC_API_KEY || null;
    case KEY_PROVIDERS.LLAMAPARSE:
      return env.DEMO_LLAMA_CLOUD_API_KEY || null;
    case KEY_PROVIDERS.DEEPGRAM:
      return env.DEMO_DEEPGRAM_API_KEY || null;
    case KEY_PROVIDERS.NVIDIA:
      return env.DEMO_NVIDIA_API_KEY || env.NVIDIA_API_KEY || env.NVIDIA_KEY || null;
    case KEY_PROVIDERS.OPENROUTER:
      return env.DEMO_OPENROUTER_API_KEY || null;
    default:
      return null;
  }
}

export function extractSessionOverrides(
  headers: Record<string, string | string[] | undefined>
): SessionKeyOverrides {
  const readHeader = (name: string): string | undefined => {
    const value = headers[name];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
    return undefined;
  };

  const overrides: SessionKeyOverrides = {};
  for (const provider of Object.values(KEY_PROVIDERS)) {
    if (isServerManagedProvider(provider)) {
      continue;
    }
    const value = readHeader(sessionKeyHeaderName(provider));
    if (value) {
      overrides[provider] = value;
    }
  }
  return overrides;
}

type StoredKey = Pick<EncryptedSecret, 'encryptedKey' | 'iv' | 'authTag'>;

/**
 * A user's stored keys, read once for a whole request. Keys stay encrypted
 * here and are decrypted only when a call resolves one.
 */
export interface VaultSnapshot {
  readonly userId: string;
  readonly keys: ReadonlyMap<string, StoredKey>;
}

/** Reads every stored key of the user in the caller's transaction. */
export async function loadVaultSnapshot(
  tx: TenantDb,
  userId: string
): Promise<VaultSnapshot> {
  const rows = await tx
    .select({
      provider: userApiKeys.provider,
      encryptedKey: userApiKeys.encryptedKey,
      iv: userApiKeys.iv,
      authTag: userApiKeys.authTag,
    })
    .from(userApiKeys)
    .where(eq(userApiKeys.userId, userId));
  return {
    userId,
    keys: new Map(rows.map(({ provider, ...key }) => [provider, key])),
  };
}

const requestVault = new AsyncLocalStorage<VaultSnapshot>();

/**
 * Runs `operation` with `snapshot` standing in for the user's stored keys.
 * A chat turn resolves keys for the answer model, the helper model and every
 * embedding call; inside this scope they all come from the one read made
 * when the turn started, instead of a transaction each. A key saved or
 * deleted meanwhile applies from the next request. Calls for any other user
 * still read the database.
 */
export function withVaultSnapshot<T>(
  snapshot: VaultSnapshot,
  operation: () => Promise<T>
): Promise<T> {
  return requestVault.run(snapshot, operation);
}

async function readStoredKey(
  userId: string,
  provider: KeyProvider
): Promise<StoredKey | null> {
  const snapshot = requestVault.getStore();
  if (snapshot && snapshot.userId === userId) {
    return snapshot.keys.get(provider) ?? null;
  }
  return withTenantDb(userId, async (tx) => {
    const rows = await tx
      .select({
        encryptedKey: userApiKeys.encryptedKey,
        iv: userApiKeys.iv,
        authTag: userApiKeys.authTag,
      })
      .from(userApiKeys)
      .where(
        and(eq(userApiKeys.userId, userId), eq(userApiKeys.provider, provider))
      )
      .limit(1);
    return rows[0] ?? null;
  });
}

export async function resolveProviderKey(
  userId: string,
  provider: KeyProvider,
  sessionOverrides?: SessionKeyOverrides
): Promise<ResolvedKey | null> {
  if (isServerManagedProvider(provider)) {
    return isSelfHostedConfigured()
      ? {
          apiKey: env.SELF_HOSTED_LLM_API_KEY || NO_KEY_PLACEHOLDER,
          source: 'server',
        }
      : null;
  }

  const sessionKey = sessionOverrides?.[provider];
  if (sessionKey) {
    return { apiKey: sessionKey, source: 'session' };
  }

  const stored = await readStoredKey(userId, provider);
  if (stored) {
    return { apiKey: decryptApiKey(stored), source: 'vault' };
  }

  const demoKey = getDemoKeyForProvider(provider);
  if (demoKey) {
    return { apiKey: demoKey, source: 'demo' };
  }

  return null;
}

export async function upsertUserApiKey(
  userId: string,
  provider: KeyProvider,
  rawKey: string
): Promise<{ keyHint: string; updatedAt: string }> {
  const encrypted = encryptApiKey(rawKey);
  const now = new Date();

  await withTenantDb(userId, async (tx) => {
    await tx
      .insert(userApiKeys)
      .values({
        userId,
        provider,
        encryptedKey: encrypted.encryptedKey,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        keyHint: encrypted.keyHint,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [userApiKeys.userId, userApiKeys.provider],
        set: {
          encryptedKey: encrypted.encryptedKey,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          keyHint: encrypted.keyHint,
          updatedAt: now,
        },
      });
  });

  return { keyHint: encrypted.keyHint, updatedAt: now.toISOString() };
}

export async function deleteUserApiKey(
  userId: string,
  provider: KeyProvider
): Promise<boolean> {
  return withTenantDb(userId, async (tx) => {
    const deleted = await tx
      .delete(userApiKeys)
      .where(
        and(eq(userApiKeys.userId, userId), eq(userApiKeys.provider, provider))
      )
      .returning({ id: userApiKeys.id });
    return deleted.length > 0;
  });
}
