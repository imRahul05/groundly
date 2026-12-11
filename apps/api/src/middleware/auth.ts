import type { NextFunction, Request, Response } from 'express';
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

const syncedNeonUsers = new Set<string>();

/**
 * Mirrors an authenticated Neon Managed Better Auth user into `public.users`
 * so all relational foreign keys, ON DELETE CASCADE, and RLS policies remain
 * unified across both Neon Auth (Google OAuth) and local development mode.
 */
async function ensureNeonUserRecord(session: SessionPayload): Promise<void> {
  if (session.authSource !== 'neon' || syncedNeonUsers.has(session.userId)) {
    return;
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

  syncedNeonUsers.add(session.userId);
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

  await ensureNeonUserRecord(session);

  const authReq = req as AuthenticatedRequest;
  authReq.user = session;
  authReq.sessionKeys = extractSessionOverrides(req.headers);
  next();
}
