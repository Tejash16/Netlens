# Running Netlens 100% locally

Nothing here touches the cloud. Vercel / Railway / Supabase are *optional*
deployment targets only — the whole stack runs on your machine. There are three
tiers: the **web** dashboard, the **api** backend, and the Rust **agent**. Pick
how far you want to go.

The one hard rule: the **Rust agent always runs directly on your host** (not in a
container). It binds a local proxy port and installs a root certificate into your
OS/browser trust store — a container can't do that for your machine.

---

## Level 0 — Just the dashboard (no DB, no agent)

The UI renders on realistic seeded data. Fastest way to see it.

```bash
cd netlens
pnpm install
pnpm --filter @netlens/web dev      # → http://localhost:3000
```

Needs only **Node 20+** and **pnpm 9+** (`npm i -g pnpm`).

---

## Level 1 — Dashboard + backend + local Postgres (recommended)

Postgres runs in Docker; the apps run on your host with `pnpm`. This is the
reliable local setup.

```bash
cd netlens
cp .env.example .env            # defaults already point at localhost

# 1. start Postgres (+ Adminer DB UI on :8080)
docker compose up -d

# 2. create the schema
pnpm install
pnpm --filter @netlens/db generate
pnpm --filter @netlens/db migrate   # first run creates tables

# 3. run web + api together
pnpm dev                        # web :3000, api :4000
```

Now the dashboard talks to a real backend and database, all local.

**No Docker?** Install PostgreSQL natively instead of step 1:
- macOS: `brew install postgresql@16 && brew services start postgresql@16`
- Ubuntu/Debian: `sudo apt install postgresql`
- Windows: the installer from postgresql.org

Then create the database and keep the same `DATABASE_URL`:
```bash
createdb netlens      # or: psql -c "CREATE DATABASE netlens;"
```
Adjust `DATABASE_URL` in `.env` if your user/password/port differ.

---

## Level 2 — Full stack in containers (optional)

Runs web + api + Postgres all in Docker. Requires the app code to compile
(this is a scaffold — do a `pnpm typecheck` pass first and fix any surface
issues).

```bash
docker compose --profile full up --build
# web  → http://localhost:3000
# api  → http://localhost:4000
# db   → localhost:5432, Adminer → http://localhost:8080
```

You still run the agent on the host (next section).

---

## The capture agent (runs on your host, always)

```bash
cd apps/agent
cargo run -- cert install                      # generate + trust the root CA (one time)
cargo run -- cert export --out netlens-ca.pem # or export the CA to trust manually
cargo run -- --pairing-token local-dev-pairing-secret --backend-ws ws://localhost:4000/agent
```

Needs **Rust 1.75+** (`rustup default stable`). Then point whatever you want to
inspect at the proxy:

- **This machine:** set the system/browser HTTP+HTTPS proxy to `127.0.0.1:9090`.
- **A phone on the same Wi-Fi:** set the device Wi-Fi proxy to `<your-LAN-IP>:9090`,
  then install + trust `netlens-ca.pem` on the device (iOS also needs Settings →
  General → About → Certificate Trust Settings → enable full trust).

The `--pairing-token` must match `AGENT_PAIRING_SECRET` in your `.env` (default
`local-dev-pairing-secret`). Captured traffic then streams into the live list in
the dashboard.

---

## Ports & services (all localhost)

| Service | Port | Notes |
|---|---|---|
| Web dashboard | 3000 | Next.js |
| API backend | 4000 | REST + `ws /agent` + `ws /stream` |
| PostgreSQL | 5432 | Docker or native |
| Adminer (DB UI) | 8080 | Docker only; System=PostgreSQL, Server=db, user/pass=postgres |
| Agent proxy | 9090 | point clients/devices here |

## Reset

```bash
docker compose down -v          # stops containers AND wipes the DB volume
```

## First-run reality check

The code is a complete scaffold but was authored, not yet compiled, so your
first `pnpm install && pnpm typecheck` (and `cargo build` in `apps/agent`) may
surface a few compile fixes. The interfaces are settled; this is wiring, not
redesign. Also note the agent's upstream fetch is stubbed
(`apps/agent/src/proxy/mod.rs::forward_upstream` synthesizes a response) — swap
in a real `hyper` client there to forward to live origins.
