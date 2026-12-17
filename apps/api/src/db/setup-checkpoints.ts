import { env } from '../config/env.js';
import { roleOf, setupCheckpointSchema } from '../langgraph/jobs/checkpoints.js';

// Explicit one-off setup for the job checkpoint tables (see checkpoints.ts).
const adminUrl = env.MIGRATION_DATABASE_URL || env.DATABASE_URL;

setupCheckpointSchema({ adminUrl, runtimeRole: roleOf(env.DATABASE_URL) })
  .then(() => {
    console.log('Job checkpoint schema is ready.');
  })
  .catch((error: Error) => {
    console.error('Checkpoint setup failed:', error.message);
    process.exit(1);
  });
