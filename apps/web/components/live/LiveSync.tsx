'use client';

import * as React from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { useFlowStore } from '@/stores/flow-store';
import { fetchSessionFlows } from '@/lib/api/flows-api';
import { StreamClient } from '@/lib/ws/stream-client';
import { setActiveClient } from '@/lib/ws/active-client';

/**
 * Bridges the live backend into the flow store: loads recent history over REST,
 * then opens the WebSocket stream so new captures append in real time. Renders
 * nothing. Re-runs if the active session changes.
 */
export function LiveSync() {
  const sessionId = useAuthStore((s) => s.ctx.sessionId);
  const token = useAuthStore((s) => s.token);

  React.useEffect(() => {
    if (!sessionId || !token) return;

    const store = useFlowStore.getState();
    store.clear();

    let cancelled = false;

    // 1) Backfill history (oldest-first).
    fetchSessionFlows(sessionId)
      .then((flows) => {
        if (cancelled) return;
        const s = useFlowStore.getState();
        for (const f of flows) s.addFlow(f);
        const last = flows[flows.length - 1];
        if (last && !useFlowStore.getState().selectedId) {
          s.select(last.id);
        }
      })
      .catch(() => {
        /* history is best-effort; live stream still applies */
      });

    // 2) Live stream for new flows.
    const client = new StreamClient({ sessionId, token });
    setActiveClient(client);
    client.connect();

    return () => {
      cancelled = true;
      client.close();
      setActiveClient(null);
    };
  }, [sessionId, token]);

  return null;
}
