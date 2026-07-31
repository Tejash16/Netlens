# syntax=docker/dockerfile:1.7
# Netlens API — NestJS + Prisma. Monorepo-aware; build context is the repo root.
#
# node:20-bookworm-slim rather than node:20-alpine is deliberate: Prisma 5.x has
# well-known OpenSSL detection failures against Alpine's musl engine target,
# while Debian bookworm is glibc + OpenSSL 3.0, its best-tested target. Building
# and running on the SAME base image means `prisma generate` auto-detects the
# right engine, so schema.prisma needs no binaryTargets line.

FROM node:20-bookworm-slim AS base
# openssl: the slim images omit it, and without libssl present Prisma cannot
# resolve the engine name and silently falls back to the wrong one.
# npm i -g pnpm rather than corepack prepare: corepack's signature verification
# against newer registry keys is a known failure mode on older Node base images.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@9.6.0
WORKDIR /app

# ---- deps ----
# Every workspace package.json plus the lockfile, so pnpm can build the full
# project graph and resolve the workspace:* links.
FROM base AS deps
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json     packages/db/
COPY apps/api/package.json        apps/api/
COPY apps/web/package.json        apps/web/
RUN pnpm install --no-frozen-lockfile

# ---- build ----
# Order matters: db's build runs `prisma generate` first (the API's types depend
# on the generated client), and the API imports @netlens/shared's emitted dist.
FROM deps AS build
COPY tsconfig.base.json turbo.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm --filter @netlens/shared build \
 && pnpm --filter @netlens/db build \
 && pnpm --filter @netlens/api build

# ---- run ----
FROM base AS run
# devDependencies are intentionally kept: the entrypoint shells out to the Prisma
# CLI. NODE_ENV is set only here — setting it before `pnpm install` would skip
# devDependencies and take nest, typescript and prisma with it.
COPY --from=build /app /app
COPY apps/api/docker-entrypoint.sh /usr/local/bin/netlens-api-entrypoint
RUN chmod +x /usr/local/bin/netlens-api-entrypoint
ENV NODE_ENV=production
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/netlens-api-entrypoint"]
