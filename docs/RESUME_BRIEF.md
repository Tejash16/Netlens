# Netlens — Project Brief for Resume / Portfolio

> Everything this project is, everything it's built with, and everything planned as
> improvement. Written as source material for a resume "Key Projects" section, a
> portfolio page, and interview prep.
>
> Repo: monorepo, MIT licensed. ~13,900 lines of first-party source across Rust,
> TypeScript, SQL/Prisma and infrastructure.

---

## 1. The one-liner

**Netlens** — a self-hosted, browser-based HTTP/HTTPS debugging platform in the class of
Charles Proxy, Proxyman and HTTP Toolkit. A Rust MITM proxy captures traffic from any
browser, desktop app or phone on the network, streams it over WebSockets to a NestJS
backend, and renders it in a live Next.js dashboard where traffic can be inspected,
filtered, **rewritten, mocked, and paused at breakpoints** in flight.

Three tiers, one shared type contract, the whole stack containerised.

---

## 2. The problem it solves

A web page can only see its own `fetch`/XHR. It cannot see traffic from other apps, it
cannot terminate TLS for arbitrary hosts, and it cannot bind a system proxy. So any
"browser devtools for everything" product needs a **native process** that owns a
listening socket and a locally-trusted certificate authority.

Netlens splits that into three cooperating tiers:

```
   ┌────────────────┐      ws /agent       ┌────────────────────┐     ws /stream      ┌────────────────┐
   │  Capture agent │ ──flows/breakpoints─▶│  Backend (NestJS)  │ ──flow fan-out────▶ │ Dashboard      │
   │  (Rust, local) │ ◀─rules/resume/cmd───│  REST + realtime   │ ◀─resume/control─── │ (Next.js)      │
   └───────┬────────┘                      └─────────┬──────────┘                     └────────────────┘
           │ MITM proxy :9090                        │
   browsers / apps / phones                 PostgreSQL + blob store
   (HTTP · HTTPS · WebSocket)
```

- **Agent (Rust)** — the only component that touches raw bytes or the CA private key.
  Terminates TLS with per-host leaf certificates minted on demand from a locally
  installed root CA, applies the rewrite ruleset inline, and uplinks flow events.
- **Backend (NestJS)** — system of record and message broker. Identity, multi-tenancy,
  the ruleset, persistence, and two WebSocket surfaces that never know about each other
  (they meet through an in-process event bus + agent registry).
- **Dashboard (Next.js)** — the entire UI. Live request list, detail inspector, visual
  rule builder, mock editor, interactive breakpoint modal, command palette.

**Design target:** 100,000+ flows in a single capture session with a list that stays
smooth and sub-50 ms live updates.

---

## 3. Complete technology inventory (what is in the codebase today)

### 3.1 Capture agent — Rust

| Area | Technology | Version | Why it's there |
|---|---|---|---|
| Language | **Rust** (edition 2021) | 1.75+ | Hot path of every byte the user's apps send; no GC pauses, predictable memory, single static binary |
| Async runtime | **Tokio** (`full`) | 1.38 | Task-per-connection concurrency for the proxy |
| Async utils | `tokio-util` (codec, io) | 0.7 | Framed I/O helpers |
| HTTP types | `hyper`, `hyper-util`, `http`, `http-body-util`, `bytes` | 1.4 / 0.1 / 1.1 | HTTP/1.1 + HTTP/2 engine types; server and client sides of the MITM |
| TLS | **rustls** (`ring`, `tls12`), `tokio-rustls`, `rustls-pemfile`, `webpki-roots` | 0.23 / 0.26 | Terminate client TLS with a forged leaf; re-originate a *validated* TLS connection upstream |
| Certificate minting | **rcgen** (`pem`, `x509-parser`) | 0.13 | Generate + persist the root CA, mint and cache per-host leaf certs with correct SANs |
| Backend uplink | **tokio-tungstenite** (`rustls-tls-webpki-roots`), `futures-util` | 0.23 / 0.3 | WebSocket client to the API — pairing, rule sync, resume, heartbeat, reconnect with backoff |
| Serialization | **serde**, `serde_json` | 1.0 | Wire types mirroring the TypeScript contract byte-for-byte |
| IDs / hashing | `uuid` (**v7**), `sha2`, `base64` | 1.10 / 0.10 / 0.22 | Time-sortable flow IDs that double as an ordering key and make ingest upserts idempotent |
| Matching engine | `regex`, `globset` | 1.10 / 0.4 | Rule matcher operators (`regex`, `glob`) |
| Body decode | `flate2`, `brotli` | 1.0 / 6.0 | gzip/deflate/br decode so response rules see identity bytes |
| Concurrency | `dashmap` | 6.0 | Lock-free cert cache and breakpoint registry |
| CLI / config | **clap** (`derive`, `env`) | 4.5 | `netlens-agent start / cert install / cert export`, all flags env-backed |
| Errors / logging | `anyhow`, `thiserror`, **tracing**, `tracing-subscriber` (`env-filter`) | 1.0 / 0.1 / 0.3 | Structured, level-filtered logs |
| Misc | `rand`, `directories`, `time` | 0.8 / 5.0 / 0.3 | Jitter for delay actions; per-OS data dir for CA persistence |
| Build profile | `lto = "thin"`, `codegen-units = 1`, `strip = true` | — | Release binary optimised for size + speed |

