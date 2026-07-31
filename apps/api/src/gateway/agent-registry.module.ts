import { Global, Module } from '@nestjs/common';
import { AgentRegistry } from './agent-registry.service';

/** Global so RulesSyncService and both gateways share one registry. */
@Global()
@Module({
  providers: [AgentRegistry],
  exports: [AgentRegistry],
})
export class AgentRegistryModule {}
