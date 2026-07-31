import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
} from '@nestjs/websockets';
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import type { AgentToBackend, BackendToAgent, BreakpointEdit } from '@netlens/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { FlowIngestService } from '../flows/flow-ingest.service';
import { RulesSyncService } from '../rules/rules-sync.service';
import { AgentRegistry } from './agent-registry.service';
import { RealtimeBus } from '../realtime/realtime-bus.service';

/**
 * The desktop agent connects here (ws://.../agent). Message framing is our own
 * tagged-union protocol (field `t`), NOT Nest's default { event, data } shape,
 * so we bind a raw 'message' listener in handleConnection rather than using
 * @SubscribeMessage.
 *
 * Responsibilities:
 *   - authenticate the agent by pairing token (hash compare vs Agent row),
 *   - relay captured flows into the ingest buffer AND fan them out to browsers,
 *   - relay breakpoint hits to browsers and resumes back to the agent,
 *   - push the current ruleset on connect and keep the registry updated.
 */
@WebSocketGateway({ path: '/agent' })
export class AgentGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(AgentGateway.name);
  /** socket -> the workspace it authenticated as (set after agent.hello) */
  private readonly socketWorkspace = new WeakMap<WebSocket, string>();
  /** per-workspace teardown of bus subscriptions */
  private readonly unsubscribers = new Map<string, Array<() => void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly ingest: FlowIngestService,
    private readonly rulesSync: RulesSyncService,
    private readonly registry: AgentRegistry,
    private readonly bus: RealtimeBus,
  ) {}

  handleConnection(client: WebSocket, _req: IncomingMessage): void {
    client.on('message', (raw: Buffer) => {
      void this.onMessage(client, raw);
    });
  }

  handleDisconnect(client: WebSocket): void {
    const workspaceId = this.socketWorkspace.get(client);
    if (!workspaceId) return;
    // Tell any watching dashboards the proxy just went offline (so the phone-
    // setup panel stops showing a now-dead IP:port).
    const conn = this.registry.get(workspaceId);
    if (conn) {
      this.bus.publishToSession(conn.sessionId, {
        t: 'agent.status',
        online: false,
        proxy: { host: null, port: null },
      });
    }
    this.registry.unregister(workspaceId);
    this.unsubscribers.get(workspaceId)?.forEach((off) => off());
    this.unsubscribers.delete(workspaceId);
    void this.prisma.agent.updateMany({ where: { workspaceId }, data: { online: false } });
  }

  private send(client: WebSocket, msg: BackendToAgent): void {
    client.send(JSON.stringify(msg));
  }

  private async onMessage(client: WebSocket, raw: Buffer): Promise<void> {
    let msg: AgentToBackend;
    try {
      msg = JSON.parse(raw.toString()) as AgentToBackend;
    } catch {
      this.logger.warn('dropped non-JSON agent frame');
      return;
    }

    // Everything except the hello requires an authenticated socket. A non-hello
    // frame arriving before auth is normal (the agent's first stats/flow frames
    // can race the async pairing handshake), so just drop it rather than tearing
    // the socket down — killing it here would bounce a legitimate agent whose
    // hello simply hasn't been processed yet. Frames from a client that never
    // sends a valid hello stay unauthenticated and are silently ignored forever.
    if (msg.t !== 'agent.hello' && !this.socketWorkspace.has(client)) {
      return;
    }

    switch (msg.t) {
      case 'agent.hello':
        return this.onHello(client, msg);

      case 'flow.start': {
        const ws = this.socketWorkspace.get(client)!;
        this.ingest.enqueueStart(msg.flow);
        this.bus.publishToSession(msg.flow.sessionId, { t: 'flow.start', flow: msg.flow });
        void ws;
        return;
      }
      case 'flow.update': {
        // sessionId is needed to route; the ingest buffer already knows it, but
        // we look it up from the patch when present, else rely on prior start.
        const sessionId = (msg.patch.sessionId as string) ?? '';
        this.ingest.enqueueUpdate(sessionId, msg.flowId, msg.patch);
        if (sessionId) this.bus.publishToSession(sessionId, { t: 'flow.update', flowId: msg.flowId, patch: msg.patch });
        return;
      }
      case 'flow.complete':
        this.ingest.enqueueComplete(msg.flow);
        this.bus.publishToSession(msg.flow.sessionId, { t: 'flow.complete', flow: msg.flow });
        return;

      case 'ws.message':
        // persistence of ws frames is handled by a dedicated path; fan out live
        this.bus.publishToSession(
          (msg.message as { sessionId?: string }).sessionId ?? '',
          { t: 'ws.message', message: msg.message },
        );
        return;

      case 'breakpoint.hit':
        this.bus.publishToSession(msg.flow.sessionId, {
          t: 'breakpoint.hit',
          flowId: msg.flowId,
          phase: msg.phase,
          flow: msg.flow,
        });
        return;

      case 'agent.stats': {
        const ws = this.socketWorkspace.get(client)!;
        this.registry.updateStats(ws, { captured: msg.captured, memBytes: msg.memBytes });
        return;
      }
      case 'agent.error':
        this.logger.error(`agent error ${msg.code}: ${msg.message}`);
        return;
    }
  }

  private async onHello(
    client: WebSocket,
    msg: Extract<AgentToBackend, { t: 'agent.hello' }>,
  ): Promise<void> {
    const agent = await this.prisma.agent.findUnique({ where: { id: msg.agentId } });
    const providedHash = createHash('sha256').update(msg.pairingToken).digest('hex');
    const devSecret = this.config.get<string>('agent.pairingSecret');
    const devHash = createHash('sha256').update(devSecret ?? '').digest('hex');

    const ok = agent
      ? agent.pairingHash === providedHash
      : providedHash === devHash; // dev fallback when no Agent row provisioned

    if (!ok || !agent) {
      this.logger.warn(`agent ${msg.agentId} failed pairing`);
      client.close(4401, 'invalid pairing token');
      return;
    }

    const workspaceId = agent.workspaceId;

    // resolve or create the active capture session for this agent
    const project = await this.prisma.project.findFirst({ where: { workspaceId } });
    if (!project) {
      client.close(4404, 'no project for workspace');
      return;
    }
    let session = await this.prisma.session.findFirst({
      where: { agentId: agent.id, endedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    session ??= await this.prisma.session.create({
      data: { projectId: project.id, agentId: agent.id, name: `Live capture` },
    });

    const proxy = { host: msg.lanIp ?? null, port: msg.proxyPort ?? null };

    this.socketWorkspace.set(client, workspaceId);
    this.registry.register({
      socket: client,
      agentId: agent.id,
      workspaceId,
      sessionId: session.id,
      platform: msg.platform,
      connectedAt: Date.now(),
      proxyHost: proxy.host,
      proxyPort: proxy.port,
    });
    await this.prisma.agent.update({ where: { id: agent.id }, data: { online: true, lastSeenAt: new Date() } });

    // subscribe to browser-originated messages for this workspace
    const offResume = this.bus.onBreakpointResume(workspaceId, (edit: BreakpointEdit) => {
      this.send(client, { t: 'breakpoint.resume', edit });
    });
    const offControl = this.bus.onControl(workspaceId, (command) => {
      this.send(client, { t: 'agent.command', command });
    });
    const offBpConfig = this.bus.onBreakpointConfig(workspaceId, (cfg) => {
      this.send(client, { t: 'breakpoint.config', enabled: cfg.enabled, armed: cfg.armed });
    });
    this.unsubscribers.set(workspaceId, [offResume, offControl, offBpConfig]);

    // welcome + push the current ruleset
    this.send(client, {
      t: 'agent.welcome',
      sessionId: session.id,
      heartbeatMs: this.config.get<number>('agent.heartbeatMs') ?? 15000,
    });
    const rules = await this.rulesSync.loadWorkspaceRules(workspaceId);
    this.send(client, { t: 'rules.sync', rules });

    // Tell already-connected dashboards where the phone should point its proxy.
    this.bus.publishToSession(session.id, { t: 'agent.status', online: true, proxy });
    this.logger.log(
      `agent ${agent.id} paired -> workspace ${workspaceId} session ${session.id} proxy ${proxy.host ?? '?'}:${proxy.port ?? '?'}`,
    );
  }
}