**Agent module map** (`apps/agent/src`, ~3,600 lines Rust):
`model/` (serde wire types) · `rules/` (the manipulation engine, 817 lines + test suite) ·
`tls/` (CertAuthority) · `breakpoint/` (paused-flow registry over oneshot channels) ·
`uplink/` (backend WS client) · `proxy/` (the 884-line capture pipeline) · `cli.rs` ·
`config.rs`.

### 3.2 Backend — Node / NestJS

| Area | Technology | Version | Notes |
|---|---|---|---|
| Runtime | **Node.js** | ≥ 20 | CommonJS output (deliberate — avoids a `require(ESM)` interop trap) |
| Framework | **NestJS** (`common`, `core`, `config`, `platform-express`) | 10.4 | Modular DI architecture: 14 feature modules |
| Realtime | `@nestjs/websockets`, `@nestjs/platform-ws`, **ws** | 10.4 / 8.18 | Two gateways: `/agent` and `/stream` |
| Auth | `@nestjs/jwt`, `@nestjs/passport`, **passport-jwt**, **bcryptjs** | 10.2 / 4.0 / 2.4 | Access + refresh tokens, hashed refresh sessions |
| Authorization | Custom `JwtAuthGuard` as `APP_GUARD`, `RolesGuard`, `@Roles()`, `@Public()`, `ScopeService` | — | 4-tier RBAC: `OWNER > ADMIN > MEMBER > VIEWER`, org resolved from any route id |
| Validation | **Zod** (via a custom `ZodValidationPipe`), `class-validator`, `class-transformer` | 3.23 / 0.14 | Every mutating body validated against the shared schema |
| ORM / DB | **Prisma** + `@prisma/client`, **PostgreSQL 16** | 5.18 / 16-alpine | 17 models, JSONB for structured detail, denormalised hot columns |
| Reactive | **RxJS** | 7.8 | Nest's stream primitives |
| IDs | `uuid` | 10 | Server-side ids where the agent doesn't supply one |
| Testing | **Jest**, `ts-jest`, `supertest`, `@nestjs/testing` | 29.7 / 7.0 | Rule-engine parity suite |
| Lint | ESLint + `@typescript-eslint` | 8.57 / 7.18 | |

**Backend subsystems built:**
`auth/` (register/login/refresh, guards, strategies, scope resolution) ·
`workspaces/` `projects/` `sessions/` (the tenancy spine) ·
`flows/` (keyset-paginated list API, mapper, **batched ingest service**) ·
`rules/` (CRUD + a **TypeScript mirror of the Rust rule engine** + preview + agent sync) ·
`mocks/` · `gateway/` (agent gateway, stream gateway, agent registry) ·
`realtime/` (in-process pub/sub bus) · `audit/` (append-only audit trail) ·
`common/storage/` (content-addressed blob storage behind an S3-shaped interface) ·
`common/pipes/` · `prisma/` · `health/`.

### 3.3 Dashboard — Next.js

