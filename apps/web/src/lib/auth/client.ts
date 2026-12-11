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
    const token = result.data?.session?.token;
    if (typeof token === 'string' && token.length > 0) {
      // Neon Auth JWTs expire in 15 minutes; cache safely for 10 minutes
      cachedJwt = {
        token,
        expiresAtMs: Date.now() + 10 * 60 * 1000,
      };
      return token;
    }
  } catch {
    // Neon Auth not active or user signed out
  }

  cachedJwt = null;
  return null;
}
