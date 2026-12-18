'use client';

import { authClient } from './client';

/**
 * Helpers for the pages Neon Auth sends an MCP client's user to while it
 * signs them in (OAuth 2.1). The auth client adds the signed OAuth request
 * from the page's address to each call, so these must run on those pages.
 */

const redirectSchema = (value: unknown): string | null => {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const url = record.url ?? record.redirect_uri ?? record.uri;
  return typeof url === 'string' && url.length > 0 ? url : null;
};

interface OAuthResult {
  data?: unknown;
  error?: { message?: string } | null;
}

interface OAuth2Calls {
  consent(body: { accept: boolean; scope?: string }): Promise<OAuthResult>;
  continue(body: { selected?: boolean; postLogin?: boolean }): Promise<OAuthResult>;
}

function oauth2(): OAuth2Calls {
  return (authClient as unknown as { oauth2: OAuth2Calls }).oauth2;
}

function followRedirect(result: OAuthResult, fallbackMessage: string): void {
  if (result.error) {
    throw new Error(result.error.message || fallbackMessage);
  }
  const url = redirectSchema(result.data);
  if (!url) {
    throw new Error(fallbackMessage);
  }
  window.location.assign(url);
}

/** After sign-in, carries on with the app's authorization request. */
export async function continueAuthorization(): Promise<void> {
  followRedirect(
    await oauth2().continue({ selected: true }),
    'Could not continue signing in to the app. Start again from the app.'
  );
}

/** Records the user's answer on the consent page and returns them to the app. */
export async function answerConsent(accept: boolean): Promise<void> {
  followRedirect(
    await oauth2().consent({ accept }),
    'Could not send your answer to the app. Start again from the app.'
  );
}

export async function readSignedInEmail(): Promise<string | null> {
  try {
    const result = await authClient.getSession();
    const email = (result as { data?: { user?: { email?: string } } | null }).data?.user?.email;
    return typeof email === 'string' ? email : null;
  } catch {
    return null;
  }
}