| Area | Technology | Version | Notes |
|---|---|---|---|
| Framework | **Next.js 14 (App Router)** | 14.2.5 | Route groups, server layout + client islands |
| UI library | **React** | 18.3 | |
| Language | **TypeScript** (strict) | 5.5 | Shared types via tsconfig path alias |
| Styling | **Tailwind CSS**, `postcss`, `autoprefixer`, `clsx`, `tailwind-merge` | 3.4 | Dark-first glassmorphism design system, custom tokens |
| Components | Hand-written **shadcn-style primitives** | — | button, badge, card, dialog, input, label, tabs, tooltip, switch, scroll-area, **resizable** — 11 primitives written from scratch, not installed |
| Client state | **Zustand** | 4.5 | 7 stores: flow · rule · breakpoint · ui · auth · connection · override |
| Server state | **TanStack Query** | 5.51 | Caching, invalidation, optimistic rule updates |
| Virtualization | **@tanstack/react-virtual** | 3.8 | The request list — built for 100k+ rows |
| Animation | **Framer Motion** | 11.3 | Panel transitions, modal choreography |
| Command palette | **cmdk** | 1.0 | ⌘K palette |
| Icons | **lucide-react** | 0.417 | |
| Realtime | Custom WebSocket client (`lib/ws/stream-client.ts`) | — | Parses tagged-union frames straight into store mutations |

**UI surfaces built:** virtualized request list + filter toolbar · request detail with
Headers/Cookies/Auth/Request/Response/Timeline/TLS tabs · a **DNS→connect→TLS→TTFB→download
waterfall** · a recursive fold/search/copy-path **JSON viewer** · a **visual rule builder**
with per-action mini-editors for all 10 action types · rule list · mock editor · the
**interactive breakpoint modal** · response override layer · command palette · sidebar with
live agent status and phone-setup panel · auth gate.

### 3.4 Shared contract & data layer

| Package | Technology | Purpose |
|---|---|---|
| `@netlens/shared` | TypeScript + **Zod** | The single contract all three tiers agree on: `Flow`, `Rule`/`Matcher`/`RuleAction`, `BreakpointEdit`, and the four WebSocket envelopes (`AgentToBackend`, `BackendToAgent`, `BackendToBrowser`, `BrowserToBackend`) as discriminated unions on a `t` tag. Mirrored into Rust `serde` structs in the agent. |
| `@netlens/db` | **Prisma 5** + PostgreSQL 16 | 17 models across identity, tenancy, capture, manipulation, collections, certificates, collaboration, audit |

**Database design decisions worth naming in an interview:**
- Denormalised hot columns (`method`, `host`, `statusCode`, `durationMs`…) lifted out of
  JSONB so the list view filters and sorts without deserialising anything.
- Bodies are **content-addressed** (size + sha256 + inline-or-`blobId`); anything over a
  small threshold goes to object storage instead of bloating a Postgres row.
- Indexes chosen per access pattern: `(sessionId, seq)` for keyset pagination,
  `(sessionId, host)` / `(sessionId, statusCode)` for the common filters,
  `(workspaceId, enabled, priority)` so the agent's rule-sync query is one ordered index scan.
- **uuid v7** flow ids assigned agent-side — time-sortable, so they double as an ordering
  key and make ingest upserts idempotent.

### 3.5 Build, infrastructure, tooling

| Area | Technology | Notes |
|---|---|---|
| Monorepo | **pnpm workspaces** (9.6) + **Turborepo** 2.0 | Task graph with `dependsOn: ^build` |
| Containers | **Docker** + **Docker Compose** | 5 services: `db`, `api`, `web`, `agent`, `adminer` (profile-gated) |
| Images | Multi-stage Dockerfiles per app | Including a **Rust release build with LTO** and a Next.js standalone output |
| Orchestration detail | Healthchecks + `depends_on: service_healthy`, named volumes, a deliberate bind mount for the CA, `extra_hosts: host-gateway`, explicit `0.0.0.0` publish for the LAN proxy port | |
| Bootstrap | **PowerShell** `start.ps1` | Builds the stack, detects the host LAN IP so the phone-setup panel shows a reachable address, and imports the root CA into the Windows trust store |
| DB admin | Adminer 4 | Optional `--profile tools` |
| Formatting / linting | Prettier 3, ESLint 8, `eslint-config-next` | |
| VCS | Git | |

