# @netlens/web — Netlens dashboard

Next.js 14 (App Router) + TypeScript + Tailwind + Framer Motion + Zustand +
TanStack Query. Dark-first glassmorphism UI inspired by Linear / Raycast / Arc /
Vercel. **Renders fully against seeded mock data with no backend running.**

## Run

```bash
pnpm --filter @netlens/web dev     # next dev on :3000
pnpm --filter @netlens/web build
```

Env (optional, to go live against the API): `NEXT_PUBLIC_API_URL`,
`NEXT_PUBLIC_WS_URL`.

## Screen map

- `/inspect` — the core inspector: 3-pane resizable layout, **virtualized**
  request list (`@tanstack/react-virtual`, built for 100k+ rows), tabbed request
  detail (Headers / Cookies / Auth+JWT / Request / Response / Timeline / TLS),
  recursive JSON viewer, waterfall timeline. Arrow / `j` `k` to navigate.
- `/rules` — **the manipulation surface**: visual rule builder. Match clauses
  (field · op · value, AND-ed) + per-action mini-editors for every action type
  (rewriteUrl/Header/Body/Cookie/QueryParam, redirect, mockResponse, delay,
  drop, breakpoint). Priority, enable toggles.
- `/mocks` — local mock endpoints (status / headers / body / delay).
- Global: ⌘K command palette (cmdk), breakpoint intercept modal, theme toggle,
  capture pause/resume/clear.

## Where the data comes from

- `lib/mock-data.ts` — deterministic generator, ~40 realistic flows + a
  WebSocket flow with frames. This is the single seed source.
- `lib/sample-rules.ts` — seed rules exercising every action type.
- Stores (`stores/*`): `flow-store` (capture list + filters + grouping),
  `rule-store`, `breakpoint-store` (pending-intercept queue), `ui-store`
  (theme, layout, command palette).

## Going live

Everything is shaped to swap seed → real with minimal change:

- `lib/ws/stream-client.ts` parses `BackendToBrowser` frames straight into the
  same store mutations the mock generator uses. Point `NEXT_PUBLIC_WS_URL` at
  the API's `/stream` and call `.connect()`.
- `lib/api/*` hold the REST clients; the rule/ mock shapes are identical to the
  API, so replacing the Zustand seed with a TanStack Query cache is mechanical.

## Design system

Tokens live in `tailwind.config.ts` + CSS variables in `app/globals.css`
(light + dark). UI primitives in `components/ui/` are hand-written (no shadcn
CLI needed) but follow the same API. `lib/format.ts` centralizes method/status/
protocol color logic and byte/duration formatting.
