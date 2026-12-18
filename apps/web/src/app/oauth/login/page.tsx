'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OAuthCard } from '@/components/oauth/oauth-card';
import { authClient } from '@/lib/auth/client';
import { continueAuthorization, readSignedInEmail } from '@/lib/auth/oauth-flow';
import { readStoredFlag, writeStoredFlag } from '@/lib/safe-storage';

const PENDING_FLAG = 'groundly.oauth.signin-pending';

/**
 * Neon Auth sends an MCP client's user here to sign in. Once they are signed
 * in, the authorization request carries on to the consent page.
 */
export default function OAuthLoginPage() {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void readSignedInEmail().then(async (current) => {
      if (cancelled) return;
      setEmail(current);
      // Back from Google: carry on without another click.
      if (current && readStoredFlag(PENDING_FLAG)) {
        writeStoredFlag(PENDING_FLAG, false);
        setBusy(true);
        try {
          await continueAuthorization();
        } catch (err) {
          setBusy(false);
          setError(err instanceof Error ? err.message : 'Could not continue.');
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function signIn(): Promise<void> {
    setBusy(true);
    setError(null);
    writeStoredFlag(PENDING_FLAG, true);
    const result = await authClient.signIn.social({
      provider: 'google',
      callbackURL: window.location.href,
    });
    if (result.error) {
      writeStoredFlag(PENDING_FLAG, false);
      setBusy(false);
      setError(result.error.message || 'Google sign-in failed.');
    }
  }

  async function carryOn(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await continueAuthorization();
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : 'Could not continue.');
    }
  }

  return (
    <OAuthCard title="Sign in to connect an app">
      <p className="text-sm text-muted-foreground">
        An app wants to use your Groundly documents. Sign in first, then you can choose whether to allow it.
      </p>
      {email === undefined ? (
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          Checking your sign-in…
        </div>
      ) : email ? (
        <Button type="button" className="h-11 w-full" disabled={busy} onClick={() => void carryOn()}>
          {busy && <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin motion-reduce:animate-none" />}
          Continue as {email}
        </Button>
      ) : (
        <Button type="button" className="h-11 w-full" disabled={busy} onClick={() => void signIn()}>
          {busy && <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin motion-reduce:animate-none" />}
          Sign in with Google
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </OAuthCard>
  );
}
