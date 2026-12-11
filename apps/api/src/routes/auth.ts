import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { loginSchema, registerSchema } from '@verilens/shared';
import { db, withTenantDb } from '../db/client.js';
import { documentVersions, users } from '../db/schema.js';
import {
  clearAuthCookie,
  hashPassword,
  setAuthCookie,
  signSessionToken,
  verifyPassword,
} from '../services/auth.js';
import {
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { deleteStoredDocument } from '../services/storage.js';

export const authRouter = Router();

authRouter.post('/register', async (req: Request, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing.length > 0) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const [created] = await db
    .insert(users)
    .values({
      email,
      name: parsed.data.name,
      passwordHash,
    })
    .returning({
      id: users.id,
      email: users.email,
      name: users.name,
      createdAt: users.createdAt,
    });

  if (!created) {
    res.status(500).json({ error: 'Failed to create account' });
    return;
  }

  const token = await signSessionToken({
    userId: created.id,
    email: created.email,
    name: created.name,
  });
  setAuthCookie(res, token);

  res.status(201).json({
    user: {
      id: created.id,
      email: created.email,
      name: created.name,
      createdAt: created.createdAt.toISOString(),
    },
  });
});

authRouter.post('/login', async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid email or password format' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const isPasswordValid = await verifyPassword(
    parsed.data.password,
    user.passwordHash
  );
  if (!isPasswordValid) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const token = await signSessionToken({
    userId: user.id,
    email: user.email,
    name: user.name,
  });
  setAuthCookie(res, token);

  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
    },
  });
});

authRouter.post('/logout', (_req: Request, res: Response) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req: Request, res: Response) => {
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
    clearAuthCookie(res);
    res.status(401).json({ error: 'User not found' });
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

/**
 * Hard-deletes the authenticated account and cascades all documents,
 * versions, chunks, vectors, chats, API keys, and physical uploaded files.
 */
authRouter.delete('/account', requireAuth, async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const filePaths = await withTenantDb(authReq.user.userId, async (tx) => {
    const versions = await tx
      .select({ storagePath: documentVersions.storagePath })
      .from(documentVersions)
      .where(eq(documentVersions.userId, authReq.user.userId));
    await tx.delete(users).where(eq(users.id, authReq.user.userId));
    return versions.map((v) => v.storagePath);
  });

  await Promise.all(
    filePaths.map((filePath) => deleteStoredDocument(filePath))
  );

  clearAuthCookie(res);
  res.json({ deleted: true });
});
