#!/bin/sh
# Netlens agent container entrypoint. Must stay LF-terminated (.gitattributes
# pins *.sh to eol=lf) — a CRLF shebang fails with a misleading
# "no such file or directory".
set -eu

DATA="${AGENT_DATA_DIR:-/data}"
mkdir -p "$DATA"

# Pin the agent identity. The agent reads <data_dir>/agent-id and only mints a
# UUID when it is missing, so writing it here makes the id deterministic — which
# it has to be, because agent.gateway's onHello does `if (!ok || !agent)
# close(4401)`. Pairing only succeeds if the API seeded an Agent row with
# exactly this id.
#
# An `if` block rather than a `[ ... ] && ...` chain: under `set -e` a trailing
# failed && test would terminate the script.
if [ -n "${NETLENS_AGENT_ID:-}" ] && [ ! -s "$DATA/agent-id" ]; then
  printf '%s' "$NETLENS_AGENT_ID" > "$DATA/agent-id"
  echo "[netlens-agent] pinned agent-id=$NETLENS_AGENT_ID"
fi

# Generate (first run) and export the root CA into the bind mount so the Windows
# host can import it. `cert export` loads-or-creates the CA itself, so this does
# not need a running agent. Idempotent and ~1ms, so it runs every start —
# guaranteeing the PEM is present even if the user deleted it.
netlens-agent cert export --out "$DATA/netlens-ca.pem"
# Same bytes, second name: Android's certificate importer expects .crt.
cp "$DATA/netlens-ca.pem" "$DATA/netlens-ca.crt"
echo "[netlens-agent] root CA exported to ./.netlens/netlens-ca.crt — import it on the host"

if [ -z "${AGENT_ADVERTISE_HOST:-}" ]; then
  echo "[netlens-agent] WARNING: AGENT_ADVERTISE_HOST is unset. The dashboard will"
  echo "[netlens-agent]          advertise this container's bridge IP, which no phone"
  echo "[netlens-agent]          on your LAN can reach. Run ./start.ps1, or set"
  echo "[netlens-agent]          HOST_LAN_IP in .env, to fix the phone setup panel."
fi

exec netlens-agent start
