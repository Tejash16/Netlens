import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../auth/scope.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';

export interface CreateWorkspaceInput {
  name: string;
}
export interface UpdateWorkspaceInput {
  name?: string;
}

/**
 * Workspaces are the primary team boundary inside an org: rules, mocks,
 * certificates and agents all hang off a workspace. Every method verifies the
 * caller is a member of the owning org (the RolesGuard covers role level; this
 * belt-and-braces check covers membership even on routes without @Roles()).
 */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
  ) {}

  private async assertMember(user: AuthUser, organizationId: string) {
    const m = await this.scope.membershipOf(user.userId, organizationId);
    if (!m) throw new ForbiddenException('Not a member of this organization');
    return m;
  }

  async list(user: AuthUser, organizationId: string) {
    await this.assertMember(user, organizationId);
    return this.prisma.workspace.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(user: AuthUser, organizationId: string, input: CreateWorkspaceInput) {
    await this.assertMember(user, organizationId);
    const ws = await this.prisma.workspace.create({
      data: { organizationId, name: input.name },
    });
    await this.audit.writeLog({
      organizationId,
      userId: user.userId,
      action: 'workspace.create',
      targetType: 'workspace',
      targetId: ws.id,
      metadata: { name: ws.name },
    });
    return ws;
  }

  async get(user: AuthUser, workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new NotFoundException('Workspace not found');
    await this.assertMember(user, ws.organizationId);
    return ws;
  }

  async update(user: AuthUser, workspaceId: string, input: UpdateWorkspaceInput) {
    const ws = await this.get(user, workspaceId);
    const updated = await this.prisma.workspace.update({
      where: { id: ws.id },
      data: { name: input.name ?? ws.name },
    });
    await this.audit.writeLog({
      organizationId: ws.organizationId,
      userId: user.userId,
      action: 'workspace.update',
      targetType: 'workspace',
      targetId: ws.id,
      metadata: { ...input },
    });
    return updated;
  }

  async remove(user: AuthUser, workspaceId: string) {
    const ws = await this.get(user, workspaceId);
    await this.prisma.workspace.delete({ where: { id: ws.id } });
    await this.audit.writeLog({
      organizationId: ws.organizationId,
      userId: user.userId,
      action: 'workspace.delete',
      targetType: 'workspace',
      targetId: ws.id,
    });
    return { deleted: true };
  }
}
