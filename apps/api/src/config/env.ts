import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, '../../../..');

dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config({ path: path.resolve(currentDir, '../../.env') });

const DEV_KEY_ENCRYPTION_SECRET =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  API_PUBLIC_URL: z.string().optional().default(''),
  LLAMAPARSE_WEBHOOK_SECRET: z.string().optional().default(''),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://groundly:groundly_dev@localhost:5432/groundly'),
  MIGRATION_DATABASE_URL: z.string().optional().default(''),
  // Neon Managed Better Auth (Google OAuth)
  NEON_AUTH_BASE_URL: z.string().optional().default(''),
  // MCP sign-in through Neon Auth's OAuth provider. MCP_RESOURCE_URL is this
  // API's public /mcp address (defaults to API_PUBLIC_URL + /mcp); tokens must
  // name it as their audience. NEON_AUTH_OAUTH_ISSUER is the issuer Neon puts
  // in those tokens (defaults to NEON_AUTH_BASE_URL). Leave MCP_OAUTH off to
  // accept only Groundly access keys on /mcp.
  MCP_RESOURCE_URL: z.string().optional().default(''),
  NEON_AUTH_OAUTH_ISSUER: z.string().optional().default(''),
  MCP_OAUTH: z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  // Per access key (or MCP sign-in) request limit for /v1 and /mcp.
  ACCESS_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(60),
  // Neon Object Storage (S3-compatible branched buckets)
  AWS_ENDPOINT_URL_S3: z.string().optional().default(''),
  AWS_REGION: z.string().optional().default('us-east-2'),
  AWS_ACCESS_KEY_ID: z.string().optional().default(''),
  AWS_SECRET_ACCESS_KEY: z.string().optional().default(''),
  // Kept as 'verilens-docs': it is the existing bucket that already holds
  // uploaded files. Set NEON_STORAGE_BUCKET to use a differently named bucket.
  NEON_STORAGE_BUCKET: z.string().optional().default('verilens-docs'),
  // Security secret: encrypts vault API keys and signs LlamaParse webhook tokens.
  // The default is for local development only; production refuses to start with it.
  KEY_ENCRYPTION_SECRET: z
    .string()
    .min(32)
    .default(DEV_KEY_ENCRYPTION_SECRET),
  // Optional server-side demo keys (users can override & 1-click delete in Key Vault)
  DEMO_GOOGLE_API_KEY: z.string().optional().default(''),
  DEMO_OPENAI_API_KEY: z.string().optional().default(''),
  DEMO_ANTHROPIC_API_KEY: z.string().optional().default(''),
  DEMO_LLAMA_CLOUD_API_KEY: z.string().optional().default(''),
  DEMO_DEEPGRAM_API_KEY: z.string().optional().default(''),
  // Optional shared keys for the free Nemotron models. Only the free models
  // listed in @groundly/shared (FREE_TIER_MODEL_IDS) run on them. NVIDIA's
  // trial keys are for testing and development, not production use; for a
  // public free tier, prefer DEMO_OPENROUTER_API_KEY with OpenRouter's ":free"
  // models.
  DEMO_NVIDIA_API_KEY: z.string().optional().default(''),
  NVIDIA_API_KEY: z.string().optional().default(''),
  NVIDIA_KEY: z.string().optional().default(''),
  DEMO_OPENROUTER_API_KEY: z.string().optional().default(''),
  // Optional self-hosted OpenAI-compatible server (Ollama, vLLM, LM Studio,
  // LiteLLM), for example http://localhost:11434/v1. Set by whoever runs the
  // API, never by users, so the API only calls addresses its operator chose.
  SELF_HOSTED_LLM_BASE_URL: z
    .string()
    .optional()
    .default('')
    .refine((v) => v === '' || /^https?:\/\/[^\s]+$/.test(v), {
      message: 'SELF_HOSTED_LLM_BASE_URL must be an http(s) URL',
    }),
  // Key for that server, if it needs one. Used for every user.
  SELF_HOSTED_LLM_API_KEY: z.string().optional().default(''),
  // Optional second-stage ranking. When set, questions and candidate passages
  // are sent to Cohere; leave empty to keep everything on the chat provider.
  RERANK_COHERE_API_KEY: z.string().optional().default(''),
  RERANK_MODEL: z.string().optional().default('rerank-v5.0-fast'),
  // Optional external web/URL/docs adapter keys. All are optional: Local
  // Readability, Exa keyless MCP, Jina Reader, and Context7 keyless work with 0 keys.
  EXA_API_KEY: z.string().optional().default(''),
  TAVILY_API_KEY: z.string().optional().default(''),
  FIRECRAWL_API_KEY: z.string().optional().default(''),
  BRAVE_API_KEY: z.string().optional().default(''),
  JINA_API_KEY: z.string().optional().default(''),
  CONTEXT7_API_KEY: z.string().optional().default(''),
  // Burst limit per user, on shared and personal keys alike.
  CHAT_MAX_MESSAGES_PER_MINUTE: z.coerce.number().int().positive().default(20),
  // Per-user daily caps on the shared keys, for work not counted in tokens.
  DEMO_MAX_UPLOADS_PER_DAY: z.coerce.number().int().positive().default(50),
  DEMO_MAX_VOICE_REQUESTS_PER_DAY: z.coerce.number().int().positive().default(100),
  DEMO_MAX_DOCS_PER_USER: z.coerce.number().int().positive().default(50),
  DEMO_MAX_MESSAGES_PER_DAY: z.coerce.number().int().positive().default(250),
  DEMO_MAX_TOKENS_PER_USER: z.coerce.number().int().positive().default(50_000),
  DEMO_LLAMAPARSE_MAX_CREDITS_PER_USER: z.coerce
    .number()
    .int()
    .positive()
    .default(2_000),
  LLAMAPARSE_CREDITS_PER_PAGE: z.coerce.number().int().positive().default(10),
  UPLOAD_DIR: z.string().optional().default(''),
  // Opt-in zero-config local Docker evaluation mode (skips Google OAuth screen).
  // Strictly refused in production or on Vercel.
  LOCAL_DOCKER_SANDBOX: z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
});

