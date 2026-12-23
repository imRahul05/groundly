import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { resolveCookieSecret } from '@/lib/auth/server';
import {
  MOBILE_SESSION_COOKIE,
  openHandoff,
} from '@/lib/auth/mobile-handoff';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

const exchangeBodySchema = z.object({
  handoff: z.string().min(1).max(8192),
  verifier: z.string().min(1),
});

/**
 * Called by the Android app with the pass from groundly://auth/callback and the
 * verifier it kept. Returns the session cookie for the app's WebView.
 */
export async function POST(request: NextRequest) {
  const parsed = exchangeBodySchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Handoff malformed' },
      { status: 400, headers: NO_STORE }
    );
  }

  const result = openHandoff(
    parsed.data.handoff,
    parsed.data.verifier,
    resolveCookieSecret()
  );
  if (!result.ok) {
    const status = result.reason === 'malformed' ? 400 : 401;
    return NextResponse.json(
      { error: `Handoff ${result.reason}` },
      { status, headers: NO_STORE }
    );
  }

  const { st, cn, se, u } = result.payload;
  return NextResponse.json(
    {
      cookie: {
        name: cn ?? MOBILE_SESSION_COOKIE,
        value: st,
        expiresAt: se || null,
      },
      user: u,
    },
    { headers: NO_STORE }
  );
}
