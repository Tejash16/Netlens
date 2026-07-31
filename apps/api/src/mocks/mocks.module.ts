import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { MocksController } from './mocks.controller';
import { MocksService } from './mocks.service';

@Module({
  imports: [AuditModule],
  controllers: [MocksController],
  providers: [MocksService],
  exports: [MocksService],
})
export class MocksModule {}
