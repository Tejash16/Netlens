import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { RulesController } from './rules.controller';
import { RulesService } from './rules.service';
import { RulesSyncService } from './rules-sync.service';
import { RuleEvaluationService } from './rule-evaluation.service';

/**
 * The manipulation subsystem. RulesSyncService + RuleEvaluationService are
 * exported so the gateway (agent connect) and REST client / mock server can
 * reuse them.
 */
@Module({
  imports: [AuditModule],
  controllers: [RulesController],
  providers: [RulesService, RulesSyncService, RuleEvaluationService],
  exports: [RulesService, RulesSyncService, RuleEvaluationService],
})
export class RulesModule {}
