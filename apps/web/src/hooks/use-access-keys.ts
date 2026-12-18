'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createAccessKey,
  fetchAccessKeys,
  revokeAccessKey,
  type CreateAccessKeyInput,
} from '@/lib/api/access-keys.api';

export const ACCESS_KEYS_QUERY_KEY = ['access-keys'] as const;

/** Groundly access keys for other apps and MCP clients; loaded while the panel is open. */
export function useAccessKeys(isOpen: boolean) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ACCESS_KEYS_QUERY_KEY,
    queryFn: fetchAccessKeys,
    enabled: isOpen,
    staleTime: 0,
  });
  const create = useMutation({
    mutationFn: (input: CreateAccessKeyInput) => createAccessKey(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ACCESS_KEYS_QUERY_KEY }),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeAccessKey(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ACCESS_KEYS_QUERY_KEY }),
  });
  return { list, create, revoke };
}
