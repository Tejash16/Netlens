# Netlens — System Architecture

*A modern, browser-based API debugging platform — Charles Proxy / Proxyman / HTTP Toolkit class, with a Linear/Raycast-grade UI and a cloud-ready backend.*

This document is the technical design for Netlens. It covers the ten deliverables: system architecture, database schema, API design, desktop agent, proxy engine, UI component hierarchy, development roadmap, production deployment, testing strategy, and the future plugin system. The traffic-**manipulation** subsystem (breakpoints, rewrite rules, mocking) is treated as the priority and is given the deepest treatment throughout.

---

## 1. System architecture

### 1.1 The core problem and the shape of the solution

A browser tab cannot see traffic from other apps, cannot terminate TLS for arbitrary hosts, and cannot bind a system proxy. Any browser-only "proxy" is therefore limited to `fetch`/XHR of its own origin. To inspect *system* traffic — a native app, a mobile device, another browser, a CLI — you need a process on the machine that owns a listening socket and a trusted certificate authority. That process is the **desktop agent**.

Netlens splits into three cooperating tiers connected by one shared contract:

```
   ┌────────────────┐        ws /agent        ┌────────────────────┐        ws /stream        ┌────────────────┐
   │  Desktop agent │  ───flows / breakpoints──▶│   Backend (NestJS) │  ───fan-out flows──────▶│  Browser (Next)│
   │  (Rust, local) │  ◀──rules / resume / cmd──│   REST + realtime  │  ◀──resume / control────│  dashboard     │
   └───────┬────────┘                          └─────────┬──────────┘                          └────────────────┘
           │ MITM proxy :9090                            │
     device / app / browser                        PostgreSQL + object store
     traffic (HTTP/HTTPS/WS)
```

- **Desktop agent (Rust):** the local MITM proxy. Captures traffic, applies the manipulation ruleset inline, and streams `Flow` events up. Cross-platform (macOS/Windows/Linux). The only component that touches raw traffic or the CA private key.
- **Backend (Node/NestJS):** the system of record and the message broker. Owns identity, tenancy, the ruleset, and persistence; brokers messages between agents and browsers over two WebSocket surfaces; serves REST for history and configuration.
- **Browser dashboard (Next.js):** the entire UI. Renders the live request list, detail inspector, rule builder, mock editor, breakpoint modal, and everything else. Works on desktop and mobile browsers.

### 1.2 The shared contract (`@netlens/shared`)

The three tiers agree on one set of types, defined once in `packages/shared` and mirrored into Rust in the agent (`apps/agent/src/model`). This is the backbone of the whole system: the agent serializes a `Flow` to JSON, the backend persists and re-emits it unchanged, and the browser renders it — no per-tier translation, no drift.

The central types:

- `Flow` — one captured request/response exchange; protocol-agnostic at the top level with protocol-specific detail hung off `protocol` + optional sub-objects, so HTTP/1.1, HTTP/2, HTTP/3, WebSocket, gRPC, and SSE all fit one list and one detail view.
- `Rule` — a `Matcher` (AND-ed clauses) plus an ordered list of `RuleAction`s (the manipulation model).
- The WebSocket wire envelopes (`AgentToBackend`, `BackendToAgent`, `BackendToBrowser`, `BrowserToBackend`) — tagged unions on a `t` discriminant, one codec for every message.

Keeping this contract central is what lets a rule authored in the browser take effect on live traffic in the agent within one round trip, with the same matching semantics on both sides (the backend runs a TypeScript mirror of the Rust engine for preview and for the agent-less REST client).

### 1.3 Data-flow: the life of one request

1. A client sends a request through the agent's proxy port. For HTTPS the agent terminates TLS with a leaf certificate minted on the fly and signed by the locally-trusted root CA.
2. The agent builds a `Flow`, publishes `flow.start`, and evaluates the **request-phase** rules. The outcome is one of: continue (with cumulative rewrites applied), mock (short-circuit with a synthetic response), redirect, drop, or pause at a breakpoint.
3. If continuing, the agent forwards to the origin, receives the response, and evaluates the **response-phase** rules.
4. The agent writes the response to the client and publishes `flow.complete`.
5. The backend coalesces these events into a batched write to Postgres and fans them out to every subscribed browser for that session, in real time.

