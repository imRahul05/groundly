import path from 'node:path';
import type { NextConfig } from 'next';

// Inherit monorepo root .env so users only maintain one .env file locally
try {
  process.loadEnvFile(path.resolve(process.cwd(), '../../.env'));
} catch {
  // Root .env is optional (e.g. in production where env vars are injected)
}

const apiOrigin = process.env.API_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  transpilePackages: ['@verilens/shared'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [
        {
          // Keep /api/auth/* inside Next.js for Neon Managed Better Auth;
          // proxy all other /api/* endpoints to the Express backend.
          source: '/api/:path((?!auth(?:/|$)).*)',
          destination: `${apiOrigin}/api/:path`,
        },
      ],
      fallback: [],
    };
  },
};

export default nextConfig;
