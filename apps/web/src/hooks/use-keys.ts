'use client';

import { useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getModelById,
  isFreeTierModel,
  type KeyProvider,
  type KeyStatusItem,
  type ModelId,
  type UpsertKeyInput,
} from '@groundly/shared';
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

function needsPersonalKey(
  modelId: ModelId,
  keys: readonly KeyStatusItem[],
  sessionFlags: SessionKeyFlags
): boolean {
  const { provider } = getModelById(modelId);
  const status = keys.find((k) => k.provider === provider);
  return Boolean(
    status?.hasServerDemoKey &&
      !status.hasUserKey &&
      !sessionFlags[provider] &&
      !isFreeTierModel(modelId)
  );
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

  /** True when the model runs only on a personal key and there is none. */
  function isModelLocked(modelId: ModelId): boolean {
    return needsPersonalKey(
      modelId,
      keysQuery.data?.keys ?? [],
      sessionKeyFlags
    );
  }

  /** Waits for the first key lookup, then says whether the model can be used. */
  async function waitForModelUsable(modelId: ModelId): Promise<boolean> {
    const { provider } = getModelById(modelId);
    const sessionFlags = getSessionKeyFlags();
    if (sessionFlags[provider]) {
      return true;
    }
    const data = await queryClient.ensureQueryData({
      queryKey: KEYS_QUERY_KEY,
      queryFn: fetchKeyStatuses,
    });
    const status = data.keys.find((k) => k.provider === provider);
    return (
      Boolean(status?.hasUserKey || status?.hasServerDemoKey) &&
      !needsPersonalKey(modelId, data.keys, sessionFlags)
    );
  }

  return {
    keys: keysQuery.data?.keys ?? [],
    activeEmbeddingProvider: keysQuery.data?.activeEmbeddingProvider ?? null,
    demoTokenQuota: keysQuery.data?.demoTokenQuota ?? null,
    demoLlamaParseQuota: keysQuery.data?.demoLlamaParseQuota ?? null,
    sessionKeyFlags,
    isLoading: keysQuery.isLoading,
    isProviderReady,
    isModelLocked,
    waitForModelUsable,
    saveSessionKey: setSessionKey,
    removeSessionKey: deleteSessionKey,
    saveKeyMutation,
    deleteKeyMutation,
    testKeyMutation,
  };
}
