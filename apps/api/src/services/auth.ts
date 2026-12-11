import crypto from 'node:crypto';
import { createRemoteJWKSet, SignJWT, jwtVerify } from 'jose';
import type { Response } from 'express';
import { env, isNeonAuthEnabled } from '../config/env.js';

export const AUTH_COOKIE_NAME = 'verilens_session';
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface SessionPayload {
  userId: string;
  email: string;
  name: string;
  authSource: 'neon' | 'local';
}

let cachedNeonJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let cachedNeonOrigin: string | null = null;

function getNeonJwks(): {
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

function getJwtSecretBytes(): Uint8Array {
  return new TextEncoder().encode(env.JWT_SECRET);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
  return `${salt}:${derivedKey.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split(':');
  const salt = parts[0];
  const hashHex = parts[1];
  if (!salt || !hashHex) {
    return false;
  }

  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });

  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== derivedKey.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, derivedKey);
}

export async function signSessionToken(
  payload: Omit<SessionPayload, 'authSource'>
): Promise<string> {
  return new SignJWT({
    email: payload.email,
    name: payload.name,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_TTL_SECONDS}s`)
    .sign(getJwtSecretBytes());
}

/**
 * Verifies a Neon Managed Better Auth Ed25519 (EdDSA) JWT against
 * `<NEON_AUTH_BASE_URL>/.well-known/jwks.json`.
 */
export async function verifyNeonAuthToken(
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
      authSource: 'neon',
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

export async function verifyLocalSessionToken(
  token: string
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes());
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.name !== 'string'
    ) {
      return null;
    }
    return {
      userId: payload.sub,
      email: payload.email,
      name: payload.name,
      authSource: 'local',
    };
  } catch {
    return null;
  }
}

export async function verifySessionToken(
  token: string
): Promise<SessionPayload | null> {
  const neonSession = await verifyNeonAuthToken(token);
  if (neonSession) {
    return neonSession;
  }
  return verifyLocalSessionToken(token);
}

export function setAuthCookie(res: Response, token: string): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: TOKEN_TTL_SECONDS * 1000,
    path: '/',
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}
