import { Module } from '@nestjs/common';
import { FlowsModule } from '../flows/flows.module';
import { RulesModule } from '../rules/rules.module';
import { AgentGateway } from './agent.gateway';
import { StreamGateway } from './stream.gateway';

/**
 * Wires both realtime surfaces. AgentRegistry + RealtimeBus are provided by
 * their own @Global modules, so we only need Flows (ingest) and Rules (sync)
 * here. JwtModule is exported globally by AuthModule for StreamGateway.
 */
@Module({
  imports: [FlowsModule, RulesModule],
  providers: [AgentGateway, StreamGateway],
})
export class GatewayModule {}
