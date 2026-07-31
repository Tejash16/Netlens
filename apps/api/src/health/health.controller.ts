import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';

/**
 * Unauthenticated liveness probe.
 *
 * `main.ts` excludes 'health' from the global 'api' prefix, so this is served at
 * `GET /health` (not `/api/health`). That path is what the api container's
 * HEALTHCHECK polls, and what compose `depends_on: condition: service_healthy`
 * gates the web and agent services on.
 *
 * `@Public()` is required: a global JwtAuthGuard is bound as APP_GUARD in
 * app.module.ts, so without it the probe would 401 and the container would
 * never report healthy.
 */
@Controller()
export class HealthController {
  @Public()
  @Get('health')
  health(): { status: string; service: string; ts: string } {
    return {
      status: 'ok',
      service: 'netlens-api',
      ts: new Date().toISOString(),
    };
  }
}