Backpressure is handled at the agent: flow events go through a bounded queue; if the backend or network can't keep up, events are dropped and counted (surfaced in `agent.stats`) rather than ever blocking the proxy hot path. Correctness of the *proxied traffic* is never sacrificed for *observability*.

### 1.4 Local-first, cloud-optional

By default nothing leaves the machine except what the user is looking at. Capture runs locally; the backend can run locally too (`docker compose up`) for a fully offline, single-user experience. The same backend, deployed to the cloud, adds team workspaces, shared rules, session sharing, and cloud history — without changing the agent or the UI. This is the "generous free tier, enterprise-ready architecture" split: the capture engine is free and local; collaboration and retention are the paid, hosted layer.

---

## 2. Database schema

PostgreSQL via Prisma. Full schema in `packages/db/prisma/schema.prisma`. Design priorities: multi-tenant from day one, cheap high-volume capture writes, and a manipulation ruleset that is shareable across a team.

### 2.1 Tenancy and identity

```
Organization ─┬─ Membership ─ User            (Role: OWNER | ADMIN | MEMBER | VIEWER)
              └─ Workspace ─┬─ Project ─ Session ─ Flow ─ WsMessage
                            ├─ Rule                (manipulation)
                            ├─ Mock                (manipulation)
                            ├─ Collection ─ SavedRequest
                            ├─ Certificate
                            └─ Agent
```

`Organization → Workspace → Project → Session` is the tenancy spine. Everything scopes to an organization through this chain; the backend's `ScopeService` resolves the owning org from whatever id is in the route and the `RolesGuard` checks the caller's `Membership.role` against a rank hierarchy (`OWNER > ADMIN > MEMBER > VIEWER`).

### 2.2 The capture tables (high volume)

`Flow` is the hot table — the target is 100,000+ flows per session. Two decisions keep that affordable:

1. **Denormalized hot columns.** `method`, `url`, `host`, `statusCode`, `contentType`, `reqSize`, `resSize`, `durationMs` are lifted out of the JSON into indexed columns so the list view filters and sorts without deserializing anything. The full `request`/`response`/`timing`/`tls` sub-objects live in JSONB alongside.
2. **Bodies are content-addressed, not stored inline in Postgres beyond a small threshold.** A `BodyRef` carries a size + sha256 + either a small inline base64 payload or a `blobId` into object storage (Supabase Storage / S3). A 200 KB response body never bloats a row; the list stays fast and the DB stays small.

Indexes: `(sessionId, seq)` for the keyset-paginated list, plus `(sessionId, host)` and `(sessionId, statusCode)` for the common filters. `Flow.id` is a **uuid v7** assigned by the agent — time-sortable, so it doubles as an ordering key and makes ingestion upserts idempotent.

### 2.3 The manipulation tables

- `Rule` — `matcher` (JSONB) + `actions` (JSONB), plus `enabled` and `priority`, workspace-scoped. Index `(workspaceId, enabled, priority)` so the agent-sync query (enabled rules for a workspace, in priority order) is a single ordered index scan.
- `Mock` — standalone mock endpoints for the built-in mock server (distinct from `mockResponse` rule actions: mocks serve *originated* requests; rules mock *intercepted* traffic).

### 2.4 Collaboration, security, and audit

`Comment` (polymorphic target — flow/rule/request), `AuditLog` (append-only, indexed by `(organizationId, createdAt)` — every mutation funnels through the `AuditService`), `ApiToken` (hashed, scoped, for CI/programmatic use), and `Certificate` (the registered *public* root CA per workspace; the private key stays on the agent and is never stored server-side).

---

## 3. API design

