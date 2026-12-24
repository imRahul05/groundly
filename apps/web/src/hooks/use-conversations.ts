'use client';

import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PersistedMessage } from '@groundly/shared';
import {
  deleteConversation,
  fetchConversationMessages,
  fetchConversations,
  rewindConversationCheckpoint,
} from '@/lib/api/conversations.api';

export const CONVERSATIONS_QUERY_KEY = ['conversations'] as const;
export const CONVERSATION_MESSAGES_STALE_MS = 15 * 60_000;
export const CONVERSATION_MESSAGES_GC_MS = 30 * 60_000;

export function conversationMessagesQueryKey(conversationId: string) {
  return ['conversations', conversationId, 'messages'] as const;
}

export function useConversations(isAuthenticated: boolean) {
  const queryClient = useQueryClient();

  const conversationsQuery = useQuery({
    queryKey: CONVERSATIONS_QUERY_KEY,
    queryFn: fetchConversations,
    enabled: isAuthenticated,
  });

  const deleteConversationMutation = useMutation({
    mutationFn: (conversationId: string) => deleteConversation(conversationId),
    onSuccess: (_data, conversationId) => {
      queryClient.removeQueries({
        queryKey: conversationMessagesQueryKey(conversationId),
      });
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
    },
  });

  const rewindMutation = useMutation({
    mutationFn: (params: {
      conversationId: string;
      /** Null removes every message but keeps the chat and its URL. */
      keepUntilMessageId: string | null;
    }) => rewindConversationCheckpoint(params),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({
        queryKey: conversationMessagesQueryKey(vars.conversationId),
      });
    },
  });

  /**
   * Fetches conversation messages via TanStack Query's cache:
   * - Deduplicates concurrent clicks into a single in-flight request
   * - Serves already-fetched conversations instantly from cache within staleTime
   */
  const loadConversationMessages = useCallback(
    async (conversationId: string): Promise<PersistedMessage[]> => {
      return queryClient.fetchQuery({
        queryKey: conversationMessagesQueryKey(conversationId),
        queryFn: () => fetchConversationMessages(conversationId),
        staleTime: CONVERSATION_MESSAGES_STALE_MS,
        gcTime: CONVERSATION_MESSAGES_GC_MS,
      });
    },
    [queryClient]
  );

  const getCachedConversationMessages = useCallback(
    (conversationId: string): PersistedMessage[] | null => {
      return (
        queryClient.getQueryData<PersistedMessage[]>(
          conversationMessagesQueryKey(conversationId)
        ) ?? null
      );
    },
    [queryClient]
  );

  const hasFreshConversationCache = useCallback(
    (conversationId: string): boolean => {
      const state = queryClient.getQueryState<PersistedMessage[]>(
        conversationMessagesQueryKey(conversationId)
      );
      if (!state?.data || state.isInvalidated) {
        return false;
      }
      return Date.now() - state.dataUpdatedAt < CONVERSATION_MESSAGES_STALE_MS;
    },
    [queryClient]
  );

  const invalidateConversationMessages = useCallback(
    (conversationId: string) => {
      void queryClient.invalidateQueries({
        queryKey: conversationMessagesQueryKey(conversationId),
      });
    },
    [queryClient]
  );

  return {
    conversations: conversationsQuery.data ?? [],
    isLoading: conversationsQuery.isLoading,
    deleteConversationMutation,
    rewindMutation,
    loadConversationMessages,
    getCachedConversationMessages,
    hasFreshConversationCache,
    invalidateConversationMessages,
  };
}

export function useConversationMessages(conversationId: string | null) {
  return useQuery({
    queryKey: conversationId
      ? conversationMessagesQueryKey(conversationId)
      : (['conversations', null, 'messages'] as const),
    queryFn: () => fetchConversationMessages(conversationId!),
    enabled: Boolean(conversationId),
    staleTime: CONVERSATION_MESSAGES_STALE_MS,
    gcTime: CONVERSATION_MESSAGES_GC_MS,
  });
}
