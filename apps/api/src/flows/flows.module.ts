import { Module } from '@nestjs/common';
import { FlowsController } from './flows.controller';
import { FlowsService } from './flows.service';
import { FlowIngestService } from './flow-ingest.service';

/**
 * FlowIngestService is exported so the AgentGateway can push captured flows
 * into the coalescing write buffer.
 */
@Module({
  controllers: [FlowsController],
  providers: [FlowsService, FlowIngestService],
  exports: [FlowIngestService, FlowsService],
})
export class FlowsModule {}
