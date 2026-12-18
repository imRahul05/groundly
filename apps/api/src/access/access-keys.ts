import crypto from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { accessKeys } from '../db/schema.js';
import { runInBackground } from '../lib/background.js';
import { UserFacingError } from '../lib/errors.js';
import { normalizeScopes, type AccessScope, type Caller } from './caller.js';

/** Every Groundly access key starts with this, so leaks are easy to spot. */
export const ACCESS_KEY_PREFIX = 'gly_';
const SECRET_BYTES = 32;
const SHOWN_PREFIX_LENGTH = ACCESS_KEY_PREFIX.length + 6;
export const MAX_ACCESS_KEYS_PER_USER = 20;
/** last_used_at is written at most this often per key. */
const LAST_USED_WRITE_INTERVAL_MS = 60_000;

export interface AccessKeySummary {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: AccessScope[];
  documentIds: string[] | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export function generateAccessKey(): string {
  return `${ACCESS_KEY_PREFIX}${crypto.randomBytes(SECRET_BYTES).toString('base64url')}`;
}

export function hashAccessKey(key: string): string {
  return crypto.createHash('sha256').update(key, 'utf8').digest('hex');
}

/** A cheap shape check, so random bearer tokens never reach the database. */
export function looksLikeAccessKey(token: string): boolean {
  return /^gly_[A-Za-z0-9_-]{43}$/.test(token);
}

function toSummary(row: typeof accessKeys.$inferSelect): AccessKeySummary {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: [...normalizeScopes(row.scopes)],
    documentIds: row.documentIds ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listAccessKeys(userId: string): Promise<AccessKeySummary[]> {
  const rows = await db
    .select()
    .from(accessKeys)
    .where(and(eq(accessKeys.userId, userId), isNull(accessKeys.revokedAt)))
    .orderBy(desc(accessKeys.createdAt));
  return rows.map(toSummary);
}

/** Creates a key and returns it once; only its hash is kept. */
export async function createAccessKey(params: {
  userId: string;
  name: string;
  scopes: AccessScope[];
  documentIds: string[] | null;
}): Promise<{ key: string; summary: AccessKeySummary }> {
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(accessKeys)
    .where(and(eq(accessKeys.userId, params.userId), isNull(accessKeys.revokedAt)));
  if ((count?.n ?? 0) >= MAX_ACCESS_KEYS_PER_USER) {
    throw new UserFacingError(
      `You can have up to ${MAX_ACCESS_KEYS_PER_USER} access keys. Revoke one you no longer use first.`
    );
  }

  const key = generateAccessKey();
  const [row] = await db
    .insert(accessKeys)
    .values({
      userId: params.userId,
      name: params.name,
      keyPrefix: key.slice(0, SHOWN_PREFIX_LENGTH),
      keyHash: hashAccessKey(key),
      scopes: [...new Set(params.scopes)],
      documentIds: params.documentIds,
    })
    .returning();
  if (!row) {
    throw new Error('Access key insert returned no row');
  }
  return { key, summary: toSummary(row) };
}

/** Revokes one of the user's keys. Returns false when there was none. */
export async function revokeAccessKey(userId: string, keyId: string): Promise<boolean> {
  const rows = await db
    .update(accessKeys)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(accessKeys.id, keyId), eq(accessKeys.userId, userId), isNull(accessKeys.revokedAt))
    )
    .returning({ id: accessKeys.id });
  return rows.length > 0;
}

/** Finds the live key behind a bearer token, or null. */
export async function verifyAccessKey(
  token: string,
  via: Caller['via']
): Promise<Caller | null> {
  if (!looksLikeAccessKey(token)) {
    return null;
  }
  const [row] = await db
    .select()
    .from(accessKeys)
    .where(and(eq(accessKeys.keyHash, hashAccessKey(token)), isNull(accessKeys.revokedAt)))
    .limit(1);
  if (!row) {
    return null;
  }

  const now = Date.now();
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_WRITE_INTERVAL_MS) {
    runInBackground(
      db.update(accessKeys).set({ lastUsedAt: new Date(now) }).where(eq(accessKeys.id, row.id)),
      'access-key-last-used'
    );
  }

  return {
    userId: row.userId,
    via,
    keyId: row.id,
    clientId: null,
    scopes: normalizeScopes(row.scopes),
    documentIds: row.documentIds ?? null,
  };
}
