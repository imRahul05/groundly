'use client';

import { useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { KeyProvider, UpsertKeyInput } from '@verilens/shared';
import {
  fetchKeyStatuses,
  removeUserKey,
  saveUserKey,
  testUserKey,
} from '@/lib/api/keys.api';
import {
  deleteSessionKey,
  getAllSessionKeys,
  setSessionKey,
  subscribeSessionKeys,
} from '@/lib/session-keys';

export const KEYS_QUERY_KEY = ['vault', 'keys'] as const;

const SERVER_SNAPSHOT: Partial<Record<KeyProvider, string>> = {};
let cachedSnapshot: Partial<Record<KeyProvider, string>> = {};
let cachedFingerprint = '';

function getStableSessionSnapshot(): Partial<Record<KeyProvider, string>> {
  const current = getAllSessionKeys();
  const fp = JSON.stringify(current);
  if (fp !== cachedFingerprint) {
    cachedFingerprint = fp;
    cachedSnapshot = current;
  }
  return cachedSnapshot;
}

export function useKeys(isAuthenticated: boolean) {
  const queryClient = useQueryClient();

  const sessionKeys = useSyncExternalStore(
    subscribeSessionKeys,
    getStableSessionSnapshot,
    () => SERVER_SNAPSHOT
  );

  const keysQuery = useQuery({
    queryKey: KEYS_QUERY_KEY,
    queryFn: fetchKeyStatuses,
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const saveKeyMutation = useMutation({
    mutationFn: (input: UpsertKeyInput) => saveUserKey(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY });
    },
  });

  const deleteKeyMutation = useMutation({
    mutationFn: (provider: KeyProvider) => removeUserKey(provider),
    onSuccess: (_deleted, provider) => {
      deleteSessionKey(provider);
      void queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY });
    },
  });

  const testKeyMutation = useMutation({
    mutationFn: (params: { provider: KeyProvider; apiKey?: string }) =>
      testUserKey(params),
  });

  function isProviderReady(provider: KeyProvider): boolean {
    if (sessionKeys[provider]) {
      return true;
    }
    const status = keysQuery.data?.keys.find((k) => k.provider === provider);
    return Boolean(status?.hasUserKey || status?.hasServerDemoKey);
  }

  return {
    keys: keysQuery.data?.keys ?? [],
    activeEmbeddingProvider: keysQuery.data?.activeEmbeddingProvider ?? null,
    sessionKeys,
    isLoading: keysQuery.isLoading,
    isProviderReady,
    saveSessionKey: setSessionKey,
    removeSessionKey: deleteSessionKey,
    saveKeyMutation,
    deleteKeyMutation,
    testKeyMutation,
  };
}
