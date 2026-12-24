'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import { buildLoginPath, setChatUrl } from '@/lib/chat-url';
import { WorkspaceLoading } from '@/components/workspace/workspace-loading';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';

/**
 * Signed-in workspace for every workspace URL. Signed-out visitors are sent
 * to `/login`, which brings them back to this page once they sign in.
 */
export function WorkspaceRoot() {
  const { user, isLoading, logoutMutation, deleteAccountMutation } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const signedOut = !isLoading && !user;

  useEffect(() => {
    if (signedOut) {
      router.replace(buildLoginPath(pathname));
    }
  }, [signedOut, pathname, router]);

  if (!user) {
    return signedOut ? (
      <WorkspaceLoading
        label="Redirecting to sign in…"
        detail="Sign in to access your Groundly workspace"
      />
    ) : (
      <WorkspaceLoading
        label="Opening your workspace…"
        detail="Restoring your session and chats"
      />
    );
  }

  return (
    <WorkspaceShell
      user={user}
      onLogout={async () => {
        await logoutMutation.mutateAsync();
        // The next person to sign in here should not land on this chat.
        setChatUrl(null, 'replace');
      }}
      onDeleteAccount={async () => {
        await deleteAccountMutation.mutateAsync();
        setChatUrl(null, 'replace');
      }}
    />
  );
}
