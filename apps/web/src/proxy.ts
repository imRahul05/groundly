import { NextResponse, type NextRequest } from 'next/server';
import { getNeonAuthServer } from '@/lib/auth/server';

const FALLBACK_LOGIN_PATH = '/__auth_unauthenticated__';

/**
 * Exchanges Neon Auth's `?neon_auth_session_verifier=...` OAuth callback parameter
 * and challenge cookie into first-party HttpOnly session cookies before React mounts,
 * while letting unauthenticated visitors view `<AuthScreen />` directly at `/`.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (!request.nextUrl.searchParams.has('neon_auth_session_verifier')) {
    return NextResponse.next();
  }

  const auth = getNeonAuthServer();
  if (!auth) {
    return NextResponse.next();
  }

  const middleware = auth.middleware({ loginUrl: FALLBACK_LOGIN_PATH });
  const response = await middleware(request);

  const location = response.headers.get('location');
  if (location) {
    try {
      const targetUrl = new URL(location, request.url);
      if (targetUrl.pathname === FALLBACK_LOGIN_PATH) {
        return NextResponse.next();
      }
    } catch {
      // Preserve non-URL redirect header if any
    }
  }

  return response;
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
