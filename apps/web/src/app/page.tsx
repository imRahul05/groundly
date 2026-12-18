import type { Metadata } from 'next';
import { LandingPage } from '@/components/landing/landing-page';

export const metadata: Metadata = {
  title: 'Groundly · Answers you can verify',
  description:
    'A private document workspace: cited answers grounded in exact pages, tables and versions, with row-level security, atomic versioning, your own model keys, a /v1 API and an MCP server.',
};

export default function Home() {
  return <LandingPage />;
}
