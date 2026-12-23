import path from 'node:path';
import type { NextConfig } from 'next';

// Inherit monorepo root .env so users only maintain one .env file locally
try {
  process.loadEnvFile(path.resolve(process.cwd(), '../../.env'));
} catch {
  // Root .env is optional (e.g. in production where env vars are injected)
}

const apiOrigin = process.env.API_URL ?? 'http://localhost:4000';

const isDev = process.env.NODE_ENV !== 'production';

/**
 * Scripts stay same-origin, and images cannot load from other hosts, so text
 * smuggled into an answer cannot leak data through an image URL. Connections
 * allow any https/wss host because uploads go straight to the configured
 * object storage and voice goes to Deepgram.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' https: wss:${isDev ? ' http://localhost:* ws:' : ''}`,
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Chat ids are in the URL; do not send them to other sites.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  transpilePackages: ['@groundly/shared'],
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
          // Keep /api/auth/* and /api/updates inside Next.js;
          // proxy all other /api/* endpoints to the Express backend.
          source: '/api/:path((?!auth(?:/|$)|updates(?:/|$)).*)',
          destination: `${apiOrigin}/api/:path`,
        },
      ],
      fallback: [],
    };
  },
};

export default nextConfig;
