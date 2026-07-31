# Netlens

A browser-based HTTP/HTTPS debugging platform (Charles / Proxyman / HTTP Toolkit class).
A local MITM proxy captures traffic from browsers, apps, and phones, streams it to a
backend, and renders it in a live web dashboard where you can inspect, filter, rewrite
(rules), mock, and set breakpoints on flows.

## Running it — Docker is the primary path

**Everything runs in containers, including the Rust agent.** Docker Desktop is the only
prerequisite; there is no pnpm, cargo, or Postgres on the host.

```powershell
.\start.ps1                       # build + start + detect LAN IP + trust the root CA
docker compose up -d --build      # the same thing, without the CA/LAN-IP steps
docker compose logs -f agent      # watch captured traffic
docker compose down               # stop
docker compose --profile tools up -d adminer   # DB browser on :8080
```

Iterate by rebuilding the one service you touched: `docker compose up -d --build api`.
These are production images, not bind mounts, so a rebuild is required for code changes.

Login: `admin@netlens.local` / `netlens123`. Dashboard :3000, API :4000, proxy :9090.

## Monorepo layout

pnpm + turborepo workspace. Node >= 20, pnpm 9 (repo pins `pnpm@9.6.0`). The repo root
**is** the workspace root — there is no nested subdirectory.

- `apps/web` — **`@netlens/web`** — Next.js 14 (App Router) dashboard. Port **3000**.
  Entry redirects `/` → `/inspect`. State via zustand stores (`stores/`), data via
  `@tanstack/react-query`, live flows over WebSocket (`lib/ws/stream-client.ts`).
- `apps/api` — **`@netlens/api`** — NestJS REST + WebSocket backend. Port **4000**. Auth
  (JWT), workspaces/projects/sessions, flows ingest, rules, mocks, realtime bus. The
  agent connects at `/agent` (`src/gateway/agent.gateway.ts`), browsers at `/stream`.
  `GET /health` is excluded from the global `api` prefix and is the container probe.
- `apps/agent` — **`netlens-agent`** — Rust MITM proxy (the capture engine). Binds
  **`0.0.0.0:9090`**, published from the container so LAN devices can reach it. Mints
  per-host leaf certs from a local root CA; uplinks flows to the API over WS.
- `packages/shared` — **`@netlens/shared`** — TypeScript types/zod schemas shared across
  web + api (`flow.ts`, `rules.ts`, `schemas.ts`).
- `packages/db` — **`@netlens/db`** — Prisma schema + client. Targets Postgres.

Both packages emit **CommonJS** to `dist/` and deliberately have no `"type": "module"`.
`apps/api` is CommonJS and `require()`s them; an ESM entry here reintroduces the
`require(ESM)` interop bug that silently made `prisma` undefined. `apps/web` resolves
`@netlens/shared` through a tsconfig path alias to `src/` and imports it type-only.

## Things that will bite you

- **Agent pairing needs a seeded `Agent` row.** `agent.gateway.ts`'s `onHello` does
  `if (!ok || !agent) close(4401)` — the `!agent` short-circuit makes the dev-fallback
  hash comparison dead code. The agent's persisted `agent-id` must equal the `Agent.id`
  the seed created, which is why `NETLENS_AGENT_ID` is pinned in `docker-compose.yml`
  and pre-written by the agent entrypoint.
- **Two names for one secret.** The Rust agent's clap env is `AGENT_PAIRING_TOKEN`; the
  API and seed script read `AGENT_PAIRING_SECRET`. Compose sets both.
- **`NEXT_PUBLIC_*` are baked at image build time**, so they are compose `build.args`,
  not runtime env, and must be browser-reachable (`localhost:4000`, never `api:4000`).
- **No Prisma migrations exist.** The API entrypoint runs `prisma db push`;
  `migrate deploy` would be a silent no-op.
- **`detect_lan_ip()` reports the container bridge IP.** `AGENT_ADVERTISE_HOST`
  (from `HOST_LAN_IP`, written by `start.ps1`) overrides it so the dashboard's phone
  setup panel shows an address a phone can actually reach.

## Native (non-Docker) development

Needs Node 20+, pnpm 9, Rust 1.75+, and a Postgres. See `docs/LOCAL_SETUP.md`.

```bash
pnpm install
pnpm dev                          # turbo runs every app's dev (dependsOn ^build)
pnpm --filter @netlens/web dev    # dashboard only — renders on mock data, no DB needed
pnpm build / lint / test / typecheck
pnpm db:generate / db:migrate / db:studio
pnpm agent:build                  # cargo build --release
```

Agent CLI:

```bash
netlens-agent start                            # proxy + backend uplink (default)
netlens-agent cert install                     # generate root CA + install into OS trust store
netlens-agent cert export --out ca.pem         # export root CA PEM for manual/phone trust
netlens-agent start --advertise-host 192.168.1.37   # override the LAN IP shown in the UI
```

Natively, the agent data dir (root CA key/cert, agent id) is `%APPDATA%\Netlens\netlens\data`
on Windows. In Docker it is the bind-mounted `./.netlens`.

## Configuration

Copy `.env.example` → `.env`. With the Docker stack, only the `Docker stack` block is
read — `docker-compose.yml` sets the rest per container, because values differ inside
the network (`db:5432`, not `localhost:5432`).

- **Docker**: `HOST_LAN_IP`, `NETLENS_AGENT_ID`, `NETLENS_PAIRING_SECRET`,
  `NETLENS_JWT_SECRET`, `NETLENS_EMAIL`, `NETLENS_PASSWORD`.
- **DB**: `DATABASE_URL`, `DIRECT_URL` (both required — the schema declares `directUrl`).
- **API**: `API_PORT=4000`, `JWT_SECRET`, `CORS_ORIGIN=http://localhost:3000`.
- **Web**: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`.
- **Agent**: `AGENT_PROXY_PORT`, `AGENT_PROXY_HOST`, `AGENT_BACKEND_WS`,
  `AGENT_PAIRING_TOKEN`, `AGENT_DATA_DIR`, `AGENT_ADVERTISE_HOST`.

## Connecting a phone (TLS interception)

1. Phone + this PC on the **same Wi-Fi**. Use the LAN IP shown in the dashboard sidebar.
2. Phone Wi-Fi settings → **Manual proxy** → host = that IP, port = **9090**.
3. Trust the root CA on the phone: transfer `.netlens\netlens-ca.crt`, install it, then
   (Android) enable it under *Settings → Security → Encrypt & credentials → Install a
   certificate → CA certificate*; (iOS) install the profile, then *Settings → General →
   About → Certificate Trust Settings* → enable full trust.
4. Windows Firewall must allow inbound TCP **9090**, and the network profile must be
   **Private**:
   ```powershell
   New-NetFirewallRule -DisplayName "Netlens 9090" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 9090
   ```

Note: Android 7+ ignores user CAs for app traffic unless the app opts into user certs;
system-level trust or a rooted device is needed for arbitrary app interception. Browser
(Chrome) traffic honors user CAs. Firefox uses its own NSS store and needs
`security.enterprise_roots.enabled = true`.
