import type { NextFunction, Request, Response } from 'express';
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

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const cookieToken =
    typeof req.cookies?.[AUTH_COOKIE_NAME] === 'string'
      ? req.cookies[AUTH_COOKIE_NAME]
      : null;

  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;

  const token = cookieToken ?? bearerToken;
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const session = await verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  const authReq = req as AuthenticatedRequest;
  authReq.user = session;
  authReq.sessionKeys = extractSessionOverrides(req.headers);
  next();
}
