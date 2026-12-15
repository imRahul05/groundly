import { z } from 'zod';
import {
  conversationSummarySchema,
  persistedMessageSchema,
  type ConversationSummary,
  type PersistedMessage,
} from '@groundly/shared';
import { httpRequest } from './http';

const conversationsListSchema = z.object({
  conversations: z.array(conversationSummarySchema),
});

const messagesListSchema = z.object({
  messages: z.array(persistedMessageSchema),
});

const deletedSchema = z.object({ deleted: z.boolean() });
const rewoundSchema = z.object({
  rewound: z.boolean(),
  keepUntilMessageId: z.string().uuid().nullable(),
});

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const res = await httpRequest('/api/conversations', {
    schema: conversationsListSchema,
  });
  return res.conversations;
}

export async function fetchConversationMessages(
  conversationId: string
): Promise<PersistedMessage[]> {
  const res = await httpRequest(`/api/conversations/${conversationId}/messages`, {
    schema: messagesListSchema,
  });
  return res.messages;
}

export async function deleteConversation(conversationId: string): Promise<void> {
  await httpRequest(`/api/conversations/${conversationId}`, {
    method: 'DELETE',
    schema: deletedSchema,
  });
}

export async function rewindConversationCheckpoint(params: {
  conversationId: string;
  keepUntilMessageId: string | null;
}): Promise<void> {
  await httpRequest(`/api/conversations/${params.conversationId}/checkpoint`, {
    method: 'POST',
    body: { keepUntilMessageId: params.keepUntilMessageId },
    schema: rewoundSchema,
  });
}
