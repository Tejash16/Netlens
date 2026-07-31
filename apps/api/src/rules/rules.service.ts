import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { CreateRuleInput, Rule, UpdateRuleInput } from '@netlens/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../auth/scope.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { RulesSyncService } from './rules-sync.service';

/**
 * CRUD for the manipulation ruleset. Every mutation:
 *   1. checks the caller is a member of the owning org,
 *   2. writes an audit-log entry,
 *   3. re-syncs the full enabled ruleset to the connected agent so the change
 *      takes effect on live traffic within one round-trip.
 */
@Injectable()
export class RulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly sync: RulesSyncService,
  ) {}

  private async assertMember(user: AuthUser, workspaceId: string): Promise<string> {
    const organizationId = await this.scope.orgOfWorkspace(workspaceId);
    if (!organizationId) throw new NotFoundException('Workspace not found');
    const m = await this.scope.membershipOf(user.userId, organizationId);
    if (!m) throw new ForbiddenException('Not a member of this organization');
    return organizationId;
  }

  private toDomain(row: {
    id: string; workspaceId: string; name: string; enabled: boolean; priority: number;
    matcher: unknown; actions: unknown; createdAt: Date; updatedAt: Date;
  }): Rule {
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      name: row.name,
      enabled: row.enabled,
      priority: row.priority,
      matcher: row.matcher as Rule['matcher'],
      actions: row.actions as Rule['actions'],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async list(user: AuthUser, workspaceId: string): Promise<Rule[]> {
    await this.assertMember(user, workspaceId);
    const rows = await this.prisma.rule.findMany({
      where: { workspaceId },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r) => this.toDomain(r));
  }

  async create(user: AuthUser, workspaceId: string, input: CreateRuleInput): Promise<Rule> {
    const organizationId = await this.assertMember(user, workspaceId);
    const row = await this.prisma.rule.create({
      data: {
        workspaceId,
        name: input.name,
        enabled: input.enabled ?? true,
        priority: input.priority ?? 100,
        matcher: input.matcher as never,
        actions: input.actions as never,
      },
    });
    const rule = this.toDomain(row);
    await this.audit.writeLog({ organizationId, userId: user.userId, action: 'rule.create', targetType: 'rule', targetId: rule.id, metadata: { name: rule.name } });
    await this.sync.pushWorkspaceRules(workspaceId);
    return rule;
  }

  async update(user: AuthUser, workspaceId: string, ruleId: string, input: UpdateRuleInput): Promise<Rule> {
    const organizationId = await this.assertMember(user, workspaceId);
    const existing = await this.prisma.rule.findUnique({ where: { id: ruleId } });
    if (!existing || existing.workspaceId !== workspaceId) throw new NotFoundException('Rule not found');

    const row = await this.prisma.rule.update({
      where: { id: ruleId },
      data: {
        name: input.name ?? existing.name,
        enabled: input.enabled ?? existing.enabled,
        priority: input.priority ?? existing.priority,
        matcher: (input.matcher ?? existing.matcher) as never,
        actions: (input.actions ?? existing.actions) as never,
      },
    });
    const rule = this.toDomain(row);
    await this.audit.writeLog({ organizationId, userId: user.userId, action: 'rule.update', targetType: 'rule', targetId: ruleId });
    await this.sync.pushWorkspaceRules(workspaceId);
    return rule;
  }

  async remove(user: AuthUser, workspaceId: string, ruleId: string): Promise<void> {
    const organizationId = await this.assertMember(user, workspaceId);
    const existing = await this.prisma.rule.findUnique({ where: { id: ruleId } });
    if (!existing || existing.workspaceId !== workspaceId) throw new NotFoundException('Rule not found');
    await this.prisma.rule.delete({ where: { id: ruleId } });
    await this.audit.writeLog({ organizationId, userId: user.userId, action: 'rule.delete', targetType: 'rule', targetId: ruleId });
    await this.sync.pushWorkspaceRules(workspaceId);
  }

  async setEnabled(user: AuthUser, workspaceId: string, ruleId: string, enabled: boolean): Promise<Rule> {
    return this.update(user, workspaceId, ruleId, { enabled });
  }
}
