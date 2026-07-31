import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import configuration from './config/configuration';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { StorageModule } from './common/storage/storage.module';
import { AuditModule } from './audit/audit.module';
import { RealtimeModule } from './realtime/realtime.module';
import { AgentRegistryModule } from './gateway/agent-registry.module';
import { WorkspacesModule } from './workspaces/workspaces.module';
import { ProjectsModule } from './projects/projects.module';
import { SessionsModule } from './sessions/sessions.module';
import { FlowsModule } from './flows/flows.module';
import { RulesModule } from './rules/rules.module';
import { MocksModule } from './mocks/mocks.module';
import { GatewayModule } from './gateway/gateway.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    // infra (all @Global)
    PrismaModule,
    AuthModule,
    StorageModule,
    AuditModule,
    RealtimeModule,
    AgentRegistryModule,
    // features
    WorkspacesModule,
    ProjectsModule,
    SessionsModule,
    FlowsModule,
    RulesModule,
    MocksModule,
    // realtime surfaces (agent uplink + browser stream)
    GatewayModule,
  ],
  controllers: [
    // GET /health — container HEALTHCHECK target (excluded from the 'api' prefix)
    HealthController,
  ],
  providers: [
    // authenticate every route by default; opt out per-route with @Public()
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
