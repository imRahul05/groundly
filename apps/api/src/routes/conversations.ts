import { Router, type Request, type Response } from 'express';
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import {
  CONFIDENCE_LEVELS,
  checkpointRequestSchema,
  type PersistedMessage,
} from '@verilens/shared';
import { withTenantDb } from '../db/client.js';
import { conversations, messages } from '../db/schema.js';
import {
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';

export const conversationsRouter = Router();
conversationsRouter.use(requireAuth);

const uuidSchema = z.string().uuid();

conversationsRouter.get('/', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const rows = await withTenantDb(authReq.user.userId, async (tx) => {
    return tx
      .select()
      .from(conversations)
      .where(eq(conversations.userId, authReq.user.userId))
      .orderBy(desc(conversations.updatedAt))
      .limit(50);
  });

  res.json({
    conversations: rows.map((c) => ({
      id: c.id,
      title: c.title,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
  });
});

conversationsRouter.get('/:id/messages', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsedId = uuidSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid conversation ID' });
    return;
  }

  const result = await withTenantDb(authReq.user.userId, async (tx) => {
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, parsedId.data),
          eq(conversations.userId, authReq.user.userId)
        )
      )
      .limit(1);

    if (!conv) {
      return null;
    }

    const rows = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conv.id),
          eq(messages.userId, authReq.user.userId)
        )
      )
      .orderBy(asc(messages.createdAt));

    const serialized: PersistedMessage[] = rows.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.content,
      reasoning: m.reasoning,
      citations: m.citations ?? [],
      trace: m.trace ?? [],
      usage: m.usage ?? null,
      confidence:
        m.confidence === CONFIDENCE_LEVELS.HIGH ||
        m.confidence === CONFIDENCE_LEVELS.MEDIUM ||
        m.confidence === CONFIDENCE_LEVELS.ABSTAINED
          ? m.confidence
          : null,
      createdAt: m.createdAt.toISOString(),
    }));

    return serialized;
  });

  if (!result) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }

  res.json({ messages: result });
});

/**
 * Rewinds a conversation back to a chosen checkpoint message,
 * hard-deleting all subsequent messages cleanly.
 */
conversationsRouter.post(
  '/:id/checkpoint',
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const parsedId = uuidSchema.safeParse(req.params.id);
    const body = checkpointRequestSchema.safeParse(req.body);

    if (!parsedId.success || !body.success) {
      res.status(400).json({ error: 'Invalid checkpoint request' });
      return;
    }

    const rewound = await withTenantDb(authReq.user.userId, async (tx) => {
      const [anchor] = await tx
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, body.data.keepUntilMessageId),
            eq(messages.conversationId, parsedId.data),
            eq(messages.userId, authReq.user.userId)
          )
        )
        .limit(1);

      if (!anchor) {
        return false;
      }

      await tx
        .delete(messages)
        .where(
          and(
            eq(messages.conversationId, parsedId.data),
            eq(messages.userId, authReq.user.userId),
            gt(messages.createdAt, anchor.createdAt)
          )
        );

      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(eq(conversations.id, parsedId.data));

      return true;
    });

    if (!rewound) {
      res.status(404).json({ error: 'Checkpoint message not found' });
      return;
    }

    res.json({ rewound: true, keepUntilMessageId: body.data.keepUntilMessageId });
  }
);

conversationsRouter.delete('/:id', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const parsedId = uuidSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid conversation ID' });
    return;
  }

  const deleted = await withTenantDb(authReq.user.userId, async (tx) => {
    const rows = await tx
      .delete(conversations)
      .where(
        and(
          eq(conversations.id, parsedId.data),
          eq(conversations.userId, authReq.user.userId)
        )
      )
      .returning({ id: conversations.id });
    return rows.length > 0;
  });

  if (!deleted) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }

  res.json({ deleted: true });
});
