import { env } from './config/env.js';
import { createApp } from './app.js';
import { initializeDatabase } from './db/setup.js';
import { pool } from './db/client.js';

async function startServer(): Promise<void> {
  try {
    await initializeDatabase();
    console.log('[VeriLens API] Database schema, pgvector, and RLS verified.');
  } catch (err) {
    console.warn(
      '[VeriLens API] Could not auto-initialize database on boot (verify DATABASE_URL):',
      err instanceof Error ? err.message : 'unknown error'
    );
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`[VeriLens API] Express server running on http://localhost:${env.PORT}`);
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
