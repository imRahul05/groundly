'use client';

import { useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { KeyProvider, UpsertKeyInput } from '@groundly/shared';
import {
  fetchKeyStatuses,
  removeUserKey,
  saveUserKey,
  testUserKey,
} from '@/lib/api/keys.api';
import {
  deleteSessionKey,
  getSessionKeyFlags,
  setSessionKey,
  subscribeSessionKeys,
  type SessionKeyFlags,
} from '@/lib/session-keys';

export const KEYS_QUERY_KEY = ['vault', 'keys'] as const;

const SERVER_SNAPSHOT: SessionKeyFlags = {};
let cachedSnapshot: SessionKeyFlags = {};
let cachedFingerprint = '';

function getStableSessionSnapshot(): SessionKeyFlags {
  const current = getSessionKeyFlags();
  const fp = JSON.stringify(current);
  if (fp !== cachedFingerprint) {
    cachedFingerprint = fp;
    cachedSnapshot = current;
  }
  return cachedSnapshot;
}

export function useKeys(isAuthenticated: boolean) {
  const queryClient = useQueryClient();

  const sessionKeyFlags = useSyncExternalStore(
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
    if (sessionKeyFlags[provider]) {
      return true;
    }
    const status = keysQuery.data?.keys.find((k) => k.provider === provider);
    return Boolean(status?.hasUserKey || status?.hasServerDemoKey);
  }

  /** Like `isProviderReady`, but waits for the first key lookup to finish. */
  async function waitForProviderReady(provider: KeyProvider): Promise<boolean> {
    if (getSessionKeyFlags()[provider]) {
      return true;
    }
    const data = await queryClient.ensureQueryData({
      queryKey: KEYS_QUERY_KEY,
      queryFn: fetchKeyStatuses,
    });
    const status = data.keys.find((k) => k.provider === provider);
    return Boolean(status?.hasUserKey || status?.hasServerDemoKey);
  }

  return {
    keys: keysQuery.data?.keys ?? [],
    activeEmbeddingProvider: keysQuery.data?.activeEmbeddingProvider ?? null,
    demoTokenQuota: keysQuery.data?.demoTokenQuota ?? null,
    demoLlamaParseQuota: keysQuery.data?.demoLlamaParseQuota ?? null,
    sessionKeyFlags,
    isLoading: keysQuery.isLoading,
    isProviderReady,
    waitForProviderReady,
    saveSessionKey: setSessionKey,
    removeSessionKey: deleteSessionKey,
    saveKeyMutation,
    deleteKeyMutation,
    testKeyMutation,
  };
}
