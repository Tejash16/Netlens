import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@netlens/db';
import { PrismaService } from '../../prisma/prisma.service';
import { ScopeService } from '../scope.service';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ROLE_RANK, type AuthUser } from '../auth.types';

/**
 * RBAC guard. Reads the @Roles() requirement, resolves the target organization
 * from whatever scope identifier is on the request (organizationId, or a
 * workspace/project/session id that transitively belongs to an org), then
 * checks the caller's Membership.role against the requirement using ROLE_RANK.
 *
 * Must run after JwtAuthGuard so req.user is populated.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    // no @Roles() => authentication is enough
    if (!required || required.length === 0) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    if (!user) throw new ForbiddenException('Not authenticated');

    const organizationId = await this.scope.resolveOrganizationId(req);
    if (!organizationId) {
      throw new ForbiddenException('Could not resolve organization scope');
    }

    const membership = await this.prisma.membership.findUnique({
      where: {
        userId_organizationId: { userId: user.userId, organizationId },
      },
    });
    if (!membership) {
      throw new ForbiddenException('You are not a member of this organization');
    }

    const have = ROLE_RANK[membership.role];
    const needed = Math.min(...required.map((r) => ROLE_RANK[r]));
    if (have < needed) {
      throw new ForbiddenException(
        `Requires role >= ${required.join('|')}, you are ${membership.role}`,
      );
    }

    // stash for downstream handlers that need the resolved membership
    req.membership = membership;
    return true;
  }
}