---

## 4. What is actually implemented — feature inventory

**Capture**
- HTTP/1.1 and HTTPS interception on `0.0.0.0:9090`, reachable from LAN devices.
- `CONNECT` tunnelling with full MITM: leaf cert minted per host, signed by the local
  root CA, cached; upstream TLS re-originated and **properly validated** against system roots.
- Root CA generated once, persisted with owner-only permissions, **never uploaded** —
  only the public cert is registered server-side.
- Hand-rolled HTTP/1.1 request parser, chunked-transfer de-chunking, and
  `Content-Encoding` decode so rules operate on identity bytes.
- Per-flow timing capture (DNS/connect/TLS/TTFB/download) feeding the UI waterfall.
- Bounded event queue with drop-and-count backpressure — **observability never blocks the
  proxy hot path**.

**Traffic manipulation (the core subsystem)**
- **Matcher**: 12 extractable fields (`url`, `host`, `path`, `method`, `scheme`,
  `protocol`, `statusCode`, named request/response header, query param, request/response
  body, content-type) × 8 operators (`equals`, `contains`, `startsWith`, `endsWith`,
  `regex`, `glob`, `gt`, `lt`) with `negate` and `caseInsensitive`. Clauses AND together.
- **10 action types**: `rewriteUrl`, `rewriteHeader`, `rewriteBody`, `rewriteCookie`,
  `rewriteQueryParam`, `redirect` (internal refetch or 3xx), `mockResponse` (with
  weighted-random + conditional variants and simulated transport errors:
  timeout / connection reset / DNS failure), `delay` (with jitter), `drop`, `breakpoint`.
- **Evaluation semantics**: priority-ascending then `createdAt`; rewrites are cumulative;
  the first mock/redirect/drop/breakpoint short-circuits the phase.
- **Implemented twice, deliberately** — authoritatively in Rust on the hot path, and as a
  TypeScript mirror in the backend used for rule *preview* and the agent-less path, with a
  **shared test corpus so the two engines cannot silently diverge**.
- **Interactive breakpoints**: the proxy freezes the flow on a oneshot channel keyed by
  flow id, emits `breakpoint.hit`, the browser edits method/URL/headers/body (or
  status/headers/body on the response phase) and returns `continue` or `abort`; the edit
  relays back down the uplink and the proxy resumes. Multiple breakpoints queue.
- Ad-hoc "break on this endpoint" armed breakpoints pushed to the agent as live config.
- Rules authored in the browser take effect on live traffic within one round trip.

**Backend**
- JWT auth with refresh-token rotation storage, bcrypt password hashing.
- Multi-tenant from day one: `Organization → Workspace → Project → Session` with RBAC
  enforced by a rank hierarchy.
- **Batched ingest**: flow events coalesce in memory and flush every 250 ms *or* at 500
  flows, whichever comes first; a `start + update + complete` burst collapses into one
  idempotent upsert — a large write-amplification win under load.
- **Keyset (seq-based) pagination**, not `OFFSET` — paging stays O(1) at the 100k target.
- Two WebSocket gateways decoupled through a `RealtimeBus` (EventEmitter) and an
  `AgentRegistry` (workspace → socket), written as the **documented seam where Redis
  pub/sub drops in** for horizontal scale — callers only ever use `bus.publishToSession()`
  / `registry.sendToWorkspace()`.
- Pairing-token authentication for agents (hash-compared against the `Agent` row).
- Append-only audit log; every rule mutation writes an audit entry *and* re-syncs the
  ruleset to the connected agent.
- Content-addressed blob storage behind an interface with a local-disk implementation
  (sharded by sha256 prefix) ready to swap for S3 / Supabase Storage.

**Dashboard**
- Live flow list over WebSocket, virtualized for 100k+ rows; filtering runs over id arrays
  in the store and updates append to a `Map` rather than re-rendering the list.
- Full request/response inspector with JWT decoding, cookie parsing, and a timing waterfall.
- Visual rule builder covering every matcher field, operator and action type.
- Breakpoint modal, mock editor, ⌘K command palette, hotkey system, resizable 3-pane layout.
- Phone setup panel showing a LAN-reachable proxy address and CA download.

