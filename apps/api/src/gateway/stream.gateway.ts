import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import { breakpointEditSchema, type BackendToBrowser, type BrowserToBackend } from '@netlens/shared';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeBus } from '../realtime/realtime-bus.service';
import { AgentRegistry } from './agent-registry.service';
import type { JwtAccessPayload } from '../auth/auth.types';

interface BrowserConn {
  userId: string;
  sessionId?: string;
  workspaceId?: string;
  off?: () => void;
}

/**
 * The browser connects here (ws://.../stream) and subscribes to one session.
 * It receives the fan-out of flow/breakpoint events (via RealtimeBus) and can
 * send breakpoint resumes + capture control commands, which we route to the
 * owning workspace's agent.
 *
 * Auth: the first frame must be stream.subscribe carrying a valid access JWT.
 */
@WebSocketGateway({ path: '/stream' })
export class StreamGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(StreamGateway.name);
  private readonly conns = new WeakMap<WebSocket, BrowserConn>();

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly bus: RealtimeBus,
    private readonly registry: AgentRegistry,
  ) {}

  handleConnection(client: WebSocket, _req: IncomingMessage): void {
    client.on('message', (raw: Buffer) => void this.onMessage(client, raw));
  }

  handleDisconnect(client: WebSocket): void {
    this.conns.get(client)?.off?.();
    this.conns.delete(client);
  }

  private send(client: WebSocket, msg: BackendToBrowser): void {
    if (client.readyState === client.OPEN) client.send(JSON.stringify(msg));
  }

  private async onMessage(client: WebSocket, raw: Buffer): Promise<void> {
    let msg: BrowserToBackend;
    try {
      msg = JSON.parse(raw.toString()) as BrowserToBackend;
    } catch {
      return;
    }

    switch (msg.t) {
      case 'stream.subscribe':
        return this.onSubscribe(client, msg);

      case 'breakpoint.resume': {
        const conn = this.conns.get(client);
        if (!conn?.workspaceId) return;
        const parsed = breakpointEditSchema.safeParse(msg.edit);
        if (!parsed.success) {
          this.logger.warn('rejected invalid breakpoint edit');
          return;
        }
        this.bus.requestBreakpointResume(conn.workspaceId, parsed.data);
        return;
      }

      case 'control': {
        const conn = this.conns.get(client);
        if (!conn?.workspaceId) return;
        this.bus.sendControl(conn.workspaceId, msg.command);
        return;
      }

      case 'breakpoint.config': {
        const conn = this.conns.get(client);
        if (!conn?.workspaceId) return;
        this.bus.requestBreakpointConfig(conn.workspaceId, {
          enabled: !!msg.enabled,
          armed: Array.isArray(msg.armed) ? msg.armed : [],
        });
        return;
      }
    }
  }

  private async onSubscribe(
    client: WebSocket,
    msg: Extract<BrowserToBackend, { t: 'stream.subscribe' }>,
  ): Promise<void> {
    let payload: JwtAccessPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtAccessPayload>(msg.token);
    } catch {
      client.close(4401, 'invalid token');
      return;
    }

    // resolve the workspace behind the session for control routing
    const session = await this.prisma.session.findUnique({
      where: { id: msg.sessionId },
      select: { agent: { select: { workspaceId: true } }, project: { select: { workspace: { select: { id: true } } } } },
    });
    if (!session) {
      client.close(4404, 'session not found');
      return;
    }
    const workspaceId = session.agent?.workspaceId ?? session.project.workspace.id;

    // tear down any prior subscription on this socket, then (re)subscribe
    this.conns.get(client)?.off?.();
    const off = this.bus.onSessionMessage(msg.sessionId, (m) => this.send(client, m));
    this.conns.set(client, { userId: payload.sub, sessionId: msg.sessionId, workspaceId, off });

    this.send(client, { t: 'stream.hello', sessionId: msg.sessionId });
    this.send(client, {
      t: 'agent.status',
      online: this.registry.isOnline(workspaceId),
      stats: this.registry.get(workspaceId)?.lastStats,
      proxy: this.registry.proxyInfo(workspaceId) ?? { host: null, port: null },
    });
  }
}
