import { Global, Module } from '@nestjs/common';
import { RealtimeBus } from './realtime-bus.service';

/** Global so both gateways share the exact same bus instance. */
@Global()
@Module({
  providers: [RealtimeBus],
  exports: [RealtimeBus],
})
export class RealtimeModule {}