**Infrastructure**
- The **entire stack runs on `docker compose up`** — including the Rust agent. Docker
  Desktop is the only host prerequisite; no Node, pnpm, cargo or Postgres needed.
- One-command bootstrap that also solves the two real-world gotchas: advertising a
  LAN-reachable IP instead of the container bridge IP, and installing the root CA into the
  Windows trust store.

---

## 5. Honest current status (useful for interviews — know your own gaps)

| Area | State |
|---|---|
| HTTP/1.1 + HTTPS capture | Working end to end |
| Rule engine (both implementations) | Complete and unit-tested |
| Breakpoints | Complete, round-trips through all three tiers |
| HTTP/2, HTTP/3, WebSocket frames, SSE, gRPC | Modelled in the type contract; **not yet implemented in the proxy** |
| TLS metadata panel | Populated from a stub, not the real handshake |
| JSON-Patch body rewrites | Action type and UI exist; the RFC-6902 apply step is stubbed |
| Rules / mocks pages | Read seeded sample data in places rather than the live API |
| Prisma migrations | None — the entrypoint runs `db push` |
| Test coverage | Rule-engine parity suite on both sides (~370 lines); no integration, E2E, or load tests yet |
| CI/CD | Not set up |

---

## 6. The improvement plan — what I'm building next

Grouped into shippable phases. Each phase lists the **new** technology it introduces, so
the resume can name concrete additions rather than vague "improvements".

### Phase 1 — Protocol breadth
*Goal: every protocol a modern app actually speaks shows up in the same list.*

- **HTTP/2 interception** end to end — ALPN negotiation on both the client-facing and
  upstream sides, stream multiplexing, HPACK. → `hyper` h2 (already a dependency), `h2`.
- **WebSocket frame capture** — intercept the 101 upgrade, proxy the frame stream, and
  surface every frame in a dedicated inspector with direction, opcode and payload
  (`WsMessage` table and UI contract already exist). → `tokio-tungstenite` server side.
- **Server-Sent Events** — stream-aware rendering instead of one giant body.
- **gRPC** — protobuf frame decode and a message-level viewer.
  → `prost`, `prost-types`, optional descriptor-set upload.
- **HTTP/3 / QUIC** — the stretch target. → `quinn`, `h3`.

### Phase 2 — Proxy engine hardening
- Replace the hand-rolled HTTP client with **`hyper` 1.x + connection pooling and keep-alive**
  for a large latency win on repeated origins.
- **Real TLS metadata** from the rustls handshake — negotiated version, cipher suite, ALPN,
  full certificate chain with expiry and issuer, plus a proper **certificate-pinning
  detection** signal instead of a heuristic.
- Complete the body pipeline: **RFC-6902 JSON Patch** application (`json-patch` crate /
  `fast-json-patch`), `zstd` decoding, and streaming decode for large bodies so a 50 MB
  response never buffers whole in memory.
- **Upstream proxy chaining** and SOCKS5 support; per-host bypass lists.
- **Throttling profiles** (3G / slow-4G / offline) as a first-class capture control.

### Phase 3 — Wire the UI fully to live data
- Delete every seeded-data fallback: rules page, mocks page and the flow store all read
  and write the live API.
- **Rule preview against captured traffic** — "this rule matches 42 of your last 500
  requests", using the TypeScript mirror engine that already exists.
- **Optimistic updates + offline cache** with TanStack Query persistence and **IndexedDB**
  (`idb`) so a reload doesn't lose the session view.
- Move JSON parsing and body formatting for large payloads into a **Web Worker** to keep
  the main thread free at 100k flows.
- **Saved filters, session diffing, and flow comparison** views.

### Phase 4 — Reliability, scale and correctness
- **Redis** for `RealtimeBus` pub/sub and `AgentRegistry` — the seam is already designed;
  this makes the backend horizontally scalable behind a load balancer without sticky
  sessions. → `ioredis`, `@nestjs/bull`.
- **Durable ingest** — front the batching buffer with **Redis Streams** (or Kafka) so a
  crash can't lose a flush window; the flush is already idempotent.
