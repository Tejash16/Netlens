import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { Role } from '@netlens/db';
import { z } from 'zod';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../auth/auth.types';
import { MocksService, type MockInput } from './mocks.service';

const mockSchema = z.object({
  name: z.string().min(1).max(120),
  method: z.string().min(1).max(10),
  urlPattern: z.string().min(1),
  statusCode: z.number().int().min(100).max(599).optional(),
  headers: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
  body: z.string().optional(),
  delayMs: z.number().int().min(0).optional(),
  enabled: z.boolean().optional(),
});

@Controller('workspaces/:workspaceId/mocks')
@UseGuards(RolesGuard)
export class MocksController {
  constructor(private readonly mocks: MocksService) {}

  @Get()
  @Roles(Role.VIEWER)
  list(@CurrentUser() user: AuthUser, @Param('workspaceId') workspaceId: string) {
    return this.mocks.list(user, workspaceId);
  }

  @Post()
  @Roles(Role.MEMBER)
  create(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Body(new ZodValidationPipe(mockSchema)) dto: MockInput,
  ) {
    return this.mocks.create(user, workspaceId, dto);
  }

  @Put(':mockId')
  @Roles(Role.MEMBER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Param('mockId') mockId: string,
    @Body(new ZodValidationPipe(mockSchema.partial())) dto: Partial<MockInput>,
  ) {
    return this.mocks.update(user, workspaceId, mockId, dto);
  }

  @Delete(':mockId')
  @Roles(Role.MEMBER)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Param('mockId') mockId: string,
  ) {
    return this.mocks.remove(user, workspaceId, mockId);
  }
}
