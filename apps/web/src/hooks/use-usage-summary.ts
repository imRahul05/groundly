'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchUsageSummary } from '@/lib/api/account.api';

export const USAGE_QUERY_KEY = ['account', 'usage'] as const;

/** Fetched only while the Usage window is open, and fresh every time it opens. */
export function useUsageSummary(isOpen: boolean) {
  return useQuery({
    queryKey: USAGE_QUERY_KEY,
    queryFn: fetchUsageSummary,
    enabled: isOpen,
    staleTime: 0,
    refetchOnMount: 'always',
  });
}