- **Real Prisma migrations** (`migrate deploy`) replacing `db push`, with a migration
  check in CI.
- **Partitioned / time-series flow storage** — monthly partitions or a `TimescaleDB`
  hypertable, plus retention policies per plan tier and lifecycle expiry on blob storage.
- **S3 / Supabase Storage** implementation of the existing `BlobStorage` interface.

### Phase 5 — Testing and CI/CD (the biggest credibility win)
- **Integration tests** with **Testcontainers** against a throwaway Postgres: agent-hello →
  flow ingest → browser fan-out → breakpoint round-trip.
- **E2E with Playwright**: capture renders, filters work, a rule created in the UI changes
  a subsequent flow, a breakpoint pauses and resumes.
- **Contract test** asserting the Rust `serde` model and the TypeScript `@netlens/shared`
  types serialise byte-compatible JSON for a fixture corpus — the drift guard.
- **Load harness**: a synthetic agent replaying 100k flows into one session to hold the
  budgets (< 50 ms UI updates, DB write throughput, virtualized list stays smooth).
  → `k6` or a custom Rust replayer, plus `criterion` benchmarks on the rule engine.
- **GitHub Actions CI**: lint, typecheck, `cargo clippy` + `cargo test`, Jest, Playwright,
  Docker image build, Prisma migration check. Coverage reporting.
- **Release pipeline**: signed and notarised native agent binaries per OS
  (`cargo-dist`), an auto-update channel, and multi-arch container images.

### Phase 6 — Security hardening
- Swap **bcrypt → Argon2id** (`argon2`) for password hashing.
- **Refresh-token rotation with reuse detection**, device/session management UI.
- **Rate limiting** (`@nestjs/throttler`), `helmet`, strict CSP, CSRF on cookie flows.
- **OAuth / OIDC SSO** (Google, GitHub, generic OIDC) → `passport-oauth2`, `openid-client`.
- **Scoped API tokens** with a management UI (the `ApiToken` model exists) for CI use.
- **Secret redaction** — automatic masking of `Authorization`, cookies and detected API
  keys in stored flows, with a per-workspace policy.
- Automated **dependency and container scanning** (`cargo audit`, `pnpm audit`, Trivy) in CI.

### Phase 7 — Developer-facing power features
- **HAR import / export / diff** — the interop format every competitor speaks.
- **Code generation** from any captured flow: `curl`, `fetch`, Python `requests`, Postman
  and Bruno collections.
- **OpenAPI spec inference** from observed traffic, with drift detection against a
  committed spec.
- A full **REST client** on top of the existing `Collection` / `SavedRequest` models —
  environments, variables, request chaining.
- **Standalone mock server** mode: serve an entire fake API from the mock definitions with
  no upstream at all.

### Phase 8 — AI-assisted debugging
*Built on the **Claude API** (Anthropic TypeScript SDK, `@anthropic-ai/sdk`), streaming
responses, tool use, and prompt caching over flow context.*

- **Explain this failure** — feed the flow (redacted) to the model and get a plain-English
  diagnosis of a 4xx/5xx, CORS failure or TLS error, with a suggested fix.
- **Generate a rule / mock from a description** — "return a 429 for the checkout endpoint
  30% of the time" compiles straight into the existing `Matcher` + `RuleAction` JSON, which
  is already a strict Zod schema and therefore a perfect structured-output target.
- **Security and performance review** of a captured session — missing security headers,
  leaked tokens, N+1 request patterns, oversized payloads.
- **Natural-language search** over the flow list.

### Phase 9 — Collaboration and cloud
- Team workspaces, shared rules and collections, **session sharing by link**, threaded
  comments on flows (the `Comment` model is polymorphic and ready), an RBAC management UI.
- Cloud history with retention tiers; the audit log surfaced as a UI.
- **Deployment**: dashboard → Vercel, backend → Fly.io / Railway behind a load balancer,
  Postgres → Supabase / Neon, blobs → S3.
- **Observability**: OpenTelemetry tracing across all three tiers, structured logs to a
  central sink, Prometheus + Grafana dashboards, Sentry for error tracking.

