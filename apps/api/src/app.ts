import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { authRouter } from './routes/auth.js';
import { accountRouter } from './routes/account.js';
import { keysRouter } from './routes/keys.js';
import { documentsRouter } from './routes/documents.js';
import { conversationsRouter } from './routes/conversations.js';
import { chatRouter } from './routes/chat.js';
import { sttRouter } from './routes/stt.js';
import { webhooksRouter } from './routes/webhooks.js';

export function createApp(): express.Express {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
    })
  );
  app.use(cookieParser());

  // Mount signed external webhooks BEFORE express.json() so HMAC verification
  // receives exact raw body bytes and uses a high-throughput webhook limiter.
  const webhookLimiter = rateLimit({
    windowMs: 60_000,
    limit: 1000,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api/webhooks', webhookLimiter, webhooksRouter);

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
      service: 'verilens-api',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/account', accountRouter);
  app.use('/api/keys', keysRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/conversations', conversationsRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/stt', sttRouter);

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
