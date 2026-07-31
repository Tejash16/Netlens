# Optional container for the NestJS backend (docker compose --profile full).
# Monorepo-aware: builds @netlens/shared, @netlens/db, and @netlens/api from the repo root.
# Context must be the repo root (see docker-compose.yml).

FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.6.0 --activate
WORKDIR /app

# ---- deps ----
FROM base AS deps
COPY pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile=false

# ---- build ----
FROM deps AS build
COPY . .
RUN pnpm --filter @netlens/db generate \
 && pnpm --filter @netlens/api build

# ---- run ----
FROM base AS run
ENV NODE_ENV=production
COPY --from=build /app /app
EXPOSE 4000
# Apply migrations then start (safe to re-run; no-op if already applied).
CMD ["sh", "-c", "pnpm --filter @netlens/db exec prisma migrate deploy && node apps/api/dist/main.js"]
