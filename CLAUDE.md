# Netlens

A browser-based HTTP/HTTPS debugging platform (Charles / Proxyman / HTTP Toolkit class).
A local MITM proxy captures traffic from browsers, apps, and phones, streams it to a
backend, and renders it in a live web dashboard where you can inspect, filter, rewrite
(rules), mock, and set breakpoints on flows.

## Monorepo layout

pnpm + turborepo workspace. Node >= 20, pnpm 9 (repo pins `pnpm@9.6.0`; newer works).

- `apps/web` — **`@netlens/web`** — Next.js 14 (App Router) dashboard. Port **3000**.
  Entry redirects `/` → `/inspect`. State via zustand stores (`stores/`), data via
  `@tanstack/react-query`, live flows over WebSocket (`lib/ws/stream-client.ts`).
- `apps/api` — **NestJS** REST + WebSocket backend. Port **4000**. Auth (JWT),
  workspaces/projects/sessions, flows ingest, rules, mocks, realtime bus. The agent
  connects here at `ws://localhost:4000/agent` (`src/gateway/stream.gateway.ts`).
- `apps/agent` — **`netlens-agent`** — Rust MITM proxy (the capture engine). Listens on
  **`0.0.0.0:9090`** so LAN devices (phones) can point their proxy at this machine.
  Mints per-host leaf certs from a local root CA; uplinks flows to the API over WS.
- `packages/shared` — **`@netlens/shared`** — TypeScript types/zod schemas shared across
  web + api (`flow.ts`, `rules.ts`, `schemas.ts`).
- `packages/db` — **`@netlens/db`** — Prisma schema + client. Targets Postgres.

## Commands (run from `netlens/`)

```bash
pnpm install                      # install all workspaces
pnpm dev                          # turbo: run every app's dev in parallel
pnpm --filter @netlens/web dev        # dashboard only (port 3000) — no DB needed
pnpm build                        # turbo build all
pnpm lint / pnpm test / pnpm typecheck
pnpm db:generate                  # prisma generate
pnpm db:migrate                   # prisma migrate dev  (needs DATABASE_URL)
pnpm db:studio                    # prisma studio
pnpm agent:build                  # cargo build --release  (outputs apps/agent/target/release/netlens-agent.exe)
```

Agent CLI (from `apps/agent/`):

```bash
./target/release/netlens-agent start            # run proxy + backend uplink (default)
./target/release/netlens-agent cert install     # generate root CA + install into OS trust store
./target/release/netlens-agent cert export --out ca.pem   # export root CA PEM for manual/phone trust
```

## Configuration

Copy `.env.example` → `.env`. Key vars:

- **DB**: `DATABASE_URL`, `DIRECT_URL` (Postgres; Supabase or local).
- **API**: `API_PORT=4000`, `JWT_SECRET`, `CORS_ORIGIN=http://localhost:3000`.
- **Web**: `NEXT_PUBLIC_API_URL=http://localhost:4000`, `NEXT_PUBLIC_WS_URL=ws://localhost:4000`.
- **Agent**: `AGENT_PROXY_PORT=9090`, `AGENT_PROXY_HOST=0.0.0.0` (LAN) or `127.0.0.1`
  (loopback only), `AGENT_BACKEND_WS=ws://localhost:4000/agent`, `AGENT_PAIRING_TOKEN`.

Agent data dir (root CA key/cert, agent id) is OS-specific:
`%APPDATA%\Netlens\netlens\data` on Windows.

## Running the full capture stack

The three pieces are independent processes; bring them up in any order:

1. **API** (`pnpm --filter <api> dev`) — requires Postgres running + `pnpm db:migrate` once.
2. **Web** (`pnpm --filter @netlens/web dev`) — the dashboard at http://localhost:3000.
3. **Agent** (`netlens-agent start`) — the proxy on `:9090`. It reconnects to the API uplink
   on its own; capture still works if the API is down (flows just aren't persisted/streamed).

The dashboard is useful on its own (dev/mock); flow persistence + live streaming needs
the API + Postgres.

## Connecting a phone (TLS interception)

1. Phone + this PC on the **same Wi-Fi**. PC LAN IP e.g. `192.168.1.37`.
2. Phone Wi-Fi settings → **Manual proxy** → host = PC IP, port = **9090**.
3. Trust the root CA on the phone: browse to the proxy or transfer `Netlens-CA.crt`,
   install it, then (Android) enable it under *Settings → Security → Encrypt & credentials
   → Install a certificate → CA certificate*; (iOS) install profile, then *Settings →
   General → About → Certificate Trust Settings* → enable full trust.
4. Windows Firewall must allow inbound TCP **9090** on the private network.

Note: Android 7+ ignores user CAs for app traffic unless the app opts into user certs;
system-level trust or a rooted device is needed for arbitrary app interception. Browser
(Chrome) traffic honors user CAs.
