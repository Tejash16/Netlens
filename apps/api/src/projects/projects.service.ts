import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../auth/scope.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';

export interface CreateProjectInput {
  name: string;
  color?: string;
}
export interface UpdateProjectInput {
  name?: string;
  color?: string;
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
  ) {}

  private async assertMemberByWorkspace(user: AuthUser, workspaceId: string): Promise<string> {
    const organizationId = await this.scope.orgOfWorkspace(workspaceId);
    if (!organizationId) throw new NotFoundException('Workspace not found');
    const m = await this.scope.membershipOf(user.userId, organizationId);
    if (!m) throw new ForbiddenException('Not a member of this organization');
    return organizationId;
  }

  async list(user: AuthUser, workspaceId: string) {
    await this.assertMemberByWorkspace(user, workspaceId);
    return this.prisma.project.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(user: AuthUser, workspaceId: string, input: CreateProjectInput) {
    const organizationId = await this.assertMemberByWorkspace(user, workspaceId);
    const project = await this.prisma.project.create({
      data: { workspaceId, name: input.name, color: input.color ?? null },
    });
    await this.audit.writeLog({
      organizationId,
      userId: user.userId,
      action: 'project.create',
      targetType: 'project',
      targetId: project.id,
      metadata: { name: project.name },
    });
    return project;
  }

  async get(user: AuthUser, projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Project not found');
    await this.assertMemberByWorkspace(user, project.workspaceId);
    return project;
  }

  async update(user: AuthUser, projectId: string, input: UpdateProjectInput) {
    const project = await this.get(user, projectId);
    const organizationId = await this.scope.orgOfWorkspace(project.workspaceId);
    const updated = await this.prisma.project.update({
      where: { id: project.id },
      data: {
        name: input.name ?? project.name,
        color: input.color ?? project.color,
      },
    });
    await this.audit.writeLog({
      organizationId: organizationId ?? '',
      userId: user.userId,
      action: 'project.update',
      targetType: 'project',
      targetId: project.id,
      metadata: { ...input },
    });
    return updated;
  }

  async remove(user: AuthUser, projectId: string) {
    const project = await this.get(user, projectId);
    const organizationId = await this.scope.orgOfWorkspace(project.workspaceId);
    await this.prisma.project.delete({ where: { id: project.id } });
    await this.audit.writeLog({
      organizationId: organizationId ?? '',
      userId: user.userId,
      action: 'project.delete',
      targetType: 'project',
      targetId: project.id,
    });
    return { deleted: true };
  }
}
