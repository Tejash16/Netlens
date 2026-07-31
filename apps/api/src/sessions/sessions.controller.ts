import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Role } from '@netlens/db';
import { z } from 'zod';
import { SessionsService } from './sessions.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthUser } from '../auth/auth.types';

const createSessionSchema = z.object({
  name: z.string().min(1).max(120),
  agentId: z.string().uuid().optional(),
});
const updateSessionSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  end: z.boolean().optional(),
});

@Controller()
@UseGuards(RolesGuard)
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get('projects/:projectId/sessions')
  @Roles(Role.VIEWER)
  list(@CurrentUser() user: AuthUser, @Param('projectId') projectId: string) {
    return this.sessions.list(user, projectId);
  }

  @Post('projects/:projectId/sessions')
  @Roles(Role.MEMBER)
  create(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(createSessionSchema)) body: { name: string; agentId?: string },
  ) {
    return this.sessions.create(user, projectId, body);
  }

  @Get('sessions/:sessionId')
  @Roles(Role.VIEWER)
  get(@CurrentUser() user: AuthUser, @Param('sessionId') sessionId: string) {
    return this.sessions.get(user, sessionId);
  }

  @Patch('sessions/:sessionId')
  @Roles(Role.MEMBER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('sessionId') sessionId: string,
    @Body(new ZodValidationPipe(updateSessionSchema)) body: { name?: string; end?: boolean },
  ) {
    return this.sessions.update(user, sessionId, body);
  }

  @Delete('sessions/:sessionId')
  @Roles(Role.MEMBER)
  remove(@CurrentUser() user: AuthUser, @Param('sessionId') sessionId: string) {
    return this.sessions.remove(user, sessionId);
  }
}
