import { z } from 'zod';
import { authUserSchema, type AuthUser } from '@groundly/shared';
import { authClient, clearCachedAuthToken } from '../auth/client';
import { NEW_CHAT_PATH, safeReturnPath } from '../chat-url';
import { httpRequest } from './http';

const userEnvelopeSchema = z.object({
  user: authUserSchema,
});

const deletedSchema = z.object({ deleted: z.boolean() });

/**
 * Resolves the signed-in user through Express `/api/account/me`,
 * which verifies Neon Managed Better Auth Ed25519 JWTs via JWKS
 * and syncs the tenant record for PostgreSQL RLS.
 */
export async function fetchCurrentUser(): Promise<AuthUser | null> {
  try {
    const data = await httpRequest('/api/account/me', {
      schema: userEnvelopeSchema,
    });
    return data.user;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401 || status === 404) {
      return null;
    }
    throw err;
  }
}

/**
 * Initiates Google OAuth via Neon Managed Better Auth.
 * New Google users are automatically signed up; existing users are signed in.
 */
export async function signInWithGoogle(returnPath?: string | null): Promise<void> {
  const result = await authClient.signIn.social({
    provider: 'google',
    // Come back to the workspace page that was opened while signed out.
    callbackURL: safeReturnPath(returnPath) ?? NEW_CHAT_PATH,
  });

  if (result.error) {
    throw new Error(
      result.error.message ||
        'Google sign-in failed. Confirm NEON_AUTH_BASE_URL is configured and Google provider is enabled in Neon Console.'
    );
  }
}

export async function logoutUser(): Promise<void> {
  clearCachedAuthToken();
  await authClient.signOut().catch(() => undefined);
}

export async function deleteAccount(): Promise<void> {
  await httpRequest('/api/account', {
    method: 'DELETE',
    schema: deletedSchema,
  });
  clearCachedAuthToken();
  await authClient.signOut().catch(() => undefined);
}
