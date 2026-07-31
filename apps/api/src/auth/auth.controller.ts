import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { AuthService } from './auth.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import {
  loginSchema,
  registerSchema,
  refreshSchema,
  type LoginDto,
  type RefreshDto,
  type RegisterDto,
} from './dto/auth.dto';
import type { AuthUser } from './auth.types';

/** Minimal request shape — avoids needing @types/express as a direct dep. */
interface MinimalRequest {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private ctx(req: MinimalRequest) {
    return {
      ip: req.ip,
      userAgent: req.headers['user-agent'] as string | undefined,
    };
  }

  @Public()
  @Post('register')
  register(
    @Body(new ZodValidationPipe(registerSchema)) dto: RegisterDto,
    @Req() req: MinimalRequest,
  ) {
    return this.auth.register(dto, this.ctx(req));
  }

  @Public()
  @HttpCode(200)
  @Post('login')
  login(
    @Body(new ZodValidationPipe(loginSchema)) dto: LoginDto,
    @Req() req: MinimalRequest,
  ) {
    return this.auth.login(dto, this.ctx(req));
  }

  @Public()
  @HttpCode(200)
  @Post('refresh')
  refresh(
    @Body(new ZodValidationPipe(refreshSchema)) dto: RefreshDto,
    @Req() req: MinimalRequest,
  ) {
    return this.auth.refresh(dto.refreshToken, this.ctx(req));
  }

  @HttpCode(204)
  @Post('logout')
  async logout(@Body(new ZodValidationPipe(refreshSchema)) dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /**
   * The caller's default capture context (first org → workspace → project →
   * most recent session), so the dashboard can connect the live stream and load
   * history in one round-trip instead of walking the tenancy tree.
   */
  @Get('bootstrap')
  bootstrap(@CurrentUser() user: AuthUser) {
    return this.auth.bootstrap(user.userId);
  }
}
