import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { Role } from '@netlens/db';
import {
  createRuleSchema,
  updateRuleSchema,
  type CreateRuleInput,
  type Flow,
  type Rule,
  type UpdateRuleInput,
} from '@netlens/shared';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../auth/auth.types';
import { RulesService } from './rules.service';
import { RuleEvaluationService } from './rule-evaluation.service';

/**
 * Manipulation rules API. All routes are workspace-scoped. VIEWERs can read;
 * mutations require at least MEMBER (enforced by @Roles + RolesGuard). The
 * JwtAuthGuard is applied globally in AppModule.
 */
@Controller('workspaces/:workspaceId/rules')
@UseGuards(RolesGuard)
export class RulesController {
  constructor(
    private readonly rules: RulesService,
    private readonly evaluation: RuleEvaluationService,
  ) {}

  @Get()
  @Roles(Role.VIEWER)
  list(@CurrentUser() user: AuthUser, @Param('workspaceId') workspaceId: string): Promise<Rule[]> {
    return this.rules.list(user, workspaceId);
  }

  @Post()
  @Roles(Role.MEMBER)
  create(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Body(new ZodValidationPipe(createRuleSchema)) dto: CreateRuleInput,
  ): Promise<Rule> {
    return this.rules.create(user, workspaceId, dto);
  }

  @Put(':ruleId')
  @Roles(Role.MEMBER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body(new ZodValidationPipe(updateRuleSchema)) dto: UpdateRuleInput,
  ): Promise<Rule> {
    return this.rules.update(user, workspaceId, ruleId, dto);
  }

  @Patch(':ruleId/enabled')
  @Roles(Role.MEMBER)
  setEnabled(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body('enabled') enabled: boolean,
  ): Promise<Rule> {
    return this.rules.setEnabled(user, workspaceId, ruleId, enabled);
  }

  @Delete(':ruleId')
  @Roles(Role.MEMBER)
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
  ): Promise<{ ok: true }> {
    await this.rules.remove(user, workspaceId, ruleId);
    return { ok: true };
  }

  /**
   * Preview: given a sample flow and the workspace's current rules, report
   * which rules match and what the request-phase outcome would be. Powers the
   * "this rule matches N recent requests" affordance in the builder.
   */
  @Post('preview')
  @Roles(Role.MEMBER)
  async preview(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId') workspaceId: string,
    @Body('flow') flow: Flow,
  ) {
    const rules = await this.rules.list(user, workspaceId);
    const matching = this.evaluation.matchingRules(flow, rules).map((r) => r.id);
    const outcome = this.evaluation.evaluateRequest(flow, rules);
    return { matchingRuleIds: matching, outcome: outcome.kind, appliedRuleIds: outcome.appliedRuleIds };
  }
}
