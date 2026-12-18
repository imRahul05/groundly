import { eq } from 'drizzle-orm';
import { jwtVerify } from 'jose';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import {
  isMcpOAuthEnabled,
  resolveMcpResourceUrl,
  resolveOAuthIssuer,
} from '../config/env.js';
import { getNeonJwks } from '../services/auth.js';
import type { Caller } from './caller.js';

/**
 * Checks an OAuth access token that Neon Auth issued to an MCP client.
 *
 * The token must be signed by Neon Auth, come from the expected issuer and
 * name this API's /mcp address as its audience, so a web session token (whose
 * audience is the Neon Auth origin) is never accepted here. The user is looked
 * up by the token's subject only: someone who has never signed in to Groundly
 * on the web has no account yet and is refused.
 */
export async function verifyMcpOAuthToken(token: string): Promise<Caller | null> {
  if (!isMcpOAuthEnabled()) {
    return null;
  }
  const neon = getNeonJwks();
  if (!neon) {
    return null;
  }

  let subject: string;
  let clientId: string | null;
  try {
    const { payload } = await jwtVerify(token, neon.jwks, {
      algorithms: ['EdDSA'],
      issuer: resolveOAuthIssuer(),
      audience: resolveMcpResourceUrl(),
    });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      return null;
    }
    subject = payload.sub;
    const azp = payload.azp ?? payload.client_id;
    clientId = typeof azp === 'string' ? azp : null;
  } catch (err) {
    const code =
      err instanceof Error && 'code' in err
        ? String((err as Error & { code?: string }).code)
        : 'UnknownError';
    console.warn(`[mcp-oauth] token verification failed (${code})`);
    return null;
  }

  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, subject))
    .limit(1);
  if (!user) {
    return null;
  }

  return {
    userId: user.id,
    via: 'mcp',
    keyId: null,
    clientId,
    // The user approved this client on the consent page for their own
    // documents, so it may search and ask like the web app.
    scopes: new Set(['read', 'ask']),
    documentIds: null,
  };
}
