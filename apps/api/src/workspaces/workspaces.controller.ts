import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Role } from '@netlens/db';
import { z } from 'zod';
import { WorkspacesService } from './workspaces.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthUser } from '../auth/auth.types';

const createWorkspaceSchema = z.object({ name: z.string().min(1).max(120) });
const updateWorkspaceSchema = z.object({ name: z.string().min(1).max(120).optional() });

@Controller()
@UseGuards(RolesGuard)
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get('organizations/:organizationId/workspaces')
  @Roles(Role.VIEWER)
  list(@CurrentUser() user: AuthUser, @Param('organizationId') organizationId: string) {
    return this.workspaces.list(user, organizationId);
  }

  @Post('organizations/:organizationId/workspaces')
  @Roles(Role.ADMIN)
  create(
    @CurrentUser() user: AuthUser,
    @Param('organizationId') organizationId: string,
    @Body(new ZodValidationPipe(createWorkspaceSchema)) body: { name: string },
  ) {
    return this.workspaces.create(user, organizationId, body);
  }

  @Get('workspaces/:workspaceId')
  @Roles(Role.VIEWER)
  get(@CurrentUser() user: AuthUser, @Param('workspaceId') workspaceId: string) {
    return this.workspaces.get(user, workspaceId);
  }

  @Patch('workspaces/:workspaceId')
  @Roles(Role.ADMIN)
  update(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Body(new ZodValidationPipe(updateWorkspaceSchema)) body: { name?: string },
  ) {
    return this.workspaces.update(user, workspaceId, body);
  }

  @Delete('workspaces/:workspaceId')
  @Roles(Role.OWNER)
  remove(@CurrentUser() user: AuthUser, @Param('workspaceId') workspaceId: string) {
    return this.workspaces.remove(user, workspaceId);
  }
}
