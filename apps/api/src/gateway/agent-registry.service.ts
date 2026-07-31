import { Injectable, Logger } from '@nestjs/common';
import type { WebSocket } from 'ws';
import type { BackendToAgent } from '@netlens/shared';

interface AgentConn {
  socket: WebSocket;
  agentId: string;
  workspaceId: string;
  sessionId: string;
  platform: string;
  connectedAt: number;
  lastStats?: { captured: number; memBytes: number };
  /** where the phone should point its proxy (reported by the agent on hello) */
  proxyHost?: string | null;
  proxyPort?: number | null;
}

/**
 * Tracks which agent socket serves which workspace, so the rest of the backend
 * can route messages to "the agent for workspace W" without knowing about the
 * gateway. One workspace = at most one live agent in this MVP; a Map is enough.
 *
 * SCALE NOTE: with multiple API pods this must become Redis-backed (store which
 * pod owns which agent; route cross-pod via pub/sub). The interface here is the
 * seam where that swap happens — callers only ever use sendToWorkspace().
 */
@Injectable()
export class AgentRegistry {
  private readonly logger = new Logger(AgentRegistry.name);
  private readonly byWorkspace = new Map<string, AgentConn>();

  register(conn: AgentConn): void {
    this.byWorkspace.set(conn.workspaceId, conn);
    this.logger.log(`agent ${conn.agentId} online for workspace ${conn.workspaceId}`);
  }

  unregister(workspaceId: string): void {
    this.byWorkspace.delete(workspaceId);
    this.logger.log(`agent for workspace ${workspaceId} offline`);
  }

  get(workspaceId: string): AgentConn | undefined {
    return this.byWorkspace.get(workspaceId);
  }

  isOnline(workspaceId: string): boolean {
    return this.byWorkspace.has(workspaceId);
  }

  /** The proxy host:port the phone should point at, if an agent is online. */
  proxyInfo(workspaceId: string): { host: string | null; port: number | null } | undefined {
    const conn = this.byWorkspace.get(workspaceId);
    if (!conn) return undefined;
    return { host: conn.proxyHost ?? null, port: conn.proxyPort ?? null };
  }

  updateStats(workspaceId: string, stats: { captured: number; memBytes: number }): void {
    const conn = this.byWorkspace.get(workspaceId);
    if (conn) conn.lastStats = stats;
  }

  /** Send a typed backend->agent message to the workspace's agent, if online. */
  sendToWorkspace(workspaceId: string, msg: BackendToAgent): boolean {
    const conn = this.byWorkspace.get(workspaceId);
    if (!conn || conn.socket.readyState !== conn.socket.OPEN) return false;
    conn.socket.send(JSON.stringify(msg));
    return true;
  }
}
