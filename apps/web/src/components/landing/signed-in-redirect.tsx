'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import { NEW_CHAT_PATH } from '@/lib/chat-url';

/** Sends a signed-in visitor from the landing page to their workspace. */
export function SignedInRedirect() {
  const { user } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (user) {
      router.replace(NEW_CHAT_PATH);
    }
  }, [user, router]);

  return null;
}
