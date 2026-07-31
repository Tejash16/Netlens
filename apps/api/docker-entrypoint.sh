#!/bin/sh
# Netlens API container entrypoint. Must stay LF-terminated (see .gitattributes).
set -eu
cd /app

echo "[netlens-api] applying schema (prisma db push)..."
# db push, not `migrate deploy`: packages/db/prisma has no migrations/ directory,
# so migrate deploy is a silent no-op and the API would boot against an empty
# schema and die on the first query. `migrate dev` would prompt interactively.
#   --skip-generate     the client was already generated in the build stage;
#                       regenerating re-downloads engines on every boot
#   --accept-data-loss  no TTY here, so a future destructive schema change would
#                       otherwise turn into a prompt and a crash loop
pnpm --filter @netlens/db exec prisma db push --skip-generate --accept-data-loss

echo "[netlens-api] seeding login user, org, workspace, project, agent, session..."
# Fatal on failure by design. Without the Agent row (id == AGENT_ID) the Rust
# agent cannot pair — agent.gateway closes the socket with 4401 — and without an
# open Session /api/auth/bootstrap returns no sessionId. restart:unless-stopped
# retries if the database was only briefly unavailable.
node apps/api/scripts/seed-full.cjs

echo "[netlens-api] starting NestJS on :${API_PORT:-4000}"
exec node apps/api/dist/main.js
