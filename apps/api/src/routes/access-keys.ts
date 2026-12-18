import { Router, type Request, type Response } from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantDb } from '../db/client.js';
import { documents } from '../db/schema.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { ACCESS_SCOPES } from '../access/caller.js';
import { createAccessKey, listAccessKeys, revokeAccessKey } from '../access/access-keys.js';
import { sendRouteError } from '../lib/errors.js';
import { env, isMcpOAuthEnabled, resolveMcpResourceUrl } from '../config/env.js';

/** Signed-in users manage their Groundly access keys (for /v1 and MCP) here. */
export const accessKeysRouter = Router();
accessKeysRouter.use(requireAuth);

const createKeySchema = z.object({
  name: z.string().trim().min(1).max(60),
  scopes: z.array(z.enum(ACCESS_SCOPES)).min(1),
  /** Leave out (or null) for every document. */
  documentIds: z.array(z.string().uuid()).min(1).max(500).nullable().optional(),
});

accessKeysRouter.get('/', async (req: Request, res: Response) => {
  try {
    const keys = await listAccessKeys((req as AuthenticatedRequest).user.userId);
    res.json({
      keys,
      // Where other apps reach this API, for the examples in the settings panel.
      endpoints: {
        api: env.API_PUBLIC_URL ? `${env.API_PUBLIC_URL}/v1` : null,
        mcp: resolveMcpResourceUrl() || null,
        mcpOAuth: isMcpOAuthEnabled(),
      },
    });
  } catch (err) {
    sendRouteError(res, err, 'Could not load access keys');
  }
});

accessKeysRouter.post('/', async (req: Request, res: Response) => {
  const parsed = createKeySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid access key', details: parsed.error.flatten().fieldErrors });
    return;
  }
  const { userId } = (req as AuthenticatedRequest).user;
  const documentIds = parsed.data.documentIds ? [...new Set(parsed.data.documentIds)] : null;

  try {
    if (documentIds) {
      const owned = await withTenantDb(userId, (tx) =>
        tx
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.userId, userId), inArray(documents.id, documentIds)))
      );
      if (owned.length !== documentIds.length) {
        res.status(400).json({ error: 'Some of those documents no longer exist.' });
        return;
      }
    }
    const created = await createAccessKey({
      userId,
      name: parsed.data.name,
      scopes: parsed.data.scopes,
      documentIds,
    });
    // The key itself is returned this once and never stored.
    res.status(201).json({ key: created.key, accessKey: created.summary });
  } catch (err) {
    sendRouteError(res, err, 'Could not create the access key');
  }
});

accessKeysRouter.delete('/:id', async (req: Request, res: Response) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'Invalid access key id' });
    return;
  }
  try {
    const revoked = await revokeAccessKey((req as AuthenticatedRequest).user.userId, id.data);
    if (!revoked) {
      res.status(404).json({ error: 'That access key does not exist or was already revoked.' });
      return;
    }
    res.json({ id: id.data, revoked: true });
  } catch (err) {
    sendRouteError(res, err, 'Could not revoke the access key');
  }
});
