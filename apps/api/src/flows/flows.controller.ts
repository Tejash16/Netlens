import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { Role } from '@netlens/db';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/auth.types';
import { FlowsService, type FlowQuery } from './flows.service';

/**
 * Read-only HTTP view over captured flows (the live view comes over the WS
 * stream; this backs history, deep links, and pagination past the live window).
 */
@Controller('sessions/:sessionId/flows')
@UseGuards(RolesGuard)
export class FlowsController {
  constructor(private readonly flows: FlowsService) {}

  @Get()
  @Roles(Role.VIEWER)
  list(
    @CurrentUser() user: AuthUser,
    @Param('sessionId') sessionId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('host') host?: string,
    @Query('method') method?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('favorite') favorite?: string,
    @Query('order') order?: 'asc' | 'desc',
  ) {
    const query: FlowQuery = {
      cursorSeq: cursor ? Number(cursor) : undefined,
      limit: limit ? Number(limit) : undefined,
      host,
      method,
      statusCode: status ? Number(status) : undefined,
      q,
      favorite: favorite === 'true',
      order: order ?? 'desc',
    };
    return this.flows.listBySession(user, sessionId, query);
  }

  @Get(':flowId')
  @Roles(Role.VIEWER)
  getOne(
    @CurrentUser() user: AuthUser,
    @Param('sessionId') sessionId: string,
    @Param('flowId') flowId: string,
  ) {
    return this.flows.getOne(user, sessionId, flowId);
  }

  @Get(':flowId/ws-messages')
  @Roles(Role.VIEWER)
  wsMessages(
    @CurrentUser() user: AuthUser,
    @Param('sessionId') sessionId: string,
    @Param('flowId') flowId: string,
  ) {
    return this.flows.getWsMessages(user, sessionId, flowId);
  }

  @Patch(':flowId/meta')
  @Roles(Role.MEMBER)
  patchMeta(
    @CurrentUser() user: AuthUser,
    @Param('sessionId') sessionId: string,
    @Param('flowId') flowId: string,
    @Body() body: { favorite?: boolean; tags?: string[]; comment?: string },
  ) {
    return this.flows.patchMetadata(user, sessionId, flowId, body);
  }
}
