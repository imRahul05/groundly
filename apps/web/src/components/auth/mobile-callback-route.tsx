'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getNeonAuthBearerToken } from '@/lib/auth/client';
import { LOGIN_PATH, MOBILE_AUTH_CALLBACK_PATH } from '@/lib/chat-url';

const ANDROID_CALLBACK_SCHEME = 'groundly://auth/callback';

type HandoffState =
  | { status: 'loading' }
  | { status: 'ready'; deepLink: string }
  | { status: 'unauthenticated' };

function buildAndroidDeepLink(token: string): string {
  return `${ANDROID_CALLBACK_SCHEME}?token=${encodeURIComponent(token)}`;
}

export function MobileCallbackRoute() {
  const [state, setState] = useState<HandoffState>({ status: 'loading' });

  useEffect(() => {
    let isCancelled = false;

    async function resolveMobileHandoff() {
      const token = await getNeonAuthBearerToken();
      if (isCancelled) return;

      if (!token) {
        setState({ status: 'unauthenticated' });
        return;
      }

      const deepLink = buildAndroidDeepLink(token);
      setState({ status: 'ready', deepLink });
      window.location.replace(deepLink);
    }

    void resolveMobileHandoff();

    return () => {
      isCancelled = true;
    };
  }, []);

  const retryLoginHref = `${LOGIN_PATH}?next=${encodeURIComponent(MOBILE_AUTH_CALLBACK_PATH)}`;

  return (
    <main className="flex min-h-dvh w-full items-center justify-center bg-background px-5 py-8 text-foreground">
      <div className="w-full max-w-[360px] space-y-6 rounded-2xl border border-border/80 bg-card p-6 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-foreground text-sm font-bold text-background">
          G
        </div>

        {state.status === 'loading' && (
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-sm font-semibold">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Completing sign-in…</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Preparing your Groundly session for the Android app.
            </p>
          </div>
        )}

        {state.status === 'ready' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-base font-semibold tracking-tight">
                Returning to Groundly
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                If the app did not open automatically, tap the button below to
                finish signing in.
              </p>
            </div>
            <a href={state.deepLink} className="block">
              <Button type="button" className="w-full gap-1.5">
                <span>Open Groundly app</span>
                <ArrowUpRight className="h-4 w-4" />
              </Button>
            </a>
          </div>
        )}

        {state.status === 'unauthenticated' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-base font-semibold tracking-tight">
                Sign-in required
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                We could not find an active session. Sign in with Google to
                continue in the Groundly Android app.
              </p>
            </div>
            <a href={retryLoginHref} className="block">
              <Button type="button" className="w-full">
                Continue with Google
              </Button>
            </a>
          </div>
        )}
      </div>
    </main>
  );
}
