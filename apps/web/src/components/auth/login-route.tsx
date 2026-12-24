'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import { NEW_CHAT_PATH, safeReturnPath } from '@/lib/chat-url';
import { AuthScreen } from '@/components/auth/auth-screen';
import { WorkspaceLoading } from '@/components/workspace/workspace-loading';

/** Workspace page named by `?next=`, read where it is needed. */
function readReturnPath(): string | null {
  return safeReturnPath(new URLSearchParams(window.location.search).get('next'));
}

export function LoginRoute() {
  const { user, isLoading, googleSignInMutation } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (user) {
      router.replace(readReturnPath() ?? NEW_CHAT_PATH);
    }
  }, [user, router]);

  if (user) {
    return (
      <WorkspaceLoading
        label="Signing you in…"
        detail="Taking you to your workspace"
      />
    );
  }

  if (isLoading) {
    return (
      <WorkspaceLoading
        label="Checking your session…"
        detail="Verifying your Groundly account"
      />
    );
  }

  return (
    <AuthScreen
      onGoogleSignIn={() => googleSignInMutation.mutateAsync(readReturnPath())}
      isSubmitting={googleSignInMutation.isPending}
    />
  );
}
