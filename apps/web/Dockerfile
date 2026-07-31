# syntax=docker/dockerfile:1.7
# Netlens dashboard — Next.js 14. Build context is the repo root.
#
# NEXT_PUBLIC_* are inlined into the client bundle by `next build`
# (lib/api/client.ts and lib/ws/stream-client.ts read them at module scope), so
# they are ARGs rather than runtime env. They must be reachable from the user's
# BROWSER — localhost:4000 — never from inside the compose network (api:4000).

FROM node:20-bookworm-slim AS base
RUN npm install -g pnpm@9.6.0
WORKDIR /app

FROM base AS deps
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json     packages/db/
COPY apps/api/package.json        apps/api/
COPY apps/web/package.json        apps/web/
RUN pnpm install --no-frozen-lockfile

FROM deps AS build
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_WS_URL=ws://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL \
    NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json turbo.json ./
COPY packages ./packages
COPY apps/web ./apps/web
# apps/web resolves @netlens/shared through a tsconfig path alias to src/ and
# imports it type-only, so this build is belt-and-braces for any future value
# import rather than a hard requirement.
RUN pnpm --filter @netlens/shared build \
 && pnpm --filter @netlens/web build

FROM base AS run
COPY --from=build /app /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000
CMD ["pnpm", "--filter", "@netlens/web", "start"]