export type AppEnv = z.infer<typeof envSchema>;

const parsed = envSchema.parse(process.env);

/**
 * Fails fast in production when a secret is missing or still set to the
 * public development default, instead of silently running with values that
 * anyone reading the repository could use to forge webhook tokens or decrypt
 * stored API keys.
 */
function assertProductionConfig(config: z.infer<typeof envSchema>): void {
  if (
    config.LOCAL_DOCKER_SANDBOX &&
    (config.NODE_ENV === 'production' || Boolean(process.env.VERCEL))
  ) {
    throw new Error(
      '[env] Refusing to start: LOCAL_DOCKER_SANDBOX cannot be enabled in production or on Vercel.'
    );
  }
  if (config.NODE_ENV !== 'production') {
    return;
  }
  const problems: string[] = [];
  if (
    !process.env.KEY_ENCRYPTION_SECRET ||
    config.KEY_ENCRYPTION_SECRET === DEV_KEY_ENCRYPTION_SECRET
  ) {
    problems.push(
      'KEY_ENCRYPTION_SECRET must be set to a private random value (openssl rand -hex 32)'
    );
  }
  if (!config.NEON_AUTH_BASE_URL) {
    problems.push('NEON_AUTH_BASE_URL must be set (Google sign-in via Neon Auth)');
  }
  if (!process.env.DATABASE_URL) {
    problems.push('DATABASE_URL must be set');
  }
  if (problems.length > 0) {
    throw new Error(
      `[env] Refusing to start in production:\n- ${problems.join('\n- ')}`
    );
  }
}

assertProductionConfig(parsed);

