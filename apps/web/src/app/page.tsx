'use client';

import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { AuthScreen } from '@/components/auth/auth-screen';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';

export default function HomePage() {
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
          <span className="font-mono text-xs">Loading VeriLens…</span>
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
      onLogout={() => logoutMutation.mutateAsync()}
      onDeleteAccount={() => deleteAccountMutation.mutateAsync()}
    />
  );
}
