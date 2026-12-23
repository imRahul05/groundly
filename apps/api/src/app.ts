import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { accountRouter } from './routes/account.js';
import { keysRouter } from './routes/keys.js';
import { documentsRouter } from './routes/documents.js';
import { conversationsRouter } from './routes/conversations.js';
import { chatRouter } from './routes/chat.js';
import { jobsRouter } from './routes/jobs.js';
import { sttRouter } from './routes/stt.js';
import { webhooksRouter } from './routes/webhooks.js';
import { accessKeysRouter } from './routes/access-keys.js';
import { v1Router } from './routes/v1.js';
import { mcpRouter, protectedResourceMetadata } from './routes/mcp.js';

export function createApp(): express.Express {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());

  // Other apps and MCP clients call /v1 and /mcp from anywhere with a bearer
  // key, never with cookies, so these allow any origin without credentials.
  const publicCors = cors({
    origin: '*',
    credentials: false,
    exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'],
  });
  const appCors = cors({
    origin: env.FRONTEND_URL,
    credentials: true,
  });
  const publicPrefixes = ['/v1', '/mcp', '/.well-known/oauth-protected-resource'];
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isPublic = publicPrefixes.some(
      (prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`)
    );
    (isPublic ? publicCors : appCors)(req, res, next);
  });

  // Mount signed external webhooks BEFORE express.json() so HMAC verification
  // receives exact raw body bytes and uses a high-throughput webhook limiter.
  const webhookLimiter = rateLimit({
    windowMs: 60_000,
    limit: 1000,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api/webhooks', webhookLimiter, webhooksRouter);

  // Chat accepts optional base64 image attachments (up to 4 images); keep 2mb elsewhere.
  app.use('/api/chat', express.json({ limit: '16mb' }));
  app.use(express.json({ limit: '2mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', apiLimiter);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'groundly-api',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/account', accountRouter);
  app.use('/api/keys', keysRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/conversations', conversationsRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/stt', sttRouter);
  app.use('/api/access-keys', accessKeysRouter);

  // Groundly as a service: the REST API and the MCP server, both
  // authenticated with Groundly access keys (and, on /mcp, optional OAuth).
  // A per-address limit before the key is checked, on top of the per-key one.
  const serviceLimiter = rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/v1', serviceLimiter, v1Router);
  app.use('/mcp', serviceLimiter, mcpRouter);
  app.get('/.well-known/oauth-protected-resource', protectedResourceMetadata);
  app.get('/.well-known/oauth-protected-resource/mcp', protectedResourceMetadata);

  app.use(
    (
      err: Error & { status?: number; code?: string },
      _req: Request,
      res: Response,
      _next: NextFunction
    ) => {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Uploaded file exceeds the 20 MB limit.' });
        return;
      }
      const status = err.status ?? 500;
      const message =
        status >= 500 && env.NODE_ENV === 'production'
          ? 'Internal server error'
          : err.message || 'Internal server error';
      res.status(status).json({ error: message });
    }
  );

  return app;
}
