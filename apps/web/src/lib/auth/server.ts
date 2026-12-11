import { createNeonAuth } from '@neondatabase/auth/next/server';

const FALLBACK_DEV_SECRET =
  'verilens-neon-auth-dev-cookie-secret-please-replace-32-chars';

export function isNeonAuthConfigured(): boolean {
  return Boolean(process.env.NEON_AUTH_BASE_URL?.trim());
}

export function getNeonAuthServer() {
  const baseUrl = process.env.NEON_AUTH_BASE_URL?.trim();
  if (!baseUrl) {
    return null;
  }

  const secret =
    process.env.NEON_AUTH_COOKIE_SECRET?.trim() || FALLBACK_DEV_SECRET;

  return createNeonAuth({
    baseUrl,
    cookies: {
      secret,
    },
  });
}
