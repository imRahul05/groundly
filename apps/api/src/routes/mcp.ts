import { Router, type Request, type Response } from 'express';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { isMcpOAuthEnabled, resolveMcpResourceUrl, resolveOAuthIssuer } from '../config/env.js';
import type { Caller } from '../access/caller.js';
import { createGroundlyMcpServer } from '../mcp/server.js';
import { callerRateLimit, requireCaller, type CallerRequest } from '../middleware/caller-auth.js';

const CALLER_KEY = 'groundlyCaller';

/**
 * The MCP endpoint, stateless: every request carries its own key or token and
 * gets a fresh server bound to that caller. Older (2025) clients are served
 * through the SDK's stateless fallback.
 */
const mcpHandler = createMcpHandler(
  (ctx) => {
    const caller = ctx.authInfo?.extra?.[CALLER_KEY] as Caller | undefined;
    if (!caller) {
      throw new Error('MCP request reached the server without an authenticated caller');
    }
    return createGroundlyMcpServer(caller);
  },
  {
    legacy: 'stateless',
    onerror: (error) => console.error('[api] MCP handler error:', error),
  }
);
const nodeHandler = toNodeHandler(mcpHandler);

export const mcpRouter = Router();

mcpRouter.all('/', requireCaller('mcp'), callerRateLimit, async (req: Request, res: Response) => {
  const { caller } = req as CallerRequest;
  const token = (req.headers.authorization ?? '').slice(7).trim();
  (req as Request & { auth?: unknown }).auth = {
    token,
    clientId: caller.clientId ?? caller.keyId ?? 'groundly',
    scopes: [...caller.scopes],
    extra: { [CALLER_KEY]: caller },
  };
  try {
    await nodeHandler(req as Parameters<typeof nodeHandler>[0], res, req.body);
  } catch (error) {
    console.error('[api] MCP request failed:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  }
});

/** RFC 9728 metadata so MCP clients can find Neon Auth and sign in with OAuth. */
export function protectedResourceMetadata(_req: Request, res: Response): void {
  const resource = resolveMcpResourceUrl();
  const issuer = resolveOAuthIssuer();
  if (!isMcpOAuthEnabled() || !resource || !issuer) {
    res.status(404).json({ error: 'OAuth sign-in is not enabled for this MCP server.' });
    return;
  }
  res.json({
    resource,
    authorization_servers: [issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
    resource_name: 'Groundly',
  });
}
