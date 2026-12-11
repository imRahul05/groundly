'use client';

import { createAuthClient } from '@neondatabase/auth/next';

export const authClient = createAuthClient();

interface CachedJwt {
  token: string;
  expiresAtMs: number;
}

let cachedJwt: CachedJwt | null = null;

export function clearCachedAuthToken(): void {
  cachedJwt = null;
}

function isJwtFormat(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 3 && parts.every((part) => part.length > 0);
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
      cachedJwt = {
        token: sessionToken,
        expiresAtMs: Date.now() + 10 * 60 * 1000,
      };
      return sessionToken;
    }

    // If session.token is an opaque session handle, mint a signed Ed25519 JWT
    if (result.data?.session) {
      const jwtResult = await authClient.token();
      const mintedToken = jwtResult.data?.token;
      if (typeof mintedToken === 'string' && mintedToken.length > 0) {
        cachedJwt = {
          token: mintedToken,
          expiresAtMs: Date.now() + 10 * 60 * 1000,
        };
        return mintedToken;
      }
    }
  } catch {
    // Neon Auth not active or user signed out
  }

  cachedJwt = null;
  return null;
}
