import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { UPDATE_CATEGORIES } from '@/lib/updates-parser';
import { loadUpdatesFeed } from '@/lib/updates-server';

const updatesQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(20).default(4),
  category: z
    .enum([
      UPDATE_CATEGORIES.ALL,
      UPDATE_CATEGORIES.NEW,
      UPDATE_CATEGORIES.IMPROVED,
      UPDATE_CATEGORIES.FIXED,
      UPDATE_CATEGORIES.PERFORMANCE,
      UPDATE_CATEGORIES.SECURITY,
    ])
    .default(UPDATE_CATEGORIES.ALL),
});

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const parsed = updatesQuerySchema.safeParse({
    offset: searchParams.get('offset') ?? undefined,
    limit: searchParams.get('limit') ?? undefined,
    category: searchParams.get('category') ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid updates query parameters' },
      { status: 400 }
    );
  }

  const feed = await loadUpdatesFeed(parsed.data);
  return NextResponse.json(feed, {
    headers: {
      'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
    },
  });
}
