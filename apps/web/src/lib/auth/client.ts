'use client';

import { createAuthClient } from '@neondatabase/auth/next';
import { z } from 'zod';

export const authClient = createAuthClient();

interface CachedJwt {
  token: string;
  expiresAtMs: number;
}

const jwtPayloadSchema = z.object({
  exp: z.number().optional(),
});

const DEFAULT_JWT_CACHE_MS = 10 * 60 * 1000;
const EXPIRY_SAFETY_BUFFER_MS = 60 * 1000;

/**
 * Header recognized by `@neondatabase/auth` (`FORCE_FETCH_HEADER`) to bypass
 * its internal `beforeFetch` cache hook, which otherwise aliases `/token` to
 * the cached `getSession()` response and hides the minted Ed25519 JWT.
 */
const FORCE_FETCH_HEADERS = {
  'X-Force-Fetch': '1',
} as const;

let cachedJwt: CachedJwt | null = null;

export function clearCachedAuthToken(): void {
  cachedJwt = null;
}

function isJwtFormat(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 3 && parts.every((part) => part.length > 0);
}

function resolveExpiryMs(jwt: string): number {
  const fallback = Date.now() + DEFAULT_JWT_CACHE_MS;
  try {
    const payloadSegment = jwt.split('.')[1];
    if (!payloadSegment) {
      return fallback;
    }
    const base64 = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const decoded = JSON.parse(atob(padded));
    const parsed = jwtPayloadSchema.safeParse(decoded);
    if (parsed.success && typeof parsed.data.exp === 'number') {
      return Math.max(
        Date.now() + 5_000,
        parsed.data.exp * 1000 - EXPIRY_SAFETY_BUFFER_MS
      );
    }
  } catch {
    // Fall back to default cache window
  }
  return fallback;
}

function cacheAndReturnJwt(token: string): string {
  cachedJwt = {
    token,
    expiresAtMs: resolveExpiryMs(token),
  };
  return token;
}

/**
 * Retrieves the short-lived Ed25519 JWT issued by Neon Managed Better Auth
 * so our Express backend can verify the caller via Neon's public JWKS endpoint.
 */
export async function getNeonAuthBearerToken(): Promise<string | null> {
  if (cachedJwt && Date.now() < cachedJwt.expiresAtMs) {
    return cachedJwt.token;
  }

  try {
    const result = await authClient.getSession();
    const sessionToken = result.data?.session?.token;

    if (typeof sessionToken === 'string' && isJwtFormat(sessionToken)) {
      return cacheAndReturnJwt(sessionToken);
    }

    if (result.data?.session) {
      // Mint an Ed25519 JWT directly from `/api/auth/token`, bypassing the
      // client adapter's `beforeFetch` cache hook via `X-Force-Fetch`.
      const jwtResult = await authClient.token({
        fetchOptions: { headers: FORCE_FETCH_HEADERS },
      });
      const mintedToken = jwtResult.data?.token;
      if (typeof mintedToken === 'string' && isJwtFormat(mintedToken)) {
        return cacheAndReturnJwt(mintedToken);
      }

      // Secondary fallback: force an upstream `get-session` refresh bypassing
      // Next.js cookie cache (`trySessionCache`) so Neon Auth emits `set-auth-jwt`.
      const freshSession = await authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions: { headers: FORCE_FETCH_HEADERS },
      });
      const freshToken = freshSession.data?.session?.token;
      if (typeof freshToken === 'string' && isJwtFormat(freshToken)) {
        return cacheAndReturnJwt(freshToken);
      }
    }
  } catch {
    // Neon Auth not active or user signed out
  }

  cachedJwt = null;
  return null;
}
