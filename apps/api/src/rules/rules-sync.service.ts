import { Injectable } from '@nestjs/common';
import type { Rule } from '@netlens/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AgentRegistry } from '../gateway/agent-registry.service';

/**
 * Pushes the authoritative ruleset to the live agent. Called on every rule
 * mutation and once when an agent (re)connects, so the agent's in-memory engine
 * is always eventually-consistent with the DB within one round trip.
 */
@Injectable()
export class RulesSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AgentRegistry,
  ) {}

  async loadWorkspaceRules(workspaceId: string): Promise<Rule[]> {
    const rows = await this.prisma.rule.findMany({
      where: { workspaceId, enabled: true },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      name: r.name,
      enabled: r.enabled,
      priority: r.priority,
      matcher: r.matcher as unknown as Rule['matcher'],
      actions: r.actions as unknown as Rule['actions'],
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  /** Load + send. No-op (but harmless) if the agent is offline. */
  async pushWorkspaceRules(workspaceId: string): Promise<boolean> {
    if (!this.registry.isOnline(workspaceId)) return false;
    const rules = await this.loadWorkspaceRules(workspaceId);
    return this.registry.sendToWorkspace(workspaceId, { t: 'rules.sync', rules });
  }
}
