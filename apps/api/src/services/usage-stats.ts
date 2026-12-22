import { createHash } from 'node:crypto';
import { runInBackground } from '../lib/background.js';

interface RedisConfig {
  url: string;
  token: string;
}

const DAY_KEY_TTL_SECONDS = 90 * 24 * 60 * 60;
const ACTIVE_WINDOW_MS = 15 * 60 * 1000;
const USER_HEARTBEAT_THROTTLE_MS = 60_000;
const MAX_THROTTLE_ENTRIES = 5_000;

const lastSeenByUser = new Map<string, number>();

function getRedisConfig(): RedisConfig | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL?.trim() ??
    process.env.KV_REST_API_URL?.trim();
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ??
    process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function anonymizeUserId(userId: string): string {
  return createHash('sha256').update(userId).digest('hex').slice(0, 16);
}

function sanitizeModelLabel(modelId: string | undefined): string {
  const clean = (modelId ?? 'default').trim().slice(0, 48);
  return clean.length > 0 ? clean : 'default';
}

async function runRedisPipeline(
  config: RedisConfig,
  commands: (string | number)[][],
): Promise<void> {
  const response = await fetch(`${config.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
  });
  if (!response.ok) {
    throw new Error(`Upstash pipeline returned ${response.status}`);
  }
}

function shouldRecordHeartbeat(anonId: string, now: number): boolean {
  const prev = lastSeenByUser.get(anonId);
  if (prev !== undefined && now - prev < USER_HEARTBEAT_THROTTLE_MS) {
    return false;
  }
  if (lastSeenByUser.size >= MAX_THROTTLE_ENTRIES) {
    const oldest = lastSeenByUser.keys().next().value;
    if (oldest !== undefined) {
      lastSeenByUser.delete(oldest);
    }
  }
  lastSeenByUser.set(anonId, now);
  return true;
}

export function trackGroundlyUserActivity(userId: string): void {
  const config = getRedisConfig();
  if (!config || !userId) return;

  const now = Date.now();
  const anonId = anonymizeUserId(userId);
  if (!shouldRecordHeartbeat(anonId, now)) return;

  const today = getTodayDateKey();
  const cutoff = now - ACTIVE_WINDOW_MS;

  runInBackground(
    runRedisPipeline(config, [
      ['ZADD', 'rhl:groundly:active', now, anonId],
      ['ZREMRANGEBYSCORE', 'rhl:groundly:active', '-inf', cutoff],
      ['PFADD', 'rhl:groundly:users:total', anonId],
      ['PFADD', `rhl:groundly:day:${today}:users`, anonId],
      ['EXPIRE', `rhl:groundly:day:${today}:users`, DAY_KEY_TTL_SECONDS],
    ]),
    'usage-stats',
  );
}

export function trackGroundlyChatTurn(
  userId: string,
  modelId?: string,
): void {
  const config = getRedisConfig();
  if (!config || !userId) return;

  const now = Date.now();
  const today = getTodayDateKey();
  const anonId = anonymizeUserId(userId);
  const cutoff = now - ACTIVE_WINDOW_MS;
  const model = sanitizeModelLabel(modelId);

  runInBackground(
    runRedisPipeline(config, [
      ['ZADD', 'rhl:groundly:active', now, anonId],
      ['ZREMRANGEBYSCORE', 'rhl:groundly:active', '-inf', cutoff],
      ['PFADD', 'rhl:groundly:users:total', anonId],
      ['PFADD', `rhl:groundly:day:${today}:users`, anonId],
      ['EXPIRE', `rhl:groundly:day:${today}:users`, DAY_KEY_TTL_SECONDS],
      ['INCR', 'rhl:groundly:total:chats'],
      ['INCR', `rhl:groundly:day:${today}:chats`],
      ['EXPIRE', `rhl:groundly:day:${today}:chats`, DAY_KEY_TTL_SECONDS],
      ['HINCRBY', 'rhl:groundly:models', model, 1],
    ]),
    'usage-stats',
  );
}

export function trackGroundlyDocumentUpload(userId: string): void {
  const config = getRedisConfig();
  if (!config || !userId) return;

  const today = getTodayDateKey();

  runInBackground(
    runRedisPipeline(config, [
      ['INCR', 'rhl:groundly:total:uploads'],
      ['INCR', `rhl:groundly:day:${today}:uploads`],
      ['EXPIRE', `rhl:groundly:day:${today}:uploads`, DAY_KEY_TTL_SECONDS],
    ]),
    'usage-stats',
  );
}
