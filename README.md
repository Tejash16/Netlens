<p align="center">
  <img src="brand/netlens-logo.png" alt="Netlens" width="520" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/run-Docker%20only-2496ed.svg" alt="Docker only" />
  <img src="https://img.shields.io/badge/agent-Rust-dea584.svg" alt="Rust agent" />
  <img src="https://img.shields.io/badge/platform-Windows-0a66c2.svg" alt="Windows" />
</p>

# Netlens

A modern, browser-based API debugging platform — **Charles Proxy / Proxyman / HTTP Toolkit class**, with a Linear/Raycast-grade UI and a cloud-ready backend. Capture, inspect, and **rewrite** HTTP/HTTPS/WebSocket traffic from any app or device, driven entirely from the browser via a local MITM proxy.

## Run it

**Docker Desktop is the only prerequisite.** No Node, no pnpm, no Rust, no Postgres on your machine — the dashboard, the API, the database and the Rust capture agent all run in containers.

```powershell
.\start.ps1
```

That builds everything, starts the stack, detects your LAN IP so the phone-setup panel shows a reachable address, and imports the proxy's root CA into your Windows trust store. First run takes 10–20 minutes (the Rust agent is a release build with LTO); after that it's seconds.

The equivalent raw command, if you'd rather do the CA step yourself:

```powershell
docker compose up -d --build
```

| | |
|---|---|
| Dashboard | <http://localhost:3000> |
| Login | `admin@netlens.local` / `netlens123` |
| API | <http://localhost:4000> (health: `/health`) |
| Proxy | `<this machine>:9090` |
| Root CA | `.netlens\netlens-ca.crt` |

```powershell
docker compose logs -f agent                  # watch captured traffic
docker compose down                           # stop
docker compose --profile tools up -d adminer  # DB browser on :8080
```

## Point something at the proxy

**A browser on this PC** — set its HTTP/HTTPS proxy to `localhost:9090`. `start.ps1` already trusted the CA; restart the browser so it picks it up. Firefox keeps its own certificate store, so it additionally needs `security.enterprise_roots.enabled = true` in `about:config`.

**A phone on the same Wi-Fi:**

1. One-time, from an **admin** PowerShell — Windows blocks inbound 9090 by default:
   ```powershell
   New-NetFirewallRule -DisplayName "Netlens 9090" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 9090
   Get-NetConnectionProfile     # NetworkCategory must be Private, not Public
   ```
2. Phone → Wi-Fi → **Manual proxy** → host = the LAN IP shown in the dashboard sidebar, port = **9090**.
3. Transfer `.netlens\netlens-ca.crt` to the phone and install it.
   *Android:* Settings → Security → Encrypt & credentials → Install a certificate → CA certificate.
   *iOS:* install the profile, then Settings → General → About → **Certificate Trust Settings** → enable full trust.

Note: Android 7+ ignores user-installed CAs for app traffic unless an app opts in. Browser traffic works; arbitrary app interception needs system-level trust or a rooted device.

## Monorepo layout

```
apps/
  web/      Next.js 14 dashboard — the entire UI
  api/      NestJS backend — REST + two realtime WebSocket gateways
  agent/    Rust MITM proxy — cert minting, rule engine, backend uplink
packages/
  shared/   The shared TypeScript contract (Flow, Rule, wire protocol, Zod schemas)
  db/       Prisma schema + client
brand/      SVG sources for the mark; render.mjs regenerates the PNG/ICO
docs/
  ARCHITECTURE.md   Full system design
  LOCAL_SETUP.md    Running the apps natively instead of in containers
```

## Developing

Rebuild just the service you changed — the images are production builds, not bind mounts:

```powershell
docker compose up -d --build api     # or web, or agent
```

The `NEXT_PUBLIC_*` values are compiled into the browser bundle at **image build time**, so changing them needs `docker compose build web`, not just a restart.

To run natively instead (needs Node 20+, pnpm 9, Rust 1.75+, Postgres), see **`docs/LOCAL_SETUP.md`**.

## Tech stack

**Frontend** Next.js · React · TypeScript · Tailwind · shadcn-style UI · Framer Motion · Zustand · TanStack Query · react-virtual
**Backend** Node · NestJS · WebSocket + REST · PostgreSQL · Prisma
**Agent** Rust · Tokio · rustls/rcgen · tokio-tungstenite

## License

[MIT](LICENSE) © Vikhyat24
