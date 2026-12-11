'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteConversation,
  fetchConversationMessages,
  fetchConversations,
  rewindConversationCheckpoint,
} from '@/lib/api/conversations.api';

export const CONVERSATIONS_QUERY_KEY = ['conversations'] as const;

export function useConversations(isAuthenticated: boolean) {
  const queryClient = useQueryClient();

  const conversationsQuery = useQuery({
    queryKey: CONVERSATIONS_QUERY_KEY,
    queryFn: fetchConversations,
    enabled: isAuthenticated,
  });

  const deleteConversationMutation = useMutation({
    mutationFn: (conversationId: string) => deleteConversation(conversationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
    },
  });

  const rewindMutation = useMutation({
    mutationFn: (params: {
      conversationId: string;
      keepUntilMessageId: string;
    }) => rewindConversationCheckpoint(params),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({
        queryKey: ['conversations', vars.conversationId, 'messages'],
      });
    },
  });

  return {
    conversations: conversationsQuery.data ?? [],
    isLoading: conversationsQuery.isLoading,
    deleteConversationMutation,
    rewindMutation,
  };
}

export function useConversationMessages(conversationId: string | null) {
  return useQuery({
    queryKey: ['conversations', conversationId, 'messages'],
    queryFn: () => fetchConversationMessages(conversationId!),
    enabled: Boolean(conversationId),
  });
}
