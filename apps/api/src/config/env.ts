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
  MIGRATION_DATABASE_URL: z.string().optional().default(''),
  // Neon Managed Better Auth (Google OAuth)
  NEON_AUTH_BASE_URL: z.string().optional().default(''),
  // Neon Object Storage (S3-compatible branched buckets)
  AWS_ENDPOINT_URL_S3: z.string().optional().default(''),
  AWS_REGION: z.string().optional().default('us-east-2'),
  AWS_ACCESS_KEY_ID: z.string().optional().default(''),
  AWS_SECRET_ACCESS_KEY: z.string().optional().default(''),
  NEON_STORAGE_BUCKET: z.string().optional().default('verilens-docs'),
  // Security secrets
  JWT_SECRET: z
    .string()
    .min(16)
    .default('verilens-dev-jwt-secret-change-before-production-001'),
  KEY_ENCRYPTION_SECRET: z
    .string()
    .min(32)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  // Optional server-side demo keys (users can override & 1-click delete in Key Vault)
  DEMO_GOOGLE_API_KEY: z.string().optional().default(''),
  DEMO_OPENAI_API_KEY: z.string().optional().default(''),
  DEMO_ANTHROPIC_API_KEY: z.string().optional().default(''),
  DEMO_LLAMA_CLOUD_API_KEY: z.string().optional().default(''),
  DEMO_DEEPGRAM_API_KEY: z.string().optional().default(''),
  DEMO_MAX_DOCS_PER_USER: z.coerce.number().int().positive().default(50),
  DEMO_MAX_MESSAGES_PER_DAY: z.coerce.number().int().positive().default(250),
  UPLOAD_DIR: z.string().optional().default(''),
});

export type AppEnv = z.infer<typeof envSchema>;

const parsed = envSchema.parse(process.env);

export const env: AppEnv = {
  ...parsed,
  NEON_AUTH_BASE_URL: parsed.NEON_AUTH_BASE_URL.replace(/\/+$/, ''),
  AWS_ENDPOINT_URL_S3: parsed.AWS_ENDPOINT_URL_S3.replace(/\/+$/, ''),
  UPLOAD_DIR: parsed.UPLOAD_DIR || path.resolve(repoRoot, 'uploads'),
};

export function isNeonAuthEnabled(): boolean {
  return env.NEON_AUTH_BASE_URL.length > 0;
}

export function isNeonStorageEnabled(): boolean {
  return (
    env.AWS_ENDPOINT_URL_S3.length > 0 &&
    env.AWS_ACCESS_KEY_ID.length > 0 &&
    env.AWS_SECRET_ACCESS_KEY.length > 0 &&
    env.NEON_STORAGE_BUCKET.length > 0
  );
}
