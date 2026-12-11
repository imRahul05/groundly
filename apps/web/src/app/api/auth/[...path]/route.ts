import { NextResponse } from 'next/server';
import { getNeonAuthServer } from '@/lib/auth/server';

export const maxDuration = 30;

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

type AuthHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

async function proxyAuthRequest(
  method: AuthHttpMethod,
  request: Request,
  context: RouteContext
): Promise<Response> {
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
  return handlers[method](request, context);
}

export async function GET(request: Request, context: RouteContext) {
  return proxyAuthRequest('GET', request, context);
}

export async function POST(request: Request, context: RouteContext) {
  return proxyAuthRequest('POST', request, context);
}

export async function PUT(request: Request, context: RouteContext) {
  return proxyAuthRequest('PUT', request, context);
}

export async function DELETE(request: Request, context: RouteContext) {
  return proxyAuthRequest('DELETE', request, context);
}

export async function PATCH(request: Request, context: RouteContext) {
  return proxyAuthRequest('PATCH', request, context);
}
