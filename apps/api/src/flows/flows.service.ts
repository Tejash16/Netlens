import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@netlens/db';
import type { Flow } from '@netlens/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../auth/scope.service';
import type { AuthUser } from '../auth/auth.types';
import { fromPrisma } from './flow.mapper';

export interface FlowQuery {
  /** opaque cursor: the `seq` of the last item from the previous page */
  cursorSeq?: number;
  limit?: number;
  host?: string;
  method?: string;
  statusCode?: number;
  /** free-text search across url + host */
  q?: string;
  /** only favorites */
  favorite?: boolean;
  /** newest-first (default) or oldest-first */
  order?: 'asc' | 'desc';
}

export interface FlowPage {
  items: Flow[];
  nextCursor: number | null;
  hasMore: boolean;
}

/**
 * Read side of the capture store. Uses keyset (seq-based) pagination rather
 * than OFFSET so paging stays O(1) even at the 100k-flows-per-session target.
 * All filters map onto the indexed columns denormalized by the mapper.
 */
@Injectable()
export class FlowsService {
  private static readonly MAX_LIMIT = 200;
  private static readonly DEFAULT_LIMIT = 50;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  private async assertAccess(user: AuthUser, sessionId: string) {
    const organizationId = await this.scope.orgOfSession(sessionId);
    if (!organizationId) throw new NotFoundException('Session not found');
    const m = await this.scope.membershipOf(user.userId, organizationId);
    if (!m) throw new ForbiddenException('Not a member of this organization');
  }

  async listBySession(user: AuthUser, sessionId: string, query: FlowQuery): Promise<FlowPage> {
    await this.assertAccess(user, sessionId);

    const order: 'asc' | 'desc' = query.order ?? 'desc';
    const limit = Math.min(
      Math.max(query.limit ?? FlowsService.DEFAULT_LIMIT, 1),
      FlowsService.MAX_LIMIT,
    );

    const where: Prisma.FlowWhereInput = { sessionId };
    if (query.host) where.host = query.host;
    if (query.method) where.method = query.method.toUpperCase();
    if (query.statusCode !== undefined) where.statusCode = query.statusCode;
    if (query.favorite) where.favorite = true;
    if (query.q) {
      where.OR = [
        { url: { contains: query.q, mode: 'insensitive' } },
        { host: { contains: query.q, mode: 'insensitive' } },
        { path: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    if (query.cursorSeq !== undefined) {
      // keyset: continue strictly past the cursor in the sort direction
      where.seq = order === 'desc' ? { lt: query.cursorSeq } : { gt: query.cursorSeq };
    }

    // fetch one extra to detect a further page without a count query
    const rows = await this.prisma.flow.findMany({
      where,
      orderBy: { seq: order },
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map(fromPrisma),
      nextCursor: hasMore && last ? last.seq : null,
      hasMore,
    };
  }

  async getOne(user: AuthUser, sessionId: string, flowId: string): Promise<Flow> {
    await this.assertAccess(user, sessionId);
    const row = await this.prisma.flow.findUnique({ where: { id: flowId } });
    if (!row || row.sessionId !== sessionId) throw new NotFoundException('Flow not found');
    return fromPrisma(row);
  }

  async getWsMessages(user: AuthUser, sessionId: string, flowId: string) {
    await this.assertAccess(user, sessionId);
    return this.prisma.wsMessage.findMany({
      where: { flowId },
      orderBy: { ts: 'asc' },
    });
  }

  /** Patch user-editable metadata (favorite / tags / comment). */
  async patchMetadata(
    user: AuthUser,
    sessionId: string,
    flowId: string,
    patch: { favorite?: boolean; tags?: string[]; comment?: string },
  ): Promise<Flow> {
    await this.assertAccess(user, sessionId);
    const existing = await this.prisma.flow.findUnique({ where: { id: flowId } });
    if (!existing || existing.sessionId !== sessionId) {
      throw new NotFoundException('Flow not found');
    }
    const row = await this.prisma.flow.update({
      where: { id: flowId },
      data: {
        favorite: patch.favorite ?? existing.favorite,
        tags: patch.tags ?? existing.tags,
        comment: patch.comment ?? existing.comment,
      },
    });
    return fromPrisma(row);
  }
}
