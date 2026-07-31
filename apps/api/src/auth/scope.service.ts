import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Resolves the owning Organization for a request, given whichever tenancy id
 * happens to be in the route. Used by RolesGuard and by services that need to
 * enforce org-scoped access. Walks the tenancy chain:
 *
 *   organizationId
 *   workspaceId  -> organizationId
 *   projectId    -> workspace -> organizationId
 *   sessionId    -> project   -> workspace -> organizationId
 *   ruleId/mockId-> workspace -> organizationId
 *
 * Results are intentionally not cached here; the individual lookups are single
 * indexed reads and the guard runs once per request.
 */
@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  private pick(req: Record<string, unknown>, key: string): string | undefined {
    const params = (req.params ?? {}) as Record<string, string>;
    const query = (req.query ?? {}) as Record<string, string>;
    const body = (req.body ?? {}) as Record<string, string>;
    return params[key] ?? query[key] ?? body[key];
  }

  async resolveOrganizationId(req: Record<string, unknown>): Promise<string | null> {
    const direct = this.pick(req, 'organizationId') ?? this.pick(req, 'orgId');
    if (direct) return direct;

    const workspaceId = this.pick(req, 'workspaceId');
    if (workspaceId) return this.orgOfWorkspace(workspaceId);

    const projectId = this.pick(req, 'projectId');
    if (projectId) return this.orgOfProject(projectId);

    const sessionId = this.pick(req, 'sessionId') ?? this.pick(req, 'id');
    if (sessionId) {
      const org = await this.orgOfSession(sessionId);
      if (org) return org;
    }

    const ruleId = this.pick(req, 'ruleId');
    if (ruleId) {
      const rule = await this.prisma.rule.findUnique({ where: { id: ruleId } });
      if (rule) return this.orgOfWorkspace(rule.workspaceId);
    }
    return null;
  }

  async orgOfWorkspace(workspaceId: string): Promise<string | null> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { organizationId: true },
    });
    return ws?.organizationId ?? null;
  }

  async orgOfProject(projectId: string): Promise<string | null> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { workspace: { select: { organizationId: true } } },
    });
    return project?.workspace.organizationId ?? null;
  }

  async orgOfSession(sessionId: string): Promise<string | null> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { project: { select: { workspace: { select: { organizationId: true } } } } },
    });
    return session?.project.workspace.organizationId ?? null;
  }

  /** Assert the user is a member of the org; returns membership or throws null. */
  async membershipOf(userId: string, organizationId: string) {
    return this.prisma.membership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
    });
  }
}