NestJS. REST for request/response operations, two WebSocket gateways for realtime. Global JWT auth (`JwtAuthGuard` as `APP_GUARD`, opt-out with `@Public()`); `RolesGuard` + `@Roles(Role.X)` for RBAC. Zod schemas from `@netlens/shared` validate every mutating body through a `ZodValidationPipe`.

### 3.1 REST surface (selected)

```
POST   /api/auth/register | /login | /refresh
GET    /api/workspaces/:id/... (projects, sessions)
GET    /api/sessions/:id/flows?cursor&limit&host&method&status&q&favorite&order
GET    /api/sessions/:id/flows/:flowId
GET    /api/sessions/:id/flows/:flowId/ws-messages
PATCH  /api/sessions/:id/flows/:flowId/meta          (favorite / tags / comment)

# --- manipulation subsystem ---
GET    /api/workspaces/:id/rules
POST   /api/workspaces/:id/rules                     (Zod: createRuleSchema)
PUT    /api/workspaces/:id/rules/:ruleId
PATCH  /api/workspaces/:id/rules/:ruleId/enabled
DELETE /api/workspaces/:id/rules/:ruleId
POST   /api/workspaces/:id/rules/preview             (which rules match a sample flow + outcome)
GET/POST/PUT/DELETE  /api/workspaces/:id/mocks
```

The flows list uses **keyset (seq-based) pagination**, not `OFFSET` — paging stays O(1) at the 100k-flow target. Every rule mutation writes an audit entry and re-syncs the ruleset to the connected agent so the change takes effect on live traffic immediately.

### 3.2 Realtime surfaces

Two WebSocket gateways, one tagged-union protocol:

- **`/agent`** — the desktop agent connects here. Authenticated by a pairing token (hash-compared against the `Agent` row). Handles `flow.start/update/complete` (→ ingest buffer + browser fan-out), `breakpoint.hit` (→ fan-out), `agent.stats`. On connect it welcomes the agent and pushes the current ruleset (`rules.sync`).
- **`/stream`** — the browser connects here and subscribes to one session. Receives the flow fan-out and `breakpoint.hit`; sends `breakpoint.resume` (Zod-validated) and capture control commands, which are routed to the owning workspace's agent.

The two gateways don't know about each other; they communicate through an in-process `RealtimeBus` (EventEmitter) and an `AgentRegistry` (workspace → agent socket). Both are the documented seam where a horizontally-scaled deployment swaps in **Redis pub/sub** — callers only ever use `bus.publishToSession(...)` / `registry.sendToWorkspace(...)`.

### 3.3 Ingestion path (the 100k-flows write side)

