import { NextResponse } from 'next/server';
import { getNeonAuthServer } from '@/lib/auth/server';

export const maxDuration = 30;

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

export async function GET(request: Request, context: RouteContext) {
  const auth = getNeonAuthServer();
  if (!auth) {
    return NextResponse.json(
      {
        error:
          'Neon Managed Better Auth is not configured. Set NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET in .env.',
      },
      { status: 503 }
    );
  }
  const handlers = auth.handler();
  return handlers.GET(request, context);
}

export async function POST(request: Request, context: RouteContext) {
  const auth = getNeonAuthServer();
  if (!auth) {
    return NextResponse.json(
      {
        error:
          'Neon Managed Better Auth is not configured. Set NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET in .env.',
      },
      { status: 503 }
    );
  }
  const handlers = auth.handler();
  return handlers.POST(request, context);
}
