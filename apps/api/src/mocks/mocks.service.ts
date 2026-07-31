import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../auth/scope.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';

export interface MockInput {
  name: string;
  method: string;
  urlPattern: string;
  statusCode?: number;
  headers?: { name: string; value: string }[];
  body?: string;
  delayMs?: number;
  enabled?: boolean;
}

/**
 * Standalone mock endpoints (distinct from mockResponse rule actions): these
 * are served by the built-in REST client / local mock server so you can stand
 * up a fake API without any upstream. Rules mock *intercepted* traffic; Mocks
 * serve *originated* requests.
 */
@Injectable()
export class MocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
  ) {}

  private async assertMember(user: AuthUser, workspaceId: string): Promise<string> {
    const orgId = await this.scope.orgOfWorkspace(workspaceId);
    if (!orgId) throw new NotFoundException('Workspace not found');
    if (!(await this.scope.membershipOf(user.userId, orgId))) {
      throw new ForbiddenException('Not a member of this organization');
    }
    return orgId;
  }

  list(user: AuthUser, workspaceId: string) {
    return this.assertMember(user, workspaceId).then(() =>
      this.prisma.mock.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' } }),
    );
  }

  async create(user: AuthUser, workspaceId: string, input: MockInput) {
    const orgId = await this.assertMember(user, workspaceId);
    const mock = await this.prisma.mock.create({
      data: {
        workspaceId,
        name: input.name,
        method: input.method.toUpperCase(),
        urlPattern: input.urlPattern,
        statusCode: input.statusCode ?? 200,
        headers: (input.headers ?? undefined) as never,
        body: input.body ?? null,
        delayMs: input.delayMs ?? 0,
        enabled: input.enabled ?? true,
      },
    });
    await this.audit.writeLog({ organizationId: orgId, userId: user.userId, action: 'mock.create', targetType: 'mock', targetId: mock.id });
    return mock;
  }

  async update(user: AuthUser, workspaceId: string, mockId: string, input: Partial<MockInput>) {
    await this.assertMember(user, workspaceId);
    const existing = await this.prisma.mock.findUnique({ where: { id: mockId } });
    if (!existing || existing.workspaceId !== workspaceId) throw new NotFoundException('Mock not found');
    return this.prisma.mock.update({
      where: { id: mockId },
      data: {
        name: input.name ?? existing.name,
        method: (input.method ?? existing.method).toUpperCase(),
        urlPattern: input.urlPattern ?? existing.urlPattern,
        statusCode: input.statusCode ?? existing.statusCode,
        headers: (input.headers ?? existing.headers) as never,
        body: input.body ?? existing.body,
        delayMs: input.delayMs ?? existing.delayMs,
        enabled: input.enabled ?? existing.enabled,
      },
    });
  }

  async remove(user: AuthUser, workspaceId: string, mockId: string) {
    await this.assertMember(user, workspaceId);
    const existing = await this.prisma.mock.findUnique({ where: { id: mockId } });
    if (!existing || existing.workspaceId !== workspaceId) throw new NotFoundException('Mock not found');
    await this.prisma.mock.delete({ where: { id: mockId } });
    return { ok: true as const };
  }
}
