'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { httpRequest } from '@/lib/api/http';
import { getNeonAuthBearerToken } from '@/lib/auth/client';
import { LOGIN_PATH, MOBILE_AUTH_CALLBACK_PATH } from '@/lib/chat-url';

const ANDROID_CALLBACK_SCHEME = 'groundly://auth/callback';
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

const handoffResponseSchema = z.object({
  handoff: z.string().min(1),
});

const jwtPayloadSchema = z.object({
  email: z.string().optional(),
});

type HandoffState =
  | { status: 'loading' }
  | {
      status: 'confirm';
      token: string;
      challenge: string;
      email: string | null;
    }
  | { status: 'ready'; deepLink: string }
  | { status: 'unauthenticated' };

/**
 * The Android app's PKCE challenge, when it sent one. Apps from before the
 * session handoff open this page without it and get the 15-minute token only.
 */
function readChallenge(): string | null {
  if (typeof window === 'undefined') return null;
  const value = new URLSearchParams(window.location.search).get('challenge');
  return value && CHALLENGE_RE.test(value) ? value : null;
}

function callbackPath(challenge: string | null): string {
  return challenge
    ? `${MOBILE_AUTH_CALLBACK_PATH}?challenge=${challenge}`
    : MOBILE_AUTH_CALLBACK_PATH;
}

/** A sealed, 2-minute pass to the browser session (see lib/auth/mobile-handoff.ts). */
async function requestSessionHandoff(challenge: string): Promise<string | null> {
  try {
    const data = await httpRequest('/auth/mobile-handoff', {
      method: 'POST',
      body: { challenge },
      schema: handoffResponseSchema,
    });
    return data.handoff;
  } catch {
    return null;
  }
}

/** The account email from the JWT, for display only (the server checks the session). */
function emailFromToken(token: string): string | null {
  try {
    const part = token.split('.')[1] ?? '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const parsed = jwtPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success && parsed.data.email ? parsed.data.email : null;
  } catch {
    return null;
  }
}

/**
 * With a pass, the link carries only the pass, which is useless without the app's
 * verifier. Without one (an older app, or the pass request failed) it carries
 * the 15-minute token, as before.
 */
function buildAndroidDeepLink(token: string, handoff: string | null): string {
  const params = handoff
    ? new URLSearchParams({ handoff })
    : new URLSearchParams({ token });
  return `${ANDROID_CALLBACK_SCHEME}?${params.toString()}`;
}

export function MobileCallbackRoute() {
  const [challenge] = useState<string | null>(readChallenge);
  const [state, setState] = useState<HandoffState>({ status: 'loading' });
  const [isHandingOff, setIsHandingOff] = useState(false);

  useEffect(() => {
    let isCancelled = false;

    async function resolveMobileHandoff() {
      const token = await getNeonAuthBearerToken();
      if (isCancelled) return;

      if (!token) {
        if (challenge) {
          // The app opened this page to sign in: go straight to Google sign-in,
          // which brings the browser back here with the same challenge.
          window.location.replace(
            `${LOGIN_PATH}?next=${encodeURIComponent(callbackPath(challenge))}`
          );
          return;
        }
        setState({ status: 'unauthenticated' });
        return;
      }

      if (challenge) {
        // Handing the whole session to an app needs the person's tap, so another app
        // on the phone can't open this page and take the session without them seeing it.
        setState({
          status: 'confirm',
          token,
          challenge,
          email: emailFromToken(token),
        });
        return;
      }

      const deepLink = buildAndroidDeepLink(token, null);
      setState({ status: 'ready', deepLink });
      window.location.replace(deepLink);
    }

    void resolveMobileHandoff();

    return () => {
      isCancelled = true;
    };
  }, [challenge]);

  async function handleContinueToApp(token: string, appChallenge: string) {
    setIsHandingOff(true);
    const handoff = await requestSessionHandoff(appChallenge);
    const deepLink = buildAndroidDeepLink(token, handoff);
    setState({ status: 'ready', deepLink });
    window.location.replace(deepLink);
  }

  const retryLoginHref = `${LOGIN_PATH}?next=${encodeURIComponent(callbackPath(challenge))}`;

  return (
    <main className="flex min-h-dvh w-full items-center justify-center bg-background px-5 py-8 text-foreground">
      <div className="w-full max-w-sm rounded-2xl border border-border/80 bg-card p-6 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-foreground font-mono text-sm font-semibold text-background">
          G
        </div>

        {state.status === 'loading' && (
          <div className="space-y-2">
            <div className="flex items-center justify-center gap-2 text-sm font-medium">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              <span>Returning to Groundly Android…</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Finishing your sign-in and opening the app.
            </p>
          </div>
        )}

        {state.status === 'confirm' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-base font-semibold tracking-tight">
                Continue in the Groundly app?
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {state.email
                  ? `The Groundly Android app will be signed in as ${state.email}.`
                  : 'The Groundly Android app will be signed in with this account.'}{' '}
                Only continue if you opened this from the Groundly app.
              </p>
            </div>
            <Button
              type="button"
              className="w-full gap-1.5"
              disabled={isHandingOff}
              onClick={() =>
                void handleContinueToApp(state.token, state.challenge)
              }
            >
              {isHandingOff ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <span>Continue to the app</span>
                  <ArrowUpRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </div>
        )}

        {state.status === 'ready' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-base font-semibold tracking-tight">
                You&apos;re signed in
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                If Groundly didn&apos;t open automatically, tap the button below
                to return to the app.
              </p>
            </div>
            <Button
              nativeButton={false}
              render={<a href={state.deepLink} />}
              className="w-full gap-1.5"
            >
              <span>Open Groundly App</span>
              <ArrowUpRight className="h-4 w-4" />
            </Button>
          </div>
        )}

        {state.status === 'unauthenticated' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h1 className="text-base font-semibold tracking-tight">
                Sign-in required
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                We couldn&apos;t find an active Groundly session in this
                browser. Please sign in with Google first.
              </p>
            </div>
            <Button
              nativeButton={false}
              render={<Link href={retryLoginHref} />}
              className="w-full"
            >
              Sign in with Google
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
