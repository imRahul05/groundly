import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env, isNeonAuthEnabled } from '../config/env.js';

/**
 * Groundly signs users in with Google only, through Neon Managed Better Auth.
 * The API never issues its own session tokens: every request carries the
 * Ed25519 JWT minted by Neon Auth, verified here against its JWKS.
 */
export interface SessionPayload {
  /** Neon Auth subject id (stable per Google identity). */
  userId: string;
  email: string;
  name: string;
}

/** Marker stored in `users.password_hash` for rows created by Google sign-in. */
export const NEON_MANAGED_PASSWORD_MARKER = 'neon-oauth-managed';

let cachedNeonJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let cachedNeonOrigin: string | null = null;

export function getNeonJwks(): {
  jwks: ReturnType<typeof createRemoteJWKSet>;
  origin: string;
} | null {
  if (!isNeonAuthEnabled()) {
    return null;
  }
  if (!cachedNeonJwks || !cachedNeonOrigin) {
    const jwksUrl = new URL(`${env.NEON_AUTH_BASE_URL}/.well-known/jwks.json`);
    cachedNeonJwks = createRemoteJWKSet(jwksUrl);
    cachedNeonOrigin = new URL(env.NEON_AUTH_BASE_URL).origin;
  }
  return { jwks: cachedNeonJwks, origin: cachedNeonOrigin };
}

/**
 * Verifies a Neon Managed Better Auth Ed25519 (EdDSA) JWT against
 * `<NEON_AUTH_BASE_URL>/.well-known/jwks.json`.
 */
export async function verifySessionToken(
  token: string
): Promise<SessionPayload | null> {
  const neon = getNeonJwks();
  if (!neon) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, neon.jwks, {
      algorithms: ['EdDSA'],
      issuer: neon.origin,
      audience: neon.origin,
    });

    const userId =
      typeof payload.sub === 'string'
        ? payload.sub
        : typeof payload.id === 'string'
          ? payload.id
          : null;
    const email = typeof payload.email === 'string' ? payload.email : null;
    const name =
      typeof payload.name === 'string' && payload.name.trim().length > 0
        ? payload.name
        : email?.split('@')[0] ?? 'User';

    if (!userId || !email) {
      return null;
    }

    return {
      userId,
      email: email.toLowerCase(),
      name,
    };
  } catch (err) {
    const code =
      err instanceof Error && 'code' in err
        ? String((err as Error & { code?: string }).code)
        : err instanceof Error
          ? err.name
          : 'UnknownError';
    console.warn(`[auth] Neon JWT verification failed (${code})`);
    return null;
  }
}
