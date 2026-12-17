import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import {
  forgetSyncedUser,
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { sendRouteError } from '../lib/errors.js';
import { deleteAccountData } from '../services/account-deletion.js';
import { createProductionRuntime } from '../langgraph/jobs/runtime.js';
import { deleteStoredDocument } from '../services/storage.js';
import { loadUsageSummary } from '../services/usage-summary.js';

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

/** Read-only: what this user's saved answers cost. Numbers and model ids only. */
accountRouter.get('/usage', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  try {
    res.json(await loadUsageSummary(authReq.user.userId));
  } catch (error) {
    sendRouteError(res, error, 'Could not load your usage');
  }
});

accountRouter.delete('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  try {
    const filePaths = await deleteAccountData(authReq.user.userId, createProductionRuntime());
    forgetSyncedUser(authReq.user.userId);
    await Promise.all(filePaths.map((p) => deleteStoredDocument(p)));
    res.json({ deleted: true });
  } catch (error) {
    sendRouteError(res, error, 'Could not delete your account');
  }
});