The agent can emit flow events far faster than we want to hit Postgres per event. The `FlowIngestService` coalesces events in memory and flushes a batch every 250 ms **or** once 500 flows accumulate, whichever comes first. Coalescing collapses a `start + update + complete` burst for one flow into a single idempotent upsert (keyed by the agent's uuid v7) — a large write-amplification win under load. The buffer isn't durable across a crash (loses ≤ 1 flush window); for at-least-once durability in production, front it with Redis Streams / Kafka — the flush is already idempotent.

---

## 4. Desktop agent architecture

Rust + Tokio. The only component that touches raw traffic or the CA private key. Full detail in `apps/agent/README.md`; the module map:

- `model/` — serde wire types mirroring `@netlens/shared` exactly (camelCase, exact enum tags).
- `rules/` — **the manipulation engine** (see §5.2 and §5.3).
- `tls/` — `CertAuthority`: generates + persists a root CA, mints and caches per-host leaf certs, terminates client TLS.
- `breakpoint/` — registry of paused flows (oneshot channels keyed by flow id).
- `uplink/` — the backend WebSocket client (pairing, rule sync, resume, control, bounded event queue, heartbeat, reconnect-with-backoff).
- `proxy/` — the capture pipeline.

**Why Rust:** the proxy is on the hot path of every byte the user's apps send. Predictable low latency and memory, no GC pauses under a 100k-flow session, and a single static binary per platform with no runtime to install. (Go was the alternative; Rust wins on memory footprint and the rustls/rcgen ecosystem for the certificate work.)

### 4.1 TLS interception and the trust model

To read HTTPS the agent performs a MITM: a root CA is generated once and persisted locally; the user installs it into their OS/browser trust store (`netlens-agent cert install`). For each origin host a leaf certificate is minted on demand, signed by the root CA, with the host as its SAN, and cached. The client trusts the leaf because it chains to the now-trusted root.

**The CA private key never leaves the machine.** It is stored owner-only (0600) and is never uploaded — only the *public* cert is registered with the backend (the `Certificate` table). Uninstalling the CA or deleting the data dir fully revokes the agent's ability to intercept. Apps that pin certificates defeat MITM by design; the agent surfaces a `pinningDetected` heuristic rather than attempting to bypass pinning.

### 4.2 Mobile capture

Phones proxy through the agent over the LAN. The UI generates a QR code encoding the agent's LAN IP + proxy port and a link to the CA `.pem`. Android and iOS each get a guided flow: set the Wi-Fi proxy, install + trust the Netlens CA (iOS additionally requires enabling full trust in Settings → General → About → Certificate Trust Settings), then traffic appears in the same live list with the device tagged as its own session.

---

## 5. Proxy engine & the manipulation subsystem *(priority)*

### 5.1 The capture pipeline

Per intercepted exchange (`apps/agent/src/proxy`):

```
accept ─▶ CONNECT? ─yes─▶ MITM TLS (leaf cert) ─▶ parse request ─┐
             │no                                                  │
             └──────────────── parse request ──────────────────── ┤
                                                                   ▼
        build Flow ─▶ publish flow.start ─▶ RuleEngine.evaluate_request
                                                       │
             ┌───────────────┬──────────┬──────────┬───┴────────┐
          Continue         Mock       Redirect     Drop        Pause(request)
             │               │           │           │            │
      forward upstream   short-circuit  3xx/internal close    breakpoint.hit → await edit
             │
        RuleEngine.evaluate_response ─▶ (rewrites / mock / Pause(response))
             │
        write response to client ─▶ publish flow.complete
```

### 5.2 The manipulation model

A `Rule` is a `Matcher` plus an ordered list of `RuleAction`s.

**Matching.** A `Matcher` is a list of clauses that **AND** together (use multiple rules for OR). Each clause extracts a field from the flow (`url`, `host`, `path`, `method`, `scheme`, `protocol`, `statusCode`, a named request/response header, a query param, request/response body, content-type) and applies an operator: `equals`, `contains`, `startsWith`, `endsWith`, `regex`, `glob`, `gt`, `lt` — with optional `negate` and `caseInsensitive`.

**Actions.** The action set is the whole point of the product:

| Action | Phase | Effect |
|---|---|---|
| `rewriteUrl` | request | regex replace on the full URL (host/path resynced) |
| `rewriteHeader` | either | set / remove / append a request or response header |
| `rewriteBody` | either | regex replace, full set, or JSON-patch a body |
| `rewriteCookie` | either | set / remove a request or response cookie |
| `rewriteQueryParam` | request | set / remove a query parameter |
| `redirect` | request | send elsewhere — transparently (internal refetch) or via a 3xx |
| `mockResponse` | request | short-circuit with a synthetic response; supports weighted-random + conditional variants and simulated transport errors (timeout / reset / DNS) |
| `delay` | either | throttle by N ms (+ optional jitter) |
| `drop` | request | kill the flow — no upstream call, no response |
| `breakpoint` | request/response | pause and await an interactive edit |

### 5.3 Evaluation semantics (kept identical on both engines)

Rules are evaluated in ascending `priority`, then `createdAt`. **Rewrites are cumulative**; the first `mock` / `redirect` / `drop` / `breakpoint` that fires **short-circuits** the rest of that phase. This is implemented twice — authoritatively in Rust (`apps/agent/src/rules`, on the hot path for latency) and as a TypeScript mirror in the backend (`rule-evaluation.service.ts`) used for (a) rule *preview* ("this rule matches N recent requests"), (b) the agent-less REST client / mock server, and (c) a shared test corpus so the two engines can never silently diverge. Both engines ship the same unit-test cases.

### 5.4 Breakpoints (interactive)

When the engine returns `Pause`, the agent freezes the flow, registers it in the breakpoint registry (a oneshot channel keyed by flow id), and emits `breakpoint.hit` to the UI. The user edits the request (method / URL / headers / body) or response (status / headers / body) in the breakpoint modal and returns a `BreakpointEdit` with `continue` or `abort`. The backend relays it down the agent uplink; the registry fulfils the oneshot; the proxy applies the edit and resumes. Multiple simultaneous breakpoints queue in the UI.

### 5.5 API mocking

Two complementary mechanisms: `mockResponse` **rule actions** intercept live traffic and substitute a response (with variants + error simulation); standalone **Mocks** serve *originated* requests through the built-in REST client / local mock server, letting you stand up a fake API with no upstream at all. Both share the response-building code.

---

## 6. UI component hierarchy

Next.js 14 App Router, TypeScript, Tailwind, Framer Motion, Zustand (client state), TanStack Query (server state), `@tanstack/react-virtual` (the list). Dark-first glassmorphism, keyboard-driven. Full detail in `apps/web/README.md`.

```
app/
  layout.tsx                     — fonts, Providers (Query + theme sync)
  (dashboard)/layout.tsx         — Sidebar + TopBar + CommandPalette + BreakpointModal; seeds stores
    inspect/page.tsx             — 3-pane resizable: sidebar | list | detail
    rules/page.tsx               — RuleList | RuleEditor  (the manipulation surface)
    mocks/page.tsx               — mock endpoints
components/
  request-list/RequestList       — VIRTUALIZED (built for 100k+ rows) + toolbar (search/filter/group)
  request-detail/RequestDetail   — tabs: Headers/Cookies/Auth+JWT/Request/Response/Timeline/TLS
                 Timeline         — DNS/connect/TLS/TTFB/download waterfall
  json-viewer/JsonViewer         — recursive fold/search/copy-path tree
  rules/RuleEditor + RuleList    — visual matcher + per-action mini-editors
  breakpoint/BreakpointModal     — interactive intercept editor
  command-palette/CommandPalette — ⌘K (cmdk)
  layout/Sidebar + TopBar        — nav, sessions, capture controls, agent status, theme
  ui/*                           — hand-written shadcn-style primitives
stores/  flow · rule · breakpoint · ui       (Zustand)
lib/     ws/stream-client · hooks/use-hotkeys · format · mock-data · sample-rules
```

**Performance.** The request list is the one component that must scale to the 100k-flow target, so it's virtualized: only the visible window is in the DOM; filtering runs over id arrays in the store; sub-50ms updates come from appending to a `Map` + id array rather than re-rendering the list. The realtime client parses `BackendToBrowser` frames straight into the same store mutations the seed generator uses, so live and seeded modes are identical code paths.

---

## 7. Development roadmap

**Phase 0 — Foundations (this scaffold).** Monorepo, shared contract, DB schema, backend (auth/RBAC, capture ingest, realtime gateways, **full manipulation subsystem**), agent skeleton (models + rule engine + CA + uplink + proxy pipeline), UI shell + all core screens rendering on seeded data.

**Phase 1 — Live capture MVP.** Wire the agent's upstream fetch to a real `hyper` client; end-to-end HTTP/1.1 + HTTPS capture; browser live list against the real `/stream`; cert install flows for desktop.

**Phase 2 — Manipulation live.** Rules + breakpoints + mocks acting on real traffic; rule preview against captured flows; the REST client.

**Phase 3 — Protocol breadth.** HTTP/2, HTTP/3 (QUIC), WebSocket inspector, SSE, gRPC (reuse the same `Flow` + hooks; only framing differs).

**Phase 4 — Collaboration & cloud.** Team workspaces, shared rules/collections, session sharing, comments, RBAC UI, cloud history + retention tiers.

**Phase 5 — Intelligence.** AI features: explain errors, generate curl/Postman/Bruno/OpenAPI, security + performance analysis. HAR import/export/compare. Mobile QR setup.

**Phase 6 — Extensibility.** The plugin system (§10), a public API, and CI integrations.

---

## 8. Production deployment

- **Frontend → Vercel.** Next.js App Router; edge-cached static shell, `NEXT_PUBLIC_*` env for API + WS URLs.
- **Backend → Railway / Fly.io.** Stateless Node pods behind a load balancer. WebSockets require sticky sessions *or* the Redis-backed `RealtimeBus`/`AgentRegistry` (the documented seam) so any pod can route to any agent/browser. Horizontal scale is a matter of adding pods once that swap is in.
- **PostgreSQL → Supabase.** Managed Postgres + object storage for offloaded bodies. Prisma migrations in CI; `directUrl` for migrations, pooled URL for runtime.
- **Object storage → Supabase Storage / S3.** Bodies over the inline threshold; lifecycle rules expire old session bodies per the retention tier.
- **Agent → signed native binaries** per OS (notarized on macOS, signed on Windows), auto-update channel, distributed outside the app stores (it needs a system proxy + trust store).
- **Observability:** structured logs, per-tier tracing, `agent.stats` surfaced to the UI; secrets via the platform's secret manager, never in the repo.

---

## 9. Testing strategy

- **Unit.** The rule engine is tested on *both* sides with a shared corpus — `rule-evaluation.service.spec.ts` (Jest) and `apps/agent/src/rules/tests.rs` (cargo test) assert identical matching + action semantics, so the two implementations can't drift. Pure helpers (formatters, mappers, pagination) are unit-tested.
- **Integration.** Backend gateway + ingest against a throwaway Postgres (Testcontainers): agent-hello → flow ingest → browser fan-out → breakpoint round-trip.
- **E2E.** Playwright drives the dashboard against a seeded backend: capture renders, filters work, a rule created in the UI changes a subsequent flow, a breakpoint pauses and resumes.
- **Load.** A synthetic agent replays 100k flows into one session to hold the DB-write and UI-update budgets (<50 ms UI updates, virtualized list stays smooth).
- **Contract.** The shared types are the contract; a CI check ensures the Rust `model` and the TS `@netlens/shared` serialize byte-compatible JSON for a fixture set.
- **Verification note.** Everything in this scaffold is authored but not yet compiled/installed (no dependencies fetched this session). The first live step is `pnpm install && pnpm typecheck && pnpm --filter @netlens/api test` and `cargo test`, fixing surface-level compile issues — the design and interfaces are settled; the remaining work is wiring, not architecture.

---

## 10. Future plugin system

Plugins extend Netlens without forking it. Three extension points, one manifest:

1. **Rule/action plugins** — register new `RuleAction` types (e.g. "sign this request with AWS SigV4", "decode protobuf body"). A plugin ships a matcher/action pair for the agent engine plus a UI mini-editor for the rule builder. The `RuleAction` union is already an open, tagged shape — a plugin adds a variant + its two implementations.
2. **Inspector plugins** — register a new tab or body renderer in the request detail (e.g. a GraphQL explorer, a JWT decoder, a protobuf viewer). The detail panel's tab list is data-driven for exactly this.
3. **Transform / integration plugins** — subscribe to flow events and emit outward (push to a webhook, export to a tracing backend, generate an OpenAPI spec from observed traffic).

**Isolation & distribution.** UI plugins run sandboxed (iframe/worker) with a narrow, versioned host API; agent-side plugins are WASM modules loaded into the Rust engine with capability limits (no arbitrary filesystem/network beyond declared scopes). Plugins are packaged as signed bundles and installed from a marketplace, mirroring the Cowork/Claude Code plugin model. A plugin manifest declares which extension points it uses, its permission scopes, and its version compatibility range.

---

*Repository layout:* `apps/web` (dashboard), `apps/api` (backend), `apps/agent` (Rust agent), `packages/shared` (the contract), `packages/db` (Prisma). Each app has its own README with run commands and a module map. This document is the map of how they fit together.
