import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import {
  isLocalDockerSandboxEnabled,
  isNeonAuthEnabled,
} from '../config/env.js';
import {
  NEON_MANAGED_PASSWORD_MARKER,
  verifySessionToken,
  type SessionPayload,
} from '../services/auth.js';
import { loadPriorDemoUsage } from '../services/demo-quota.js';
import {
  extractSessionOverrides,
  type SessionKeyOverrides,
} from '../services/vault.js';
import { trackGroundlyUserActivity } from '../services/usage-stats.js';

export interface AuthenticatedRequest extends Request {
  user: SessionPayload;
  sessionKeys: SessionKeyOverrides;
}

/**
 * Raised when a Google sign-in's email already belongs to a legacy
 * email/password row. Linking it automatically would let whoever created
 * that row read the Google user's documents, so it is refused instead.
 */
export class AccountLinkConflictError extends Error {
  readonly status = 409;
  constructor() {
    super(
      'This email is tied to an older Groundly account that cannot be linked automatically. Please contact the app owner.'
    );
    this.name = 'AccountLinkConflictError';
  }
}

// Per-instance cache: Neon Auth subject id -> canonical public.users.id
const syncedNeonUserMap = new Map<string, string>();
const MAX_CACHED_USERS = 5_000;

function rememberCanonicalId(subject: string, canonicalId: string): void {
  if (syncedNeonUserMap.size >= MAX_CACHED_USERS) {
    const oldest = syncedNeonUserMap.keys().next().value;
    if (oldest !== undefined) {
      syncedNeonUserMap.delete(oldest);
    }
  }
  syncedNeonUserMap.set(subject, canonicalId);
}

export function forgetSyncedUser(canonicalId: string): void {
  for (const [subject, id] of syncedNeonUserMap) {
    if (id === canonicalId) {
      syncedNeonUserMap.delete(subject);
    }
  }
}

/**
 * Mirrors a Google (Neon Auth) user into `public.users` so foreign keys,
 * ON DELETE CASCADE and RLS policies have a row to hang off.
 *
 * Accounts are keyed by the Neon Auth subject id. "Continue with Google"
 * creates the row on first sign-in and reuses it afterwards. An existing row
 * with the same email is only reused when it was itself created by a Google
 * sign-in; legacy email/password rows are never linked by email alone.
 */
async function ensureNeonUserRecord(session: SessionPayload): Promise<string> {
  const cachedId = syncedNeonUserMap.get(session.userId);
  if (cachedId) {
    return cachedId;
  }

  const [bySubject] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  if (bySubject) {
    if (bySubject.name !== session.name) {
      await db
        .update(users)
        .set({ name: session.name })
        .where(eq(users.id, bySubject.id));
    }
    rememberCanonicalId(session.userId, bySubject.id);
    return bySubject.id;
  }

  const [byEmail] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, session.email))
    .limit(1);

  if (byEmail) {
    if (byEmail.passwordHash !== NEON_MANAGED_PASSWORD_MARKER) {
      throw new AccountLinkConflictError();
    }
    // Same verified Google email, created by an earlier Google sign-in
    // (for example after the Neon Auth project was recreated).
    await db
      .update(users)
      .set({ name: session.name })
      .where(eq(users.id, byEmail.id));
    rememberCanonicalId(session.userId, byEmail.id);
    return byEmail.id;
  }

  const priorUsage = await loadPriorDemoUsage(session.email);
  await db
    .insert(users)
    .values({
      id: session.userId,
      email: session.email,
      name: session.name,
      passwordHash: NEON_MANAGED_PASSWORD_MARKER,
      ...priorUsage,
    })
    .onConflictDoUpdate({
      target: users.id,
      set: { name: session.name },
    });

  rememberCanonicalId(session.userId, session.userId);
  return session.userId;
}

const LOCAL_SANDBOX_USER: SessionPayload = {
  userId: '00000000-0000-4000-8000-000000000001',
  email: 'evaluator@groundly.local',
  name: 'Local Evaluator',
};

const LOCAL_SANDBOX_PASSWORD_MARKER = 'local-docker-sandbox';

async function ensureLocalSandboxUserRecord(
  session: SessionPayload
): Promise<void> {
  await db
    .insert(users)
    .values({
      id: session.userId,
      email: session.email,
      name: session.name,
      passwordHash: LOCAL_SANDBOX_PASSWORD_MARKER,
    })
    .onConflictDoNothing({ target: users.id });
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (isLocalDockerSandboxEnabled() && !isNeonAuthEnabled()) {
    try {
      await ensureLocalSandboxUserRecord(LOCAL_SANDBOX_USER);
      const authReq = req as AuthenticatedRequest;
      authReq.user = LOCAL_SANDBOX_USER;
      authReq.sessionKeys = extractSessionOverrides(req.headers);
      next();
    } catch (err) {
      next(err);
    }
    return;
  }

  if (!isNeonAuthEnabled()) {
    res.status(503).json({
      error: 'Sign-in is not configured. Set NEON_AUTH_BASE_URL on the API.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  const token =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const session = await verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  let canonicalUserId: string;
  try {
    canonicalUserId = await ensureNeonUserRecord(session);
  } catch (err) {
    if (err instanceof AccountLinkConflictError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    next(err);
    return;
  }

  const authReq = req as AuthenticatedRequest;
  authReq.user = {
    ...session,
    userId: canonicalUserId,
  };
  authReq.sessionKeys = extractSessionOverrides(req.headers);
  trackGroundlyUserActivity(canonicalUserId);
  next();
}
