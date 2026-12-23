import { createNeonAuth } from '@neondatabase/auth/next/server';

// Local development only. Production refuses to run with it (see below).
const FALLBACK_DEV_SECRET =
  'groundly-neon-auth-dev-cookie-secret-please-replace-32-chars';

export function isNeonAuthConfigured(): boolean {
  return Boolean(process.env.NEON_AUTH_BASE_URL?.trim());
}

/** The secret that signs session cookies (and seals the Android handoff). */
export function resolveCookieSecret(): string {
  const configuredSecret = process.env.NEON_AUTH_COOKIE_SECRET?.trim();
  if (!configuredSecret && process.env.NODE_ENV === 'production') {
    // The fallback is public in the repository; signing session cookies with
    // it in production would let anyone forge them.
    throw new Error(
      'NEON_AUTH_COOKIE_SECRET must be set in production (openssl rand -base64 32).'
    );
  }
  return configuredSecret || FALLBACK_DEV_SECRET;
}

export function getNeonAuthServer() {
  const baseUrl = process.env.NEON_AUTH_BASE_URL?.trim();
  if (!baseUrl) {
    return null;
  }

  const secret = resolveCookieSecret();

  return createNeonAuth({
    baseUrl,
    cookies: {
      secret,
    },
  });
}
