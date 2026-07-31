import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../auth/scope.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';

export interface CreateSessionInput {
  name: string;
  agentId?: string;
}
export interface UpdateSessionInput {
  name?: string;
  /** set to end the capture session */
  end?: boolean;
}

/**
 * A Session is one capture run bound to a project (and optionally an agent).
 * Flows stream into it; flowCount is denormalized for cheap list rendering and
 * kept up to date by the ingestion path.
 */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
  ) {}

  private async assertMemberByProject(user: AuthUser, projectId: string): Promise<string> {
    const organizationId = await this.scope.orgOfProject(projectId);
    if (!organizationId) throw new NotFoundException('Project not found');
    const m = await this.scope.membershipOf(user.userId, organizationId);
    if (!m) throw new ForbiddenException('Not a member of this organization');
    return organizationId;
  }

  async list(user: AuthUser, projectId: string) {
    await this.assertMemberByProject(user, projectId);
    return this.prisma.session.findMany({
      where: { projectId },
      orderBy: { startedAt: 'desc' },
    });
  }

  async create(user: AuthUser, projectId: string, input: CreateSessionInput) {
    const organizationId = await this.assertMemberByProject(user, projectId);
    const session = await this.prisma.session.create({
      data: {
        projectId,
        name: input.name,
        agentId: input.agentId ?? null,
      },
    });
    await this.audit.writeLog({
      organizationId,
      userId: user.userId,
      action: 'session.create',
      targetType: 'session',
      targetId: session.id,
      metadata: { name: session.name },
    });
    return session;
  }

  async get(user: AuthUser, sessionId: string) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Session not found');
    await this.assertMemberByProject(user, session.projectId);
    return session;
  }

  async update(user: AuthUser, sessionId: string, input: UpdateSessionInput) {
    const session = await this.get(user, sessionId);
    const organizationId = await this.scope.orgOfProject(session.projectId);
    const updated = await this.prisma.session.update({
      where: { id: session.id },
      data: {
        name: input.name ?? session.name,
        endedAt: input.end ? new Date() : session.endedAt,
      },
    });
    await this.audit.writeLog({
      organizationId: organizationId ?? '',
      userId: user.userId,
      action: input.end ? 'session.end' : 'session.update',
      targetType: 'session',
      targetId: session.id,
      metadata: { ...input },
    });
    return updated;
  }

  async remove(user: AuthUser, sessionId: string) {
    const session = await this.get(user, sessionId);
    const organizationId = await this.scope.orgOfProject(session.projectId);
    await this.prisma.session.delete({ where: { id: session.id } });
    await this.audit.writeLog({
      organizationId: organizationId ?? '',
      userId: user.userId,
      action: 'session.delete',
      targetType: 'session',
      targetId: session.id,
    });
    return { deleted: true };
  }
}