export const env: AppEnv = {
  ...parsed,
  API_PUBLIC_URL: parsed.API_PUBLIC_URL.replace(/\/+$/, ''),
  NEON_AUTH_BASE_URL: parsed.NEON_AUTH_BASE_URL.replace(/\/+$/, ''),
  MCP_RESOURCE_URL: parsed.MCP_RESOURCE_URL.replace(/\/+$/, ''),
  NEON_AUTH_OAUTH_ISSUER: parsed.NEON_AUTH_OAUTH_ISSUER.replace(/\/+$/, ''),
  AWS_ENDPOINT_URL_S3: parsed.AWS_ENDPOINT_URL_S3.replace(/\/+$/, ''),
  UPLOAD_DIR: parsed.UPLOAD_DIR || path.resolve(repoRoot, 'uploads'),
};

const PRIVATE_OR_LOCAL_HOST_PATTERN =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|::1|\[::1\]|.*\.local)$/i;

export function isPublicHttpsUrl(candidate: string): boolean {
  if (!candidate) {
    return false;
  }
  try {
    const parsedUrl = new URL(candidate);
    if (parsedUrl.protocol !== 'https:') {
      return false;
    }
    return !PRIVATE_OR_LOCAL_HOST_PATTERN.test(parsedUrl.hostname);
  } catch {
    return false;
  }
}

export function resolveLlamaParseWebhookUrl(): string | null {
  const explicitBase = env.API_PUBLIC_URL;
  const vercelProdHost = (process.env.VERCEL_PROJECT_PRODUCTION_URL ?? '').trim();
  const vercelFallbackBase = vercelProdHost
    ? vercelProdHost.startsWith('http://') || vercelProdHost.startsWith('https://')
      ? vercelProdHost.replace(/\/+$/, '')
      : `https://${vercelProdHost.replace(/\/+$/, '')}`
    : '';

  const baseUrl = explicitBase || vercelFallbackBase;
  if (!isPublicHttpsUrl(baseUrl)) {
    return null;
  }

  return `${baseUrl}/api/webhooks/llamaparse`;
}

export function getLlamaParseWebhookSecret(): string {
  if (env.LLAMAPARSE_WEBHOOK_SECRET.length >= 16) {
    return env.LLAMAPARSE_WEBHOOK_SECRET;
  }
  return crypto
    .createHmac('sha256', env.KEY_ENCRYPTION_SECRET)
    // Fixed derivation label (pre-rename); changing it would rotate the secret.
    .update('verilens:llamaparse-webhook-secret')
    .digest('hex');
}

export function isNeonAuthEnabled(): boolean {
  return env.NEON_AUTH_BASE_URL.length > 0;
}

export function isLocalDockerSandboxEnabled(): boolean {
  return (
    env.LOCAL_DOCKER_SANDBOX &&
    env.NODE_ENV !== 'production' &&
    !process.env.VERCEL
  );
}

export function isNeonStorageEnabled(): boolean {
  return (
    env.AWS_ENDPOINT_URL_S3.length > 0 &&
    env.AWS_ACCESS_KEY_ID.length > 0 &&
    env.AWS_SECRET_ACCESS_KEY.length > 0 &&
    env.NEON_STORAGE_BUCKET.length > 0
  );
}

/**
 * The public address of the MCP endpoint, which OAuth tokens must name as
 * their audience. Empty when it cannot be worked out.
 */
export function resolveMcpResourceUrl(): string {
  if (env.MCP_RESOURCE_URL) {
    return env.MCP_RESOURCE_URL;
  }
  return env.API_PUBLIC_URL ? `${env.API_PUBLIC_URL}/mcp` : '';
}

/** Whether /mcp accepts Neon Auth OAuth tokens as well as access keys. */
export function isMcpOAuthEnabled(): boolean {
  return env.MCP_OAUTH && isNeonAuthEnabled() && resolveMcpResourceUrl().length > 0;
}

/** The issuer Neon Auth writes into OAuth access tokens. */
export function resolveOAuthIssuer(): string {
  return env.NEON_AUTH_OAUTH_ISSUER || env.NEON_AUTH_BASE_URL;
}
