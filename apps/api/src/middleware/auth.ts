import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import {
  AUTH_COOKIE_NAME,
  verifySessionToken,
  type SessionPayload,
} from '../services/auth.js';
import {
  extractSessionOverrides,
  type SessionKeyOverrides,
} from '../services/vault.js';

export interface AuthenticatedRequest extends Request {
  user: SessionPayload;
  sessionKeys: SessionKeyOverrides;
}

// Maps Neon Auth subject ID -> canonical public.users.id (handles local->OAuth email link)
const syncedNeonUserMap = new Map<string, string>();

/**
 * Mirrors an authenticated Neon Managed Better Auth user into `public.users`
 * so all relational foreign keys, ON DELETE CASCADE, and RLS policies remain
 * unified across both Neon Auth (Google OAuth) and local development mode.
 * Safely reconciles email collisions when a local account later signs in via OAuth.
 */
async function ensureNeonUserRecord(session: SessionPayload): Promise<string> {
  if (session.authSource !== 'neon') {
    return session.userId;
  }

  const cachedId = syncedNeonUserMap.get(session.userId);
  if (cachedId) {
    return cachedId;
  }

  const existingByEmail = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, session.email))
    .limit(1);

  if (existingByEmail[0] && existingByEmail[0].id !== session.userId) {
    const canonicalId = existingByEmail[0].id;
    await db
      .update(users)
      .set({ name: session.name })
      .where(eq(users.id, canonicalId));
    syncedNeonUserMap.set(session.userId, canonicalId);
    return canonicalId;
  }

  await db
    .insert(users)
    .values({
      id: session.userId,
      email: session.email,
      name: session.name,
      passwordHash: 'neon-oauth-managed',
    })
    .onConflictDoUpdate({
      target: users.id,
      set: {
        email: session.email,
        name: session.name,
      },
    });

  syncedNeonUserMap.set(session.userId, session.userId);
  return session.userId;
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;

  const cookieToken =
    typeof req.cookies?.[AUTH_COOKIE_NAME] === 'string'
      ? req.cookies[AUTH_COOKIE_NAME]
      : null;

  const token = bearerToken ?? cookieToken;
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const session = await verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  const canonicalUserId = await ensureNeonUserRecord(session);

  const authReq = req as AuthenticatedRequest;
  authReq.user = {
    ...session,
    userId: canonicalUserId,
  };
  authReq.sessionKeys = extractSessionOverrides(req.headers);
  next();
}
