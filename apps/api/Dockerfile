FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.26.2 --activate
WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --frozen-lockfile

# Copy shared + API sources and compile TypeScript
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN pnpm --filter @groundly/shared build && pnpm --filter @groundly/api build

EXPOSE 4000

# Express API auto-initializes schema/pgvector/RLS with retry on boot
CMD ["node", "apps/api/dist/index.js"]