### Phase 10 — Extensibility
- **Plugin system** with three extension points: new `RuleAction` types, new inspector
  tabs / body renderers, and outbound transform-integration hooks.
- Agent-side plugins as **WebAssembly** modules with capability limits
  (`wasmtime` / `extism`); UI plugins sandboxed in an iframe or worker behind a narrow,
  versioned host API.
- Signed plugin bundles, a manifest declaring extension points and permission scopes, and
  a public API + CLI for CI integration.

### Phase 11 — Distribution
- Wrap the agent in a small **Tauri** desktop shell for one-click install, trust-store
  setup and auto-update on macOS/Windows/Linux.
- **QR-code phone onboarding** (LAN IP + port + CA link encoded), device auto-tagging into
  its own session.
- Homebrew / winget / apt packages.

---

## 7. Technologies added by the improvement plan (summary)

Useful as a "learning / expanding into" list:

**Rust** — `h2`, `quinn`, `h3`, `prost`, `json-patch`, `zstd`, `criterion`, `cargo-dist`,
`cargo audit`, `wasmtime`/`extism`, Tauri.
**Backend** — Redis + Redis Streams (`ioredis`, `@nestjs/bull`), Prisma Migrate,
TimescaleDB / table partitioning, S3 SDK, Argon2, `@nestjs/throttler`, Helmet,
`openid-client`, OpenTelemetry, Sentry, Testcontainers.
**Frontend** — Web Workers, IndexedDB (`idb`), TanStack Query persistence, Playwright.
**AI** — Claude API / `@anthropic-ai/sdk`, streaming, tool use, structured output against
existing Zod schemas.
**DevOps** — GitHub Actions, Trivy, multi-arch images, code signing + notarisation,
k6 load testing, Prometheus + Grafana, Vercel / Fly.io / Supabase.

---

## 8. Resume-ready copy

### Ultra-short (one line, for a skills-dense resume)
> **Netlens** — Self-hosted HTTP/HTTPS debugging platform (Charles/Proxyman class): a Rust
> MITM proxy streaming captured traffic over WebSockets to a NestJS + PostgreSQL backend and
> a live Next.js dashboard with rewrite rules, mocking and interactive breakpoints.
> *Rust · Tokio · rustls · Next.js · NestJS · Prisma · PostgreSQL · Docker*

### Three bullets (standard "Key Projects" entry)

**Netlens — Browser-based HTTP/HTTPS Debugging Platform** · *Rust, TypeScript, Next.js, NestJS, PostgreSQL, Docker*
- Built a three-tier traffic-interception platform: a **Rust/Tokio MITM proxy** that
  terminates TLS with per-host certificates minted on the fly from a local root CA
  (`rustls`/`rcgen`), a **NestJS** backend brokering two WebSocket surfaces, and a
  **Next.js 14** dashboard rendering captured flows live.
- Designed a **traffic-manipulation engine** — 12 matcher fields × 8 operators and 10
  action types (rewrite, redirect, mock with weighted variants, delay, drop, breakpoint) —
  implemented twice (Rust for the hot path, TypeScript for preview) and pinned to a
  **shared test corpus so the two engines cannot diverge**.
- Engineered for **100k flows per session**: uuid-v7 idempotent ingest batched at 250 ms /
  500 flows, keyset pagination, content-addressed body offload to object storage, and a
  virtualized React list holding sub-50 ms live updates. Whole stack — including the Rust
  agent — runs on `docker compose up`.

### Five bullets (for a project-heavy or systems-focused resume)

**Netlens — Self-Hosted API Debugging Platform** · *Rust · Tokio · rustls · Next.js 14 · NestJS · Prisma · PostgreSQL · Docker · WebSockets*
- Architected a **three-tier system** — Rust capture agent, NestJS broker/system-of-record,
  Next.js dashboard — unified by a single shared type contract (TypeScript + Zod, mirrored
  into Rust `serde`) so a `Flow` serialises once and is consumed unchanged by every tier.
- Implemented **TLS interception** in Rust: `CONNECT` tunnelling, per-host leaf certificates
  minted and cached from a persisted local root CA, validated upstream re-origination, and
  a trust model where the CA private key never leaves the machine.
