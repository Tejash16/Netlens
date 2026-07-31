'use client';

import type {
  ArmedBreakpoint,
  BackendToBrowser,
  BreakpointEdit,
  BrowserToBackend,
} from '@netlens/shared';
import { useFlowStore } from '@/stores/flow-store';
import { useBreakpointStore } from '@/stores/breakpoint-store';
import { useConnectionStore } from '@/stores/connection-store';

/**
 * Typed browser <-> backend stream client. Parses `BackendToBrowser` frames and
 * dispatches them into the Zustand stores (the same mutations the UI would see
 * from a live agent). Reconnects with capped exponential backoff.
 *
 * In this scaffold the app renders from seeded mock data, so the client is
 * optional — point `NEXT_PUBLIC_WS_URL` at a running backend to go live.
 */
export interface StreamClientOptions {
  url?: string;
  sessionId: string;
  token: string;
  onStatus?: (online: boolean) => void;
}

export class StreamClient {
  private ws: WebSocket | null = null;
  private closed = false;
  private attempt = 0;
  private readonly url: string;

  constructor(private readonly opts: StreamClientOptions) {
    const base =
      opts.url ??
      process.env.NEXT_PUBLIC_WS_URL ??
      'ws://localhost:4000';
    this.url = `${base.replace(/\/$/, '')}/stream`;
  }

  connect(): void {
    this.closed = false;
    this.open();
  }

  private open(): void {
    if (this.closed) return;
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.send({ t: 'stream.subscribe', sessionId: this.opts.sessionId, token: this.opts.token });
    };
    ws.onmessage = (ev) => {
      try {
        this.dispatch(JSON.parse(ev.data as string) as BackendToBrowser);
      } catch {
        /* ignore malformed frame */
      }
    };
    ws.onclose = () => this.scheduleReconnect();
    ws.onerror = () => ws.close();
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.attempt += 1;
    const delay = Math.min(30_000, 500 * 2 ** this.attempt);
    setTimeout(() => this.open(), delay);
  }

  private dispatch(msg: BackendToBrowser): void {
    const flowStore = useFlowStore.getState();
    const bpStore = useBreakpointStore.getState();
    switch (msg.t) {
      case 'flow.start':
        flowStore.addFlow(msg.flow);
        break;
      case 'flow.update':
        flowStore.updateFlow(msg.flowId, msg.patch);
        break;
      case 'flow.complete':
        flowStore.completeFlow(msg.flow);
        break;
      case 'ws.message':
        flowStore.addWsMessage(msg.message);
        break;
      case 'breakpoint.hit':
        // Always surface a held flow: the AGENT decides what to hold (armed
        // endpoints while the master switch is on, or an explicit breakpoint
        // rule). If it paused something, the user must be able to see + resume
        // it — otherwise the phone stays frozen with no way out.
        bpStore.enqueue({ flowId: msg.flowId, phase: msg.phase, flow: msg.flow });
        break;
      case 'agent.status':
        useConnectionStore.getState().setStatus({
          online: msg.online,
          proxyHost: msg.proxy?.host ?? null,
          proxyPort: msg.proxy?.port ?? null,
        });
        this.opts.onStatus?.(msg.online);
        // When the agent (re)connects, resend the current breakpoint config so
        // armed endpoints + the master switch survive an agent restart.
        if (msg.online) {
          const bp = useBreakpointStore.getState();
          this.sendBreakpointConfig(bp.enabled, bp.armed);
        }
        break;
      case 'stream.hello':
        break;
    }
  }

  send(msg: BrowserToBackend): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  resumeBreakpoint(edit: BreakpointEdit): void {
    this.send({ t: 'breakpoint.resume', edit });
  }

  sendBreakpointConfig(enabled: boolean, armed: ArmedBreakpoint[]): void {
    this.send({ t: 'breakpoint.config', enabled, armed });
  }

  control(command: 'pause' | 'resume' | 'clear'): void {
    this.send({ t: 'control', command });
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }
}
