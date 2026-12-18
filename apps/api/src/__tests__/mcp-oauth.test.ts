import { exportJWK, generateKeyPair, createLocalJWKSet, SignJWT } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const ISSUER = 'https://auth.example.test/neondb/auth';
const RESOURCE = 'https://api.example.test/mcp';
const USER = '33333333-3333-4333-8333-333333333333';

const keys = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'EdDSA' };
const jwks = createLocalJWKSet({ keys: [jwk] });

vi.mock('../services/auth.js', () => ({
  getNeonJwks: () => ({ jwks, origin: 'https://auth.example.test' }),
}));
const knownUsers = new Set([USER]);
vi.mock('drizzle-orm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('drizzle-orm')>()),
  eq: (_column: unknown, value: unknown) => ({ value }),
}));
vi.mock('../db/client.js', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (condition: { value: string }) => ({
          limit: async () => (knownUsers.has(condition.value) ? [{ id: condition.value }] : []),
        }),
      }),
    }),
  },
}));

const { env } = await import('../config/env.js');
const { verifyMcpOAuthToken } = await import('../access/oauth.js');

function sign(claims: Record<string, unknown>, audience = RESOURCE, issuer = ISSUER) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', kid: 'k1' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(keys.privateKey);
}

describe('MCP OAuth tokens', () => {
  beforeAll(() => {
    Object.assign(env, {
      MCP_OAUTH: true,
      NEON_AUTH_BASE_URL: ISSUER,
      NEON_AUTH_OAUTH_ISSUER: '',
      MCP_RESOURCE_URL: RESOURCE,
    });
  });

  it('accepts a token issued for this MCP server', async () => {
    const caller = await verifyMcpOAuthToken(await sign({ sub: USER, azp: 'claude-desktop' }));
    expect(caller).toMatchObject({ userId: USER, via: 'mcp', clientId: 'claude-desktop', documentIds: null });
    expect([...(caller?.scopes ?? [])].sort()).toEqual(['ask', 'read']);
  });

  it('refuses a web session token, whose audience is Neon Auth itself', async () => {
    expect(await verifyMcpOAuthToken(await sign({ sub: USER }, 'https://auth.example.test'))).toBeNull();
  });

  it('refuses a token from another issuer', async () => {
    expect(await verifyMcpOAuthToken(await sign({ sub: USER }, RESOURCE, 'https://evil.test'))).toBeNull();
  });

  it('refuses someone who has never signed in to Groundly', async () => {
    const stranger = '44444444-4444-4444-8444-444444444444';
    expect(await verifyMcpOAuthToken(await sign({ sub: stranger }))).toBeNull();
  });

  it('accepts nothing while OAuth is switched off', async () => {
    env.MCP_OAUTH = false;
    expect(await verifyMcpOAuthToken(await sign({ sub: USER }))).toBeNull();
    env.MCP_OAUTH = true;
  });
});