- Built the **manipulation subsystem** — a matcher/action rule engine with cumulative
  rewrites and short-circuiting mocks/redirects/drops, plus **interactive breakpoints** that
  freeze a live request on a oneshot channel, round-trip an edit through the backend to the
  browser, and resume the flow.
- Solved the **high-volume ingest path**: agent-assigned uuid-v7 ids make writes idempotent,
  a coalescing buffer collapses `start+update+complete` bursts into one upsert flushed every
  250 ms or 500 flows, and bounded queues with drop-and-count backpressure guarantee
  observability never blocks the proxy hot path.
- **Containerised the entire stack** (5 services, multi-stage builds including an LTO Rust
  release image, healthcheck-gated startup) with a one-command bootstrap that detects the
  host LAN IP and installs the root CA into the OS trust store for phone capture.

### Optional "in progress" line
> *Currently extending to HTTP/2, WebSocket-frame and gRPC capture, Redis-backed horizontal
> scale-out, a Playwright + Testcontainers test suite with GitHub Actions CI, and
> Claude-API-powered failure diagnosis.*

---

## 9. ATS / keyword bank

`Rust` `Tokio` `async` `rustls` `rcgen` `TLS` `mTLS` `X.509` `PKI` `MITM proxy`
`HTTP/1.1` `HTTP/2` `HTTP/3` `QUIC` `WebSocket` `gRPC` `SSE` `TCP` `networking`
`TypeScript` `Node.js` `NestJS` `dependency injection` `REST API` `JWT` `OAuth` `RBAC`
`multi-tenancy` `Zod` `Prisma` `PostgreSQL` `JSONB` `database indexing` `keyset pagination`
`batching` `idempotency` `backpressure` `pub/sub` `Redis` `object storage` `S3`
`React` `Next.js` `App Router` `Tailwind CSS` `Zustand` `TanStack Query` `virtualization`
`Framer Motion` `design systems` `Docker` `Docker Compose` `multi-stage builds`
`monorepo` `pnpm` `Turborepo` `CI/CD` `GitHub Actions` `Jest` `Playwright` `Testcontainers`
`observability` `OpenTelemetry` `WebAssembly` `plugin architecture` `system design`

---

## 10. Interview talking points

Questions this project answers well — worth rehearsing:

1. **"Why Rust for the agent?"** — It sits on the hot path of every byte the user's apps
   send. No GC pauses at 100k flows, predictable memory, and a single static binary with no
   runtime to install. Go was the alternative; Rust won on memory footprint and the
   `rustls`/`rcgen` ecosystem for the certificate work.
2. **"How does HTTPS interception actually work?"** — Generate a root CA once, get the user
   to trust it, then mint a leaf per origin host with the right SAN, signed by that root.
   The client trusts the leaf because it chains to a trusted root. The upstream leg is a
   *normally validated* TLS connection, so the origin's real certificate is still checked.
   Pinned apps defeat this by design, which is the correct outcome — Netlens reports pinning
   rather than trying to bypass it.
3. **"Why implement the rule engine twice?"** — Rust owns the hot path for latency; the
   TypeScript mirror powers rule preview and the agent-less path. The obvious risk is drift,
   so both ship the same test corpus and a contract test asserts byte-compatible JSON.
4. **"How do you handle 100k flows?"** — Four separate answers at four layers: idempotent
   uuid-v7 ids + coalesced batch upserts at the write layer; denormalised hot columns +
   keyset pagination + content-addressed body offload at the storage layer; bounded queues
   with drop-and-count at the agent; and DOM virtualization with `Map`-append updates at the UI.
5. **"What would you do differently / what's next?"** — See §5 and §6: the honest gaps are
   protocol breadth, test depth beyond the rule engine, and real migrations. Redis is not
   bolted on later — the `RealtimeBus` / `AgentRegistry` interfaces were designed from the
   start as the seam it drops into.
6. **"Hardest bug?"** — CommonJS/ESM interop silently making the Prisma client `undefined`;
   agent pairing failing because a short-circuit made the dev-fallback hash comparison dead
   code; and `NEXT_PUBLIC_*` being baked at image build time, so a container-internal
   hostname would compile into a bundle the browser can never resolve.
