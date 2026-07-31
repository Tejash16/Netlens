# netlens-agent — Netlens desktop agent

A local MITM proxy (Rust + Tokio) that captures HTTP/HTTPS traffic and streams
it to the Netlens backend. Browsers can't intercept all system traffic, so this
lightweight agent does — and the browser UI drives it in real time.

## Build & run

```bash
cd apps/agent
cargo build --release

# generate + trust the root CA (one time)
cargo run -- cert install          # prints per-OS trust instructions
cargo run -- cert export --out netlens-ca.pem

# start capturing (defaults: proxy :9090, backend ws://localhost:4000/agent)
cargo run -- --pairing-token "<token>"
cargo test                          # rule-engine unit tests
```

Then point your browser/device HTTP(S) proxy at `127.0.0.1:9090`.

## Architecture

```
        ┌────────────┐  CONNECT / HTTP     ┌──────────────────────────┐
client ─▶  TCP accept │────────────────────▶  proxy::ProxyEngine       │
        └────────────┘                     │  • parse request          │
                                           │  • build Flow             │
   tls::CertAuthority ──leaf cert──────────▶  • RuleEngine.request     │
   (root CA + per-SNI leaf cache)          │  • forward upstream       │
                                           │  • RuleEngine.response    │
                                           │  • write back to client   │
                                           └──────────┬───────────────┘
                                                      │ flow events / breakpoint.hit
                                           ┌──────────▼───────────────┐
                                           │  uplink::Uplink (WS)      │──▶ backend /agent
                                           │  • rules.sync ─▶ engine   │◀── rules / resume / cmd
                                           │  • breakpoint.resume      │
                                           └───────────────────────────┘
```

### Module map

- `model/` — serde wire types mirroring the shared TS contract **exactly**
  (`flow.rs`, `rules.rs`, `protocol.rs`). This is what keeps agent ⇆ backend ⇆
  browser speaking one JSON language.
- `rules/` — **the manipulation engine (priority).** `RuleEngine` holds the
  synced ruleset and evaluates each flow at the request + response hooks:
  matching (equals/contains/starts/ends/regex/glob/gt/lt, negate, case-insens.,
  AND across clauses) and action application (URL/header/body/cookie/query
  rewrites, redirect, mock w/ variants + error simulation, delay, drop,
  breakpoint). `tests.rs` mirrors the backend's spec so both engines agree.
- `tls/` — `CertAuthority`: generates + persists a root CA, mints and caches a
  per-host leaf, and terminates client TLS. **The CA private key never leaves
  the machine** (0600, never uploaded — only the public cert is registered).
- `breakpoint/` — registry of paused flows (oneshot channels keyed by flow id).
- `uplink/` — the backend WebSocket client: pairing handshake, rule sync,
  breakpoint resume, control commands, a **bounded** flow-event queue (drop +
  count on backpressure so the hot path never stalls), heartbeat stats, and
  reconnect-with-backoff.
- `proxy/` — the capture pipeline tying it all together.

## Security model

- The root CA can mint a certificate for any host, so its private key is as
  sensitive as the traffic itself. It's stored owner-only under the platform
  data dir and is never transmitted. Uninstalling the CA or deleting the data
  dir fully revokes interception.
- Certificate **pinning** in an app defeats MITM by design; the agent surfaces a
  `pinningDetected` heuristic rather than trying to bypass it.

## Scaffold notes

The capture lifecycle, rule/breakpoint/uplink wiring, and wire types are
complete and exact. Two areas are intentionally condensed and marked in-code for
a production pass: the upstream fetch (`proxy::ProxyEngine::forward_upstream`,
currently synthesizes a response — drop in a `hyper` client) and a few deep
rustls/rcgen calls in `tls` (pin to a locked crate version). HTTP/2 & HTTP/3
capture reuse the same `Flow`/hook model; only the framing layer differs.
