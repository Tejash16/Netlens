<p align="center">
  <img src="brand/netlens-logo.png" alt="Netlens" width="520" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-3c873a.svg" alt="Node >= 20" />
  <img src="https://img.shields.io/badge/agent-Rust-dea584.svg" alt="Rust agent" />
  <img src="https://img.shields.io/badge/platform-Windows-0a66c2.svg" alt="Windows" />
</p>

# Netlens

A modern, browser-based API debugging platform — **Charles Proxy / Proxyman / HTTP Toolkit class**, with a Linear/Raycast-grade UI and a cloud-ready backend. Capture, inspect, and **rewrite** HTTP/HTTPS/WebSocket traffic from any app or device, driven entirely from the browser via a lightweight local desktop agent.

> **Status:** production-grade scaffold + full architecture. The traffic-manipulation subsystem (breakpoints, rewrite rules, mocking) is the priority and is built deepest. See `docs/ARCHITECTURE.md` for the complete design (all 10 deliverables).

## Monorepo layout

```
apps/
  web/      Next.js 14 dashboard — the entire UI (renders on seeded data, no backend needed)
  api/      NestJS backend — REST + two realtime WebSocket gateways + manipulation subsystem
  agent/    Rust desktop agent — local MITM proxy, rule engine, CA, backend uplink
packages/
  shared/   The shared TypeScript contract (Flow, Rule, wire protocol, Zod schemas)
  db/       Prisma schema + client
docs/
  ARCHITECTURE.md   Full system design (system architecture → plugin system)
```

Each app has its own README with run commands and a module map.

## Run it (Windows, one click)

Double-click **`START-NETLENS.bat`** the first time — it installs, builds, seeds a
login + live session, and starts everything. After that, run **`create-shortcut.bat`**
once and use the **Netlens** desktop icon (or `Netlens.vbs`): services start hidden
and the dashboard opens in its own borderless window — no terminals. See
**`docs/LAUNCHERS.md`**. Login: `admin@netlens.local` / `netlens123`.

## Quick start (100% local)

Runs entirely on your machine — no cloud. Full guide: **`docs/LOCAL_SETUP.md`**.

```bash
pnpm install

# database — Postgres in Docker (or install Postgres natively)
cp .env.example .env
docker compose up -d                 # Postgres :5432 + Adminer :8080
pnpm --filter @netlens/db generate && pnpm --filter @netlens/db migrate

# run everything (web :3000, api :4000)
pnpm dev

# the Rust agent (separate terminal; needs cargo, runs on the host)
cd apps/agent && cargo run -- cert install && cargo run -- --pairing-token local-dev-pairing-secret
```

The dashboard renders fully against seeded mock data **without** the backend, database, or agent running — just `pnpm --filter @netlens/web dev` and open `http://localhost:3000`.

Prerequisites: **Node 20+**, **pnpm 9+**, **Docker** (or native Postgres 14+), and **Rust 1.75+** for the agent. `docker compose --profile full up --build` runs web + api + db all in containers.

## Tech stack

**Frontend** Next.js · React · TypeScript · Tailwind · shadcn-style UI · Framer Motion · Zustand · TanStack Query · react-virtual
**Backend** Node · NestJS · WebSocket + REST · PostgreSQL · Prisma
**Agent** Rust · Tokio · rustls/rcgen · tokio-tungstenite
**Deploy** Vercel (web) · Railway/Fly.io (api) · Supabase (Postgres + storage)

## What's built vs. what's next

Built: the shared contract, full DB schema, the backend (auth/RBAC, capture ingest, realtime gateways, the complete rules/mocks/breakpoint subsystem with tests), the agent (wire models, rule engine + tests, certificate authority, uplink, proxy pipeline), and the entire UI (virtualized inspector, request detail, JSON viewer, visual rule builder, breakpoint modal, mocks, command palette).

Working end-to-end today: live capture from a browser/phone through the agent, streamed to the dashboard over WebSocket, with click-to-arm breakpoints (edit a held request/response before it reaches the device) and rewrite rules. Next (see the roadmap in `docs/ARCHITECTURE.md`): protocol breadth (H2/H3/WS/gRPC/SSE), collaboration/cloud, and AI features.

## License

[MIT](LICENSE) © Vikhyat24
