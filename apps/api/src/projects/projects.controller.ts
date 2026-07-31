import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Role } from '@netlens/db';
import { z } from 'zod';
import { ProjectsService } from './projects.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthUser } from '../auth/auth.types';

const createProjectSchema = z.object({
  name: z.string().min(1).max(120),
  color: z.string().max(32).optional(),
});
const updateProjectSchema = createProjectSchema.partial();

@Controller()
@UseGuards(RolesGuard)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get('workspaces/:workspaceId/projects')
  @Roles(Role.VIEWER)
  list(@CurrentUser() user: AuthUser, @Param('workspaceId') workspaceId: string) {
    return this.projects.list(user, workspaceId);
  }

  @Post('workspaces/:workspaceId/projects')
  @Roles(Role.MEMBER)
  create(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Body(new ZodValidationPipe(createProjectSchema)) body: { name: string; color?: string },
  ) {
    return this.projects.create(user, workspaceId, body);
  }

  @Get('projects/:projectId')
  @Roles(Role.VIEWER)
  get(@CurrentUser() user: AuthUser, @Param('projectId') projectId: string) {
    return this.projects.get(user, projectId);
  }

  @Patch('projects/:projectId')
  @Roles(Role.MEMBER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(updateProjectSchema)) body: { name?: string; color?: string },
  ) {
    return this.projects.update(user, projectId, body);
  }

  @Delete('projects/:projectId')
  @Roles(Role.ADMIN)
  remove(@CurrentUser() user: AuthUser, @Param('projectId') projectId: string) {
    return this.projects.remove(user, projectId);
  }
}
