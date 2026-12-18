import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { env, isMcpOAuthEnabled, resolveMcpResourceUrl } from '../config/env.js';
import { verifyAccessKey } from '../access/access-keys.js';
import type { Caller } from '../access/caller.js';
import { verifyMcpOAuthToken } from '../access/oauth.js';

export interface CallerRequest extends Request {
  caller: Caller;
}

/** Where MCP clients find out how to sign in (RFC 9728). */
export function protectedResourceMetadataUrl(): string | null {
  const resource = resolveMcpResourceUrl();
  if (!resource) {
    return null;
  }
  const url = new URL(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname === '/' ? '' : url.pathname}`;
}

function readBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function refuse(res: Response, via: Caller['via'], hadToken: boolean): void {
  const parts = ['Bearer realm="groundly"'];
  if (hadToken) {
    parts.push('error="invalid_token"');
  }
  const metadataUrl = via === 'mcp' && isMcpOAuthEnabled() ? protectedResourceMetadataUrl() : null;
  if (metadataUrl) {
    parts.push(`resource_metadata="${metadataUrl}"`);
  }
  res.setHeader('WWW-Authenticate', parts.join(', '));
  res.status(401).json({
    error: hadToken
      ? 'This access key is invalid or was revoked.'
      : 'Send a Groundly access key as "Authorization: Bearer gly_...".',
  });
}

/**
 * Authenticates a call from another app (/v1) or an MCP client (/mcp) with a
 * Groundly access key, or, on /mcp only, a Neon Auth OAuth token.
 */
export function requireCaller(via: Caller['via']) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = readBearer(req);
    if (!token) {
      refuse(res, via, false);
      return;
    }
    try {
      const caller =
        (await verifyAccessKey(token, via)) ??
        (via === 'mcp' ? await verifyMcpOAuthToken(token) : null);
      if (!caller) {
        refuse(res, via, true);
        return;
      }
      (req as CallerRequest).caller = caller;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Limits requests per access key or MCP sign-in, after authentication. */
export const callerRateLimit = rateLimit({
  windowMs: 60_000,
  limit: () => env.ACCESS_MAX_REQUESTS_PER_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const caller = (req as CallerRequest).caller;
    return caller.keyId ? `key:${caller.keyId}` : `user:${caller.userId}:${caller.clientId ?? ''}`;
  },
  message: { error: 'Too many requests for this key. Please slow down.' },
});
