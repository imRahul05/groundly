import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, '../../../..');

dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config({ path: path.resolve(currentDir, '../../.env') });

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://verilens:verilens_dev@localhost:5432/verilens'),
  JWT_SECRET: z
    .string()
    .min(16)
    .default('verilens-dev-jwt-secret-change-before-production-001'),
  KEY_ENCRYPTION_SECRET: z
    .string()
    .min(32)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  DEMO_GOOGLE_API_KEY: z.string().optional().default(''),
  DEMO_OPENAI_API_KEY: z.string().optional().default(''),
  DEMO_ANTHROPIC_API_KEY: z.string().optional().default(''),
  DEMO_LLAMA_CLOUD_API_KEY: z.string().optional().default(''),
  DEMO_DEEPGRAM_API_KEY: z.string().optional().default(''),
  DEMO_MAX_DOCS_PER_USER: z.coerce.number().int().positive().default(10),
  DEMO_MAX_MESSAGES_PER_DAY: z.coerce.number().int().positive().default(40),
  UPLOAD_DIR: z.string().optional().default(''),
});

export type AppEnv = z.infer<typeof envSchema>;

const parsed = envSchema.parse(process.env);

export const env: AppEnv = {
  ...parsed,
  UPLOAD_DIR: parsed.UPLOAD_DIR || path.resolve(repoRoot, 'uploads'),
};
