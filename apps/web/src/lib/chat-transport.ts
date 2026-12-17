import { DefaultChatTransport } from 'ai';
import { getNeonAuthBearerToken } from '@/lib/auth/client';
import { buildSessionKeyHeaders } from '@/lib/session-keys';

/** Sends each question to `/api/chat`; the server loads earlier turns itself. */
export function createChatTransport() {
  return new DefaultChatTransport({
    api: '/api/chat',
    credentials: 'include',
    // Only the newest user turn is sent. Keeps requests small in long chats.
    prepareSendMessagesRequest: ({ id, messages, body, trigger, messageId }) => {
      let lastUserIndex = -1;
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'user') {
          lastUserIndex = i;
          break;
        }
      }
      return {
        body: {
          ...body,
          id,
          messages: lastUserIndex >= 0 ? messages.slice(lastUserIndex) : messages,
          trigger,
          messageId,
        },
      };
    },
    headers: async () => {
      const bearer = await getNeonAuthBearerToken();
      return {
        ...buildSessionKeyHeaders(),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      };
    },
  });
}
