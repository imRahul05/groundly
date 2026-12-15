'use client';

import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { setChatUrl } from '@/lib/chat-url';
import { AuthScreen } from '@/components/auth/auth-screen';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';

/** Signed-in workspace, or the sign-in screen, for every workspace URL. */
export function WorkspaceRoot() {
  const {
    user,
    isLoading,
    googleSignInMutation,
    logoutMutation,
    deleteAccountMutation,
  } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="font-mono text-xs">Loading Groundly…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onGoogleSignIn={() => googleSignInMutation.mutateAsync()}
        isSubmitting={googleSignInMutation.isPending}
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
