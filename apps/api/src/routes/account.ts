import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { db, withTenantDb } from '../db/client.js';
import { documentVersions, users } from '../db/schema.js';
import {
  forgetSyncedUser,
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { saveDemoUsageForDeletedAccount } from '../services/demo-quota.js';
import { deleteStoredDocument } from '../services/storage.js';

export const accountRouter = Router();
accountRouter.use(requireAuth);

accountRouter.get('/me', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, authReq.user.userId))
    .limit(1);

  if (!user) {
    // Deleted from another server instance: drop the stale mapping so the
    // next sign-in recreates the account instead of failing.
    forgetSyncedUser(authReq.user.userId);
    res.status(404).json({ error: 'User profile not found' });
    return;
  }

  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
    },
  });
});

accountRouter.delete('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  const filePaths = await withTenantDb(authReq.user.userId, async (tx) => {
    const versions = await tx
      .select({ storagePath: documentVersions.storagePath })
      .from(documentVersions)
      .where(eq(documentVersions.userId, authReq.user.userId));
    await saveDemoUsageForDeletedAccount(tx, authReq.user.userId);
    await tx.delete(users).where(eq(users.id, authReq.user.userId));
    return versions.map((v) => v.storagePath);
  });

  forgetSyncedUser(authReq.user.userId);

  await Promise.all(filePaths.map((p) => deleteStoredDocument(p)));

  res.json({ deleted: true });
});
