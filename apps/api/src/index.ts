import { env } from './config/env.js';
import { createApp } from './app.js';
import { initializeDatabase } from './db/setup.js';
import { pool } from './db/client.js';

async function initializeWithRetry(maxAttempts = 5): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await initializeDatabase();
      console.log('[Groundly API] Database schema, pgvector, and RLS verified.');
      return;
    } catch (err) {
      const causeMessage =
        err instanceof Error && err.cause instanceof Error
          ? ` (${err.cause.message})`
          : '';
      const message = `${err instanceof Error ? err.message : 'unknown error'}${causeMessage}`;
      if (attempt < maxAttempts) {
        console.warn(
          `[Groundly API] DB init attempt ${attempt}/${maxAttempts} failed: ${message}. Retrying in 1.5s…`
        );
        await new Promise((resolve) => setTimeout(resolve, 1500));
      } else {
        console.warn(
          `[Groundly API] Could not auto-initialize database on boot (verify DATABASE_URL): ${message}`
        );
      }
    }
  }
}

async function startServer(): Promise<void> {
  await initializeWithRetry();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`[Groundly API] Express server running on http://localhost:${env.PORT}`);
  });

  const shutdown = async (): Promise<void> => {
    server.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

void startServer();
