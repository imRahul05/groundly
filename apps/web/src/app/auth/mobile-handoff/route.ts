import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getNeonAuthServer, resolveCookieSecret } from '@/lib/auth/server';
import {
  MOBILE_HANDOFF_TTL_MS,
  isValidChallenge,
  readSessionCookie,
  sealHandoff,
} from '@/lib/auth/mobile-handoff';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

const bodySchema = z.object({ challenge: z.string() });

const sessionSchema = z.object({
  session: z
    .object({ expiresAt: z.union([z.string(), z.date()]).optional() })
    .passthrough(),
  user: z
    .object({
      id: z.string(),
      email: z.string(),
      name: z.string().nullish(),
    })
    .passthrough(),
});

interface SessionLookupResponse {
  data?: z.input<typeof sessionSchema> | null;
}

type NeonGetSessionWithQuery = (arg?: {
  query?: Record<string, string>;
}) => Promise<SessionLookupResponse | null>;

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

/** True only for a fetch from a Groundly page on this same site. */
function isSameOrigin(request: NextRequest): boolean {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const rawHost =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const host = rawHost?.split(',')[0]?.trim();
  try {
    return Boolean(host) && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Called by /auth/mobile-callback in the browser, signed in. Returns a sealed,
 * 2-minute pass for the Android app. See lib/auth/mobile-handoff.ts.
 */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return fail(403, 'Forbidden');

  const parsedBody = bodySchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsedBody.success || !isValidChallenge(parsedBody.data.challenge)) {
    return fail(400, 'Invalid challenge');
  }

  const sessionCookie = readSessionCookie(request.headers.get('cookie'));
  if (!sessionCookie) return fail(401, 'Not signed in');

  const auth = getNeonAuthServer();
  if (!auth) return fail(503, 'Sign-in is not configured');

  // Ask Neon Auth itself, not the 5-minute cookie cache, whether the session is
  // live. The server helper compares the flag with the string 'true'.
  const getSession = auth.getSession as NeonGetSessionWithQuery;
  const result = await getSession({
    query: { disableCookieCache: 'true' },
  }).catch(() => null);
  const parsedSession = sessionSchema.safeParse(result?.data);
  if (!parsedSession.success) return fail(401, 'Not signed in');

  const { session, user } = parsedSession.data;
  const sessionEnds = session.expiresAt
    ? new Date(session.expiresAt).getTime()
    : 0;
  const handoff = sealHandoff(
    {
      st: sessionCookie.value,
      cn: sessionCookie.name,
      ch: parsedBody.data.challenge,
      exp: Date.now() + MOBILE_HANDOFF_TTL_MS,
      se: Number.isFinite(sessionEnds) ? sessionEnds : 0,
      u: {
        id: user.id,
        email: user.email,
        name: user.name?.trim() || user.email.split('@')[0] || 'User',
      },
    },
    resolveCookieSecret()
  );

  return NextResponse.json({ handoff }, { headers: NO_STORE });
}
