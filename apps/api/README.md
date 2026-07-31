# @netlens/api — Netlens backend

NestJS (10) API + two realtime WebSocket surfaces. Persists captured traffic,
owns the manipulation ruleset, and brokers messages between the desktop agent
and the browser.

## Run

```bash
pnpm --filter @netlens/db generate      # prisma client
pnpm --filter @netlens/db migrate       # apply schema to Postgres
pnpm --filter @netlens/api dev          # nest start --watch on :4000
pnpm --filter @netlens/api test         # jest (rule-evaluation specs)
```

Env: see repo `.env.example` (`DATABASE_URL`, `JWT_SECRET`, `API_PORT`,
`AGENT_PAIRING_SECRET`, ...).

## Surfaces

| Path            | Who        | Purpose                                             |
|-----------------|------------|-----------------------------------------------------|
| `/api/*` (REST) | browser    | auth, workspaces/projects/sessions, flows, rules, mocks |
| `ws /agent`     | desktop agent | pushes flows, receives rules + breakpoint resumes |
| `ws /stream`    | browser    | live flow fan-out, breakpoint UI, capture control   |

## Module map

- `auth/` — JWT access+refresh, `JwtAuthGuard` (global), `RolesGuard` + `@Roles()` RBAC, `ScopeService` (tenancy resolution).
- `prisma/` — injectable wrapper over the shared `@netlens/db` client.
- `workspaces/ projects/ sessions/` — tenancy CRUD.
- `flows/` — `FlowsService` (keyset-paginated reads) + `FlowIngestService` (coalescing write buffer, 250ms / 500-flow flush for the 100k-flows/session goal).
- **`rules/` — the manipulation subsystem.** `RulesService` (CRUD + audit + agent sync), `RuleEvaluationService` (server-side mirror of the agent engine, used for preview + tests), `RulesSyncService` (push ruleset to the live agent).
- `mocks/` — standalone mock endpoints for the local mock server.
- `gateway/` — `AgentGateway`, `StreamGateway`, `AgentRegistry` (workspace→agent socket routing).
- `realtime/` — `RealtimeBus` (in-proc pub/sub; swap for Redis to scale horizontally).
- `audit/` — append-only `AuditLog` writer.
- `common/storage/` — `BlobStorage` interface + local-disk driver (swap for S3).

## Notes for production

- `RealtimeBus` and `AgentRegistry` are in-process; for multi-pod deployments,
  back both with Redis pub/sub (documented at each seam).
- The ingest buffer is not durable across a crash (loses ≤1 flush window);
  front it with Redis Streams / Kafka for at-least-once. Upserts are idempotent
  (keyed by the agent-assigned uuid v7).
