FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.26.2 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

ARG API_URL=http://api:4000
ENV API_URL=${API_URL}
ENV NEXT_TELEMETRY_DISABLED=1

RUN pnpm --filter @groundly/shared build && pnpm --filter @groundly/web build

EXPOSE 3000

WORKDIR /app/apps/web
CMD ["pnpm", "start", "-H", "0.0.0.0", "-p", "3000"]
